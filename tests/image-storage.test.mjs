import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./offline-loader.mjs";
import mongoose from "mongoose";
import * as mystery from "../lib/mystery.ts";

const png = Buffer.from("89504e470d0a1a0a", "hex");
const image = { mime: "image/png", bytes: png };
const first = "1".repeat(32);
const second = "2".repeat(32);
const story = (id, ...images) => ({ id, evidence: images.map(imageId => ({ imageId })) });

function harness(isConnected = false) {
  const db = new mongoose.Mongoose();
  let now = Date.now();
  const Clock = new Proxy(Date, { get: (target, key) => key === "now" ? () => now : target[key] });
  const cases = load("lib/cases.ts", {
    mongoose: db, "./mystery": mystery, "@/models/GameConfig": {},
    "./mongodb": { connectToDatabase: async () => ({ isConnected }) },
  }, { Date: Clock });
  const route = load("app/api/admin/images/route.ts", {
    crypto: { randomBytes: () => Buffer.from(first, "hex") },
    "next/server": { NextResponse: Response },
    "@/lib/admin-auth": { verifyAdminAuth: req => req.headers.has("x-admin-password") },
    "@/lib/cases": cases, "@/lib/mystery": mystery,
  });
  const request = (method, body, admin = true, mime = "image/png") => {
    const headers = new Headers({ "content-type": mime, "content-length": String(body.length) });
    if (admin) headers.set("x-admin-password", "fixture");
    return new Request("https://offline.invalid/", { method, headers, body });
  };
  return {
    cases, db, advanceDay: () => { now += 86400001; },
    upload: (...args) => route.POST(request("POST", ...args)),
    discard: (ids, admin) => route.DELETE(request("DELETE", JSON.stringify(ids), admin)),
  };
}

test("upload stores original bytes and protects both endpoints", async () => {
  const h = harness();
  assert.equal((await h.upload(png, false)).status, 401);
  assert.equal((await h.upload(png, true, "image/jpeg")).status, 415);
  assert.equal((await h.upload(Buffer.alloc(3 * 1024 * 1024 + 1))).status, 413);
  assert.deepEqual(await (await h.upload(png)).json(), { imageId: first, storage: "Demo memory" });
  assert.equal((await h.discard([first], false)).status, 401);
  assert.equal((await h.discard([{}])).status, 400);
  assert.deepEqual((await h.cases.readImage(first)).bytes, png);
  assert.equal((await h.discard([first])).status, 200);
  assert.equal(await h.cases.readImage(first), undefined);
});

test("removing a clue keeps shared images until the final case releases them", async () => {
  const { cases } = harness();
  await cases.saveImage(first, image);
  await cases.saveCase(story("a", first, first));
  await cases.saveCase(story("a", first));
  assert.ok(await cases.readImage(first));
  await cases.saveCase(story("b", first));
  await cases.saveCase(story("a"));
  assert.ok(await cases.readImage(first));
  await cases.saveCase(story("b"));
  assert.equal(await cases.readImage(first), undefined);
});

test("replacement cleans up only after a successful save", async () => {
  const { cases } = harness();
  await cases.saveImage(first, image);
  await cases.saveCase(story("a", first));
  assert.equal(await cases.saveCase(story("a", second)), false);
  assert.ok(await cases.readImage(first));
  await cases.saveImage(second, image);
  assert.equal(await cases.saveCase(story("a", second)), true);
  assert.equal(await cases.readImage(first), undefined);
  assert.ok(await cases.readImage(second));
});

test("discard and expiry never remove saved images", async () => {
  const h = harness();
  await h.cases.saveImage(first, image);
  await h.cases.saveCase(story("a", first));
  await h.discard([first]);
  await h.cases.saveImage(second, image);
  h.advanceDay();
  assert.ok(await h.cases.readImage(first));
  assert.equal(await h.cases.readImage(second), undefined);
  const indexes = h.db.models.ClueImage.schema.indexes();
  assert.ok(indexes.some(([keys, opts]) => keys.expiresAt === 1 && opts.expireAfterSeconds === 0));
});

