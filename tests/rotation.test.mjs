import { test } from "node:test";
import assert from "node:assert/strict";
import { rotateCases } from "../lib/rotation.ts";
import { releaseChanges, releaseTime, visible } from "../lib/mystery.ts";

const cases = ["a", "b", "c"];

test("new teams complete each cycle before a repeat", () => {
  let roster = [];
  for (let i = 0; i < 10; i++) roster = rotateCases(cases, [...roster, ""]);
  assert.deepEqual(roster, [...cases, ...cases, ...cases, "a"]);
  assert.deepEqual(rotateCases([], [""]), []);
  assert.deepEqual(rotateCases(["a"], ["", ""]), ["a", "a"]);
});

test("repair stale and duplicate assignments after an import or removal", () => {
  assert.deepEqual(rotateCases(cases, ["a","a","a","a"]), ["a","b","c","a"]);
  assert.deepEqual(rotateCases(cases, ["b","c",""]), ["b","c","a"]);
  assert.deepEqual(rotateCases(cases, ["old","b","b"]), ["a","b","c"]);
});

test("manual changes swap only within the target group", () => {
  const changed = rotateCases(cases, [...cases, ...cases], { index: 1, caseId: "c" });
  assert.deepEqual(changed, ["a","c","b","a","b","c"]);
  assert.deepEqual(rotateCases(cases, changed), changed);
});

test("only newly released clues notify, scoped to one case even with shared clue IDs", () => {
  const clue = { id: "one", hidden: true };
  const open = { id: "two", hidden: false };
  const story = { id: "a" };
  const releases = { c_a: releaseChanges(story, [clue, open], {}, true, true) };
  assert.ok(releaseTime("a", clue, releases));
  assert.equal(releaseTime("a", open, releases), undefined);
  assert.equal(visible("b", clue, releases), false);
  assert.equal(releaseTime("b", clue, releases), undefined);
  assert.deepEqual(releaseChanges(story, [clue, open], releases, true, true), {});
  Object.assign(releases.c_a, releaseChanges(story, [clue], releases, false, true));
  assert.equal(visible("a", clue, releases), false);
  assert.equal(releaseTime("a", clue, releases), undefined);
  assert.ok(releaseChanges(story, [clue], releases, true, true).e_one > 0);
  assert.equal(releaseChanges(story, [clue], {}, true, false).e_one, true);
});
