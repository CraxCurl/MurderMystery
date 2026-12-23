import assert from "node:assert/strict";
import test from "node:test";
import { readUploadResponse } from "../lib/cloudinary-upload.ts";

for (const [status, label] of [
  [400, "Bad request"], [401, "Unauthorized"], [403, "Forbidden"],
  [429, "Rate limited"], [503, "Server error"], [418, "Other HTTP error"],
]) {
  test(`HTTP ${status} reports only the status and allowlisted category`, async () => {
    const response = new Response("private fixture", { status, statusText: "private fixture" });
    const result = await readUploadResponse(response);
    assert.equal(response.bodyUsed, false);
    assert.deepEqual(result, { error: `Provider HTTP ${status} — ${label}` });
  });
}

test("invalid successes return one fixed message without parser or provider details", async () => {
  for (const response of [
    new Response("private fixture"),
    new Response(null, { status: 204 }),
    Response.json(null),
    Response.json({ error: { message: "private fixture" } }),
    Response.json({ secure_url: 123 }),
    Response.json({ secure_url: "https://res.cloudinary.com.example.invalid/private" }),
    Response.json({ secure_url: "https://res.cloudinary.com/" }),
  ]) {
    assert.deepEqual(await readUploadResponse(response), { error: "Provider response validation failed." });
  }
});

test("a valid response retains only the internal storage reference", async () => {
  const value = "https://res.cloudinary.com/fixture/image/upload/example.png";
  const result = await readUploadResponse(Response.json({ secure_url: value, extra: "private fixture" }));
  assert.deepEqual(Object.keys(result), ["url"]);
  assert.ok(result.url === value);
});
