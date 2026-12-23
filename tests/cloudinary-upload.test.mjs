import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { clueUploadForm } from "../lib/cloudinary-upload.ts";

const file = new Blob(["offline fixture"], { type: "image/png" });
const timestamp = 1700000000;

test("multipart upload targets the top-level dynamic folder without setting a public ID", async () => {
  const body = clueUploadForm(file, "fixture-key", "fixture-secret", timestamp);
  // Round-trip the multipart encoding locally. No fetch or network access.
  const request = new Request("https://offline.invalid/upload", { method: "POST", body });
  const form = await request.formData();
  assert.deepEqual([...form.keys()].sort(), ["api_key", "asset_folder", "file", "signature", "timestamp"]);
  assert.equal(form.get("asset_folder"), "aimurdle");
  assert.equal(form.get("timestamp"), String(timestamp));
  assert.equal(form.get("api_key"), "fixture-key");
  assert.equal(form.get("file").type, file.type);
  assert.equal(await form.get("file").text(), await file.text());
});

test("SHA-256 covers the folder and timestamp in canonical order", () => {
  const expected = createHash("sha256")
    .update("asset_folder=aimurdle&timestamp=1700000000fixture-secret")
    .digest("hex");
  const body = clueUploadForm(file, "fixture-key", "fixture-secret", timestamp);
  assert.equal(body.get("signature"), expected);
  const later = clueUploadForm(file, "fixture-key", "fixture-secret", timestamp + 1);
  assert.notEqual(later.get("signature"), expected);
});
