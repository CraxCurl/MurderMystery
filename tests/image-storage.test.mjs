import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as cloudinary from "../lib/cloudinary-upload.ts";

// Run the real Next route against memory-only substitutes. The sandbox has no
// filesystem, network client, credentials or database connection.
function harness(provider = () => new Response("private fixture", { status: 403 }), storageFailure = false) {
  const source = readFileSync(new URL("../app/api/admin/images/route.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const saved = [];
  let calls = 0;
  const dependencies = {
    crypto: { randomBytes: () => Buffer.alloc(16) },
    "next/server": { NextResponse: Response },
    "@/lib/admin-auth": { verifyAdminAuth: req => req.headers.has("x-admin-password") },
    "@/lib/cases": { saveImage: async (_, image) => {
      if (storageFailure) throw new Error("private fixture");
      saved.push(image);
      return image.url ? "Cloudinary" : "MongoDB";
    } },
    "@/lib/cloudinary-upload": cloudinary,
  };
  const sandbox = {
    exports: {}, require: name => dependencies[name], Buffer, Blob, AbortSignal,
    process: { env: { CLOUDINARY_CLOUD_NAME: "fixture", CLOUDINARY_API_KEY: "fixture", CLOUDINARY_API_SECRET: "fixture" } },
    fetch: async (_, options) => {
      calls++;
      return provider(options.body);
    },
  };
  runInNewContext(code, sandbox);
  async function post(local, admin = true) {
    const body = Buffer.from("89504e470d0a1a0a", "hex");
    const headers = new Headers({ "content-type": "image/png", "content-length": String(body.length) });
    if (admin) headers.set("x-admin-password", "fixture");
    if (local) headers.set("x-image-storage", "app");
    return sandbox.exports.POST(new Request("https://offline.invalid/", { method: "POST", headers, body }));
  }
  return { post, saved, calls: () => calls };
}

test("403 saves the original bytes automatically and reports only a sanitized warning", async () => {
  const h = harness();
  const response = await h.post(false);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    imageId: "0".repeat(32), storage: "MongoDB", warning: "Provider HTTP 403 — Forbidden",
  });
  assert.equal(h.calls(), 1);
  assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].bytes.toString("hex"), "89504e470d0a1a0a");
});

test("successful data URL upload records only the secure delivery reference", async () => {
  const url = "https://res.cloudinary.com/fixture/image/upload/demo.png";
  const h = harness(form => {
    assert.equal(form.get("file"), "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(form.get("asset_folder"), "aimurdle");
    return Response.json({ secure_url: url });
  });
  const response = await h.post(false);
  assert.deepEqual(await response.json(), { imageId: "0".repeat(32), storage: "Cloudinary" });
  assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].url, url);
  assert.equal(h.saved[0].bytes, undefined);
});

test("timeouts and malformed responses preserve the clue without exposing response details", async () => {
  for (const provider of [() => { throw Error("private fixture"); }, () => Response.json({})]) {
    const h = harness(provider);
    const result = await (await h.post(false)).json();
    assert.equal(result.storage, "MongoDB");
    assert.ok(!JSON.stringify(result).includes("private fixture"));
    assert.equal(h.saved.length, 1);
  }
});

test("storage errors fail closed and explicit app storage skips Cloudinary", async () => {
  const h = harness(undefined, true);
  const response = await h.post(false);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "Image storage unavailable." });
  const local = harness();
  assert.equal((await (await local.post(true)).json()).storage, "MongoDB");
  assert.equal(local.calls(), 0);
});

test("app storage requires admin authentication", async () => {
  const h = harness();
  assert.equal((await h.post(true, false)).status, 401);
  assert.equal(h.calls(), 0);
  assert.equal(h.saved.length, 0);
});