test("storage failure returns a safe error", async () => {
  const h = harness();
  h.cases.saveImage = async () => { throw Error("private fixture"); };
  const res = await h.upload(png);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: "Image storage unavailable." });
});

test("MongoDB removes only unshared bytes within the case transaction", async () => {
  const { db, cases } = harness(true);
  const images = db.models.ClueImage.collection;
  const stories = db.models.MysteryCase.collection;
  class TestSession { inTransaction() { return true; } }
  const session = new TestSession();
  const third = "3".repeat(32);
  const operations = [];
  images.countDocuments = async (filter, options) => {
    assert.equal(options.session, session);
    assert.equal(filter.bytes.$type, "binData");
    assert.deepEqual(Array.from(filter._id.$in), [third]);
    return 1;
  };
  images.updateMany = async (filter, update, options) => {
    assert.equal(options.session, session);
    assert.equal(filter.expiresAt.$exists, true);
    assert.ok("expiresAt" in update.$unset);
    operations.push("attach");
    return { matchedCount: 1 };
  };
  stories.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(options.session, session);
    assert.equal(options.returnDocument, "before");
    operations.push("save");
    return { _id: "a", data: story("a", first, second) };
  };
  stories.distinct = async (key, filter, options) => {
    assert.equal(options.session, session);
    assert.equal(key, "data.evidence.imageId");
    assert.deepEqual(Array.from(filter[key].$in), [first, second]);
    operations.push("references");
    return [second];
  };
  images.deleteMany = async (filter, options) => {
    assert.equal(options.session, session);
    assert.deepEqual(Array.from(filter._id.$in), [first]);
    assert.equal(filter.bytes.$type, "binData");
    operations.push("delete");
    return { deletedCount: 1 };
  };
  assert.ok(await cases.saveCase(story("a", third), session));
  assert.deepEqual(operations, ["attach", "save", "references", "delete"]);
});

test("image delivery checks case access and release before returning stored bytes", async () => {
  let released = false;
  let roundStatus = "waiting";
  const route = load("app/api/clue-images/[id]/route.ts", {
    "@/lib/admin-auth": { verifyAdminAuth: () => false },
    "@/lib/mystery": mystery,
    "@/lib/session": { getSquadSessionFromReq: () => ({ teamName: "A", teamToken: "fixture" }) },
    "@/lib/mongodb": {
      connectToDatabase: async () => ({ isConnected: false }),
      getInMemoryStore: () => ({ submissions: new Map([["a", { teamToken: "fixture", teamStatus: "active", caseId: "a" }]]) }),
    },
    "@/models/Submission": {},
    "@/lib/cases": {
      loadCase: async id => ({ id, evidence: [{ id: "clue", imageId: first, hidden: true }] }),
      currentConfig: async () => ({ caseId: "a", roundStatus, releases: { c_a: { e_clue: released } } }),
      readImage: async () => image,
    },
  });
  const get = id => route.GET({}, { params: { id } });
  assert.equal((await get(first)).status, 404);
  released = true;
  assert.equal((await get(second)).status, 404);
  const response = await get(first);
  assert.equal(response.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);

  // Unauthenticated projector request succeeds ONLY for released clues on the active common case
  const projRoute = load("app/api/clue-images/[id]/route.ts", {
    "@/lib/admin-auth": { verifyAdminAuth: () => false },
    "@/lib/mystery": mystery,
    "@/lib/session": { getSquadSessionFromReq: () => null },
    "@/lib/mongodb": {
      connectToDatabase: async () => ({ isConnected: false }),
      getInMemoryStore: () => ({ submissions: new Map() }),
    },
    "@/models/Submission": {},
    "@/lib/cases": {
      loadCase: async id => ({ id, evidence: [{ id: "clue", imageId: first, hidden: true }] }),
      currentConfig: async () => ({ caseId: "a", roundStatus, releases: { c_a: { e_clue: released } } }),
      readImage: async () => image,
    },
  });
  const projGet = id => projRoute.GET({}, { params: { id } });
  released = false;
  roundStatus = "active";
  assert.equal((await projGet(first)).status, 404);
  released = true;
  assert.equal((await projGet(first)).status, 200);
  assert.equal((await projGet(second)).status, 404);
});
