import { test } from "node:test";
import assert from "node:assert/strict";
import { rotateCases, assignNextRoundCases } from "../lib/rotation.ts";
import { releaseChanges, releaseTime, validateCase, visible } from "../lib/mystery.ts";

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

test("multi-round assignment avoids repeating cases until all have been played", () => {
  const teams = [
    { playedCaseIds: ["a"], lastCaseId: "a" },
    { playedCaseIds: ["b"], lastCaseId: "b" },
    { playedCaseIds: ["c"], lastCaseId: "c" },
  ];
  const r2 = assignNextRoundCases(cases, teams, 2);
  assert.equal(new Set(r2).size, 3);
  r2.forEach((id, i) => {
    assert.notEqual(id, teams[i].lastCaseId);
    teams[i].playedCaseIds.push(id);
    teams[i].lastCaseId = id;
  });

  const r3 = assignNextRoundCases(cases, teams, 3);
  assert.equal(new Set(r3).size, 3);
  r3.forEach((id, i) => {
    assert.equal(new Set([...teams[i].playedCaseIds, id]).size, 3);
    teams[i].playedCaseIds.push(id);
    teams[i].lastCaseId = id;
  });

  // Fourth round starts a new cycle while avoiding immediate back-to-back repeats
  const r4 = assignNextRoundCases(cases, teams, 4);
  assert.equal(new Set(r4).size, 3);
  r4.forEach((id, i) => assert.notEqual(id, teams[i].lastCaseId));

  // Single case still succeeds without errors
  assert.deepEqual(assignNextRoundCases(["only"], [{ playedCaseIds: ["only"], lastCaseId: "only" }], 2), ["only"]);
});

test("image-only clue validation skips text fields while requiring an image", () => {
  const imageId = "a".repeat(32);
  const base = {
    id: "case1",
    title: "Test Case",
    subtitle: "",
    difficulty: "Easy",
    summary: "Summary",
    victim: { name: "Victim", role: "", timeOfDeath: "", location: "" },
    suspects: [],
    questions: [{ id: "q1", label: "Q1", question: "Who?", options: ["A", "B"] }],
    answerKey: { q1: "A" },
  };
  const validImageOnly = {
    ...base,
    evidence: [{ id: "e1", title: "", tag: "", timestamp: "", type: "IMAGE", content: "", imageId, imageOnly: true, hidden: true }],
  };
  assert.equal(validateCase(validImageOnly), "");

  const missingImage = {
    ...base,
    evidence: [{ id: "e1", title: "", tag: "", timestamp: "", type: "IMAGE", content: "", imageOnly: true, hidden: true }],
  };
  assert.equal(validateCase(missingImage), "Upload an image for image-only clues.");

  const standardMissingTitle = {
    ...base,
    evidence: [{ id: "e1", title: "", tag: "Clue", timestamp: "", type: "CLUE", content: "Text", hidden: true }],
  };
  assert.equal(validateCase(standardMissingTitle), "Each clue needs a title and text or an image.");
});
