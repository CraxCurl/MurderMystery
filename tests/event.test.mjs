import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import crypto from "node:crypto";
import * as mystery from "../lib/mystery.ts";
import * as rotation from "../lib/rotation.ts";
import { load } from "./offline-loader.mjs";

function assertPrivateScores(data) {
  assert.doesNotMatch(JSON.stringify(data), /"(score|cumulativeScore|breakdown|correctCount|totalCorrectCount|timeBonus|basePoints|roundHistory|timeTakenSeconds|totalTimeTakenSeconds|rank)":/);
  if (data.leaderboard) assert.deepEqual(data.leaderboard, []);
}

test("score uses the server clock and enforces the submission window", () => {
  const story = { questions: [{ id: "q", options: ["A", "B"] }], answerKey: { q: "B" } };
  const grade = (seconds, answers = { q: "B" }) => mystery.gradeSubmission(story, answers, new Date(0), 1, seconds * 1000);
  assert.equal(grade(30).score, 875);
  assert.equal(grade(60).score, 750);
  assert.equal(grade(75).timeTakenSeconds, 60);
  assert.equal(grade(75.001).status, 410);
  assert.equal(grade(10, {}).score, 0);
  assert.equal(grade(10, { bad: "B" }).status, 400);
});

test("six teams share one common mystery and receive revealed clues simultaneously", async () => {
  const memory = { config: { roundStatus: "waiting", timerDurationMinutes: 15, caseId: "", currentRound: 1, totalRounds: 1 }, submissions: new Map() };
  const db = { connectToDatabase: async () => ({ isConnected: false }), getInMemoryStore: () => memory };
  const host = { "x-admin-password": "fixture" };
  const imports = {
    mongoose: new mongoose.Mongoose(), "node:crypto": crypto, "./rotation": rotation,
    "./mongodb": db, "@/lib/mongodb": db, "./mystery": mystery, "@/lib/mystery": mystery,
    "@/models/GameConfig": {}, "@/models/Submission": {}, "next/server": { NextResponse: Response },
    "@/lib/admin-auth": { verifyAdminAuth: req => req.headers.has("x-admin-password") },
    "@/lib/session": { getSquadSessionFromReq: () => null, setSquadSessionCookie() { }, clearSquadSessionCookie() { } },
  };
  imports["./cases"] = imports["@/lib/cases"] = load("lib/cases.ts", imports);
  imports["@/lib/lobby"] = load("lib/lobby.ts", imports);
  const routes = new Map();
  async function dispatch(path, { method, headers, body }) {
    const route = path.split("?")[0];
    if (!routes.has(route))
      routes.set(route, load("app/api/" + route + "/route.ts", imports, { URL, process: { env: { ADMIN_PASSWORD: "fixture" } } }));
    return routes.get(route)[method](new Request("https://offline.invalid/api/" + path, { headers, method, body }));
  }
  async function request(path, body, headers = host, status = 200) {
    const method = body?.action === "force_submit" ? "DELETE" : body ? "POST" : "GET";
    if (method === "GET" && headers["x-team-name"])
      path += "?teamName=" + encodeURIComponent(headers["x-team-name"]);
    const res = await dispatch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    assert.equal(res.status, status, path + " " + res.status);
    return res.json();
  }
  const admin = "admin/cases", cfg = "admin/config", sub = "submissions";
  assert.equal((await request(admin)).cases.length, 0);
  await request(admin, null, {}, 401);
  await request(cfg, { action: "start_round" }, host, 409);
  await request(sub, { action: "join", teamName: "A" }, {}, 409);
  for (let id of ["a", "b", "c"]) {
    const caseJson = { id, title: `Case ${id}`, victim: { name: "V" }, summary: "Test", suspects: [], questions: [{ id: "q", question: "Test?", options: ["A", "B"] }], answerKey: { q: "B" }, evidence: [{ id: "e", title: "Hidden", content: "Test", hidden: true }] };
    await request(admin, { action: "save", caseJson });
  }
  const join = async (teamName) => { const data = await request(sub, { action: "join", teamName }, {}); return { "x-team-name": teamName, "x-team-token": data.teamToken }; };
  const first = await join("One");
  const teams = [first, ...await Promise.all(["Two", "Three", "Four", "Five", "Six"].map(join))];
  const roster = async () => await Promise.all(teams.map(h => request(sub, null, h)));
  let rows = await roster();

  // All teams receive the same common active case ("a" by default)
  assert(rows.every(r => r.submission.caseId === "a"));
  assert(rows.every(r => !r.caseData.evidence));
  const resumed = await request(sub, { action: "join", teamName: "One" }, first);
  assert.equal(resumed.isResume, true);

  // Per-team case assignment is disabled
  await request("admin/submissions", { action: "assign_case", caseId: "c", teamName: "One" }, host, 409);

  // Admin selects common case "c" — every waiting team updates together
  await request(admin, { action: "select_case", caseId: "c" });
  rows = await roster();
  assert(rows.every(r => r.submission.caseId === "c"));
  assert.equal((await request(admin)).activeCaseId, "c");

  await request(cfg, { action: "set_duration", durationMinutes: 0 }, host, 400);
  await request(cfg, { action: "set_duration", durationMinutes: 10 });
  await request(cfg, { action: "start_round" });
  await request(cfg, { action: "adjust_time", adjustSeconds: 300 });
  assert.equal((await request("config")).config.timerDurationMinutes, 15);
  await request(sub, { action: "join", teamName: "Late" }, {}, 409);

  // Changing the common case while round is active is rejected
  await request(admin, { action: "select_case", caseId: "a" }, host, 409);
  // Revealing clues from inactive cases is rejected
  await request(admin, { action: "release", caseId: "a", clueId: "e", release: true }, host, 409);

  // Releasing a clue on the active case shows it simultaneously to ALL teams and the projector
  const projBefore = await request("projector", null, {});
  assert.equal(projBefore.revealedClues.length, 0);
  await request(admin, { action: "release", caseId: "c", clueId: "e", release: true });
  rows = await roster();
  for (const r of rows) {
    assert.equal(r.submission.caseId, "c");
    assert.ok(r.caseData.evidence[0].releasedAt);
    assert(!r.caseData.answerKey && !r.answerKey);
  }
  const projLive = await request("projector", null, {});
  assert.equal(projLive.revealedClues.length, 1);
  assert.equal(projLive.revealedClues[0].title, "Hidden");
  assert.equal(projLive.leaderboard.length, 0);

  await request(admin, { action: "release", caseId: "c", release: true });
  assert.equal((await roster())[0].caseData.evidence[0].releasedAt, rows[0].caseData.evidence[0].releasedAt);
  await request(admin, { action: "release", caseId: "c", release: false });
  assert.equal((await roster())[0].caseData.evidence.length, 0);
  assert.equal((await request("projector", null, {})).revealedClues.length, 0);

  const submit = (i, answers, status = 200) => request(sub, { action: "submit", teamName: teams[i]["x-team-name"], answers, timeTakenSeconds: -1234 }, teams[i], status);
  await submit(0, { q: "invalid" }, 400);
  const attempts = await Promise.all([0, 1].map(() => dispatch(sub, { headers: first, method: "POST", body: JSON.stringify({ action: "submit", teamName: "One", answers: { q: "B" }, timeTakenSeconds: -1234 }) })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  assertPrivateScores(await attempts.find(r => r.ok).json());
  assertPrivateScores((await roster())[0]);
  const winner = (await request("admin/submissions")).submissions[0];
  assert(winner.timeTakenSeconds >= 0 && winner.score <= 1000 && winner.score >= 750);
  await request("admin/submissions", { action: "force_submit", teamName: "Two" });
  await submit(1, { q: "B" }, 409);
  await submit(2, { q: "A" });
  await request(cfg, { action: "end_round" });
  await submit(3, { q: "B" }, 409);
  assertPrivateScores((await roster())[0]);
  assert.equal((await request("admin/submissions")).submissions.length, 6);
  await request(cfg, { action: "reset_round" });
  assert.equal((await request(sub, { action: "join", teamName: "Fresh" }, {})).caseId, "c");
});

test("multi-round event uses one admin-selected case per round, syncs projector clues, and preserves cumulative scores", async () => {
  const memory = {
    config: { roundStatus: "waiting", timerDurationMinutes: 15, caseId: "", currentRound: 1, totalRounds: 1, eventName: "" },
    submissions: new Map(),
  };
  const db = { connectToDatabase: async () => ({ isConnected: false }), getInMemoryStore: () => memory };
  const host = { "x-admin-password": "fixture" };
  const imports = {
    mongoose: new mongoose.Mongoose(), "node:crypto": crypto, "./rotation": rotation,
    "./mongodb": db, "@/lib/mongodb": db, "./mystery": mystery, "@/lib/mystery": mystery,
    "@/models/GameConfig": {}, "@/models/Submission": {}, "next/server": { NextResponse: Response },
    "@/lib/admin-auth": { verifyAdminAuth: req => req.headers.has("x-admin-password") },
    "@/lib/session": { getSquadSessionFromReq: () => null, setSquadSessionCookie() { }, clearSquadSessionCookie() { } },
  };
  imports["./cases"] = imports["@/lib/cases"] = load("lib/cases.ts", imports);
  imports["@/lib/lobby"] = load("lib/lobby.ts", imports);
  const routes = new Map();
  async function dispatch(path, { method, headers, body }) {
    const route = path.split("?")[0];
    if (!routes.has(route))
      routes.set(route, load("app/api/" + route + "/route.ts", imports, { URL, process: { env: { ADMIN_PASSWORD: "fixture" } } }));
    return routes.get(route)[method](new Request("https://offline.invalid/api/" + path, { headers, method, body }));
  }
  async function request(path, body, headers = host, status = 200) {
    const method = body ? "POST" : "GET";
    if (method === "GET" && headers["x-team-name"])
      path += (path.includes("?") ? "&" : "?") + "teamName=" + encodeURIComponent(headers["x-team-name"]);
    const res = await dispatch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    assert.equal(res.status, status, path + " " + res.status);
    return res.json();
  }

  const imageId = "b".repeat(32);
  await imports["./cases"].saveImage(imageId, { mime: "image/png", bytes: Buffer.from("89504e470d0a1a0a", "hex") });

  const admin = "admin/cases", cfg = "admin/config", sub = "submissions";
  const roundCases = ["c1", "c2", "c3"];
  for (const id of roundCases) {
    const caseJson = {
      id, title: `Case ${id}`, subtitle: "", difficulty: "Easy",
      victim: { name: "V", role: "", timeOfDeath: "", location: "" },
      summary: "Story", suspects: [],
      questions: [{ id: "q", label: "Q1", question: "Who?", options: ["A", "B"] }],
      answerKey: { q: "B" },
      evidence: [
        { id: "img", title: "", tag: "", timestamp: "", type: "IMAGE", content: "", imageId, imageOnly: true, hidden: true },
      ],
    };
    await request(admin, { action: "save", caseJson });
  }

  await request(cfg, { action: "update_event_name", eventName: "Mystery Fest" });
  await request(cfg, { action: "set_total_rounds", totalRounds: 3 });

  const join = async (teamName) => {
    const data = await request(sub, { action: "join", teamName }, {});
    return { name: teamName, headers: { "x-team-name": teamName, "x-team-token": data.teamToken } };
  };
  const teams = [await join("Alpha"), await join("Beta"), await join("Gamma")];

  // Projector before event shows event name, total rounds, teams, no leaderboard, no clues
  const projBefore = await request("projector", null, {});
  assert.equal(projBefore.config.eventName, "Mystery Fest");
  assert.equal(projBefore.config.totalRounds, 3);
  assert.equal(projBefore.stats.totalTeams, 3);
  assert.equal(projBefore.leaderboard.length, 0);
  assert.equal(projBefore.revealedClues.length, 0);

  for (let i = 0; i < 3; i++) {
    const r = i + 1;
    const expectedCase = roundCases[i];
    if (r === 1) {
      await request(admin, { action: "select_case", caseId: expectedCase });
      await request(cfg, { action: "start_round", caseId: expectedCase });
    } else {
      // Between rounds, admin selects the common case for the upcoming round
      await request(admin, { action: "select_case", caseId: expectedCase });
      await request(cfg, { action: "next_round", caseId: expectedCase });
    }

    // Clues reset to hidden at the start of every round
    const projStart = await request("projector", null, {});
    assert.equal(projStart.config.currentRound, r);
    assert.equal(projStart.config.roundStatus, "active");
    assert.equal(projStart.config.activeCaseTitle, `Case ${expectedCase}`);
    assert.equal(projStart.revealedClues.length, 0);
    assert.equal(projStart.leaderboard.length, 0);

    // Every team gets the exact same selected case
    const rowsBefore = await Promise.all(teams.map(t => request(sub, null, t.headers)));
    rowsBefore.forEach(row => {
      assert.equal(row.currentRound, r);
      assert.equal(row.totalRounds, 3);
      assert.equal(row.submission.caseId, expectedCase);
      assert.equal(row.caseData.evidence.length, 0);
      assert.equal(row.answerKey, undefined);
      assert.equal(row.leaderboard.length, 0);
    });

    // Admin reveals the image-only clue — visible simultaneously to ALL teams and the projector
    await request(admin, { action: "release", caseId: expectedCase, clueId: "img", release: true });
    const rowsAfter = await Promise.all(teams.map(t => request(sub, null, t.headers)));
    rowsAfter.forEach(row => {
      const clue = row.caseData.evidence[0];
      assert.equal(clue.imageOnly, true);
      assert.equal(clue.title, "");
      assert.equal(clue.content, "");
      assert.ok(clue.imageUrl.includes(imageId));
    });
    const projRevealed = await request("projector", null, {});
    assert.equal(projRevealed.revealedClues.length, 1);
    assert.equal(projRevealed.revealedClues[0].imageOnly, true);
    assert.equal(projRevealed.revealedClues[0].title, "");
    assert.ok(projRevealed.revealedClues[0].imageUrl.includes(imageId));

    // Alpha & Beta answer correctly, Gamma answers wrong
    await request(sub, { action: "submit", teamName: "Alpha", answers: { q: "B" } }, teams[0].headers);
    await request(sub, { action: "submit", teamName: "Beta", answers: { q: "B" } }, teams[1].headers);
    await request(sub, { action: "submit", teamName: "Gamma", answers: { q: "A" } }, teams[2].headers);

    await request(cfg, { action: "end_round" });

    if (r < 3) {
      const between = await request(sub, null, teams[0].headers);
      assertPrivateScores(between);
      assert.equal(between.isFinalRoundEnded, false);
      assert.equal(between.answerKey, undefined);
      assert.equal(between.leaderboard.length, 0);
      await request(sub + "?leaderboard=true", null, {}, 403);
      await request(sub, { action: "join", teamName: "Late" }, {}, 409);
      const projBetween = await request("projector", null, {});
      assert.equal(projBetween.config.isFinalRoundEnded, false);
      assert.equal(projBetween.leaderboard.length, 0);
      assert.equal(projBetween.revealedClues.length, 0);
    }
  }

  // Only hosts get standings. Teams still receive the final case solutions.
  const finalAlpha = await request(sub, null, teams[0].headers);
  assert.equal(finalAlpha.isFinalRoundEnded, true);
  assert.ok(finalAlpha.answerKey);
  assert.equal(finalAlpha.roundReviews.length, 3);
  assert.deepEqual(finalAlpha.roundReviews.map(r => r.caseId), ["c1", "c2", "c3"]);
  assertPrivateScores(finalAlpha);
  assert.equal(finalAlpha.roundReviews[0].answerKey.q, "B");
  assertPrivateScores(await request(sub, { action: "join", teamName: "Alpha" }, teams[0].headers));
  await request(sub + "?leaderboard=true", null, {}, 403);
  await request("admin/submissions", null, teams[0].headers, 401);
  const standings = (await request("admin/submissions")).submissions;
  assert.equal(standings.length, 3);
  assert.equal(standings[0].totalCorrectCount, 3);
  assert.ok(standings[0].cumulativeScore >= 2250);
  assert.equal(standings[2].teamName, "Gamma");
  assert.equal(standings[2].totalCorrectCount, 0);

  const projFinal = await request("projector", null, {});
  assert.equal(projFinal.config.isFinalRoundEnded, true);
  assertPrivateScores(projFinal);

  // Resetting the event clears teams while preserving all saved mysteries & clue images
  await request(cfg, { action: "reset_round" });
  const casesAfter = await request(admin);
  assert.equal(casesAfter.cases.length, 3);
  assert.ok(await imports["./cases"].readImage(imageId));
  const projReset = await request("projector", null, {});
  assert.equal(projReset.stats.totalTeams, 0);
  assert.equal(projReset.config.currentRound, 1);
  assert.equal(projReset.config.totalRounds, 3);
});
