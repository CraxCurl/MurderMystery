import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import crypto from "node:crypto";
import * as mystery from "../lib/mystery.ts";
import * as rotation from "../lib/rotation.ts";
import { load } from "./offline-loader.mjs";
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
test("six teams play a round offline through the API handlers", async () => {
  const memory = { config: { roundStatus: "waiting", timerDurationMinutes: 15 }, submissions: new Map() };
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
      routes.set(route, load("app/api/" + route + "/route.ts", imports, { URL }));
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
    const caseJson = { id, title: id, victim: { name: "V" }, summary: "Test", suspects: [], questions: [{ id: "q", question: "Test?", options: ["A", "B"] }], answerKey: { q: "B" }, evidence: [{ id: "e", title: "Hidden", content: "Test", hidden: true }] };
    await request(admin, { action: "save", caseJson });
  }
  const join = async (teamName) => { const data = await request(sub, { action: "join", teamName }, {}); return { "x-team-name": teamName, "x-team-token": data.teamToken }; };
  const first = await join("One");
  const teams = [first, ...await Promise.all(["Two", "Three", "Four", "Five", "Six"].map(join))];
  const roster = async () => await Promise.all(teams.map(h => request(sub, null, h)));
  let rows = await roster();
  assert.equal(rows[0].submission.caseId, "a");
  for (const id of ["a", "b", "c"])
    assert.equal(rows.filter(r => r.submission.caseId === id).length, 2);
  assert(rows.every(r => !r.caseData.evidence));
  const resumed = await request(sub, { action: "join", teamName: "One" }, first);
  assert.equal(resumed.isResume, true);
  await request("admin/submissions", { action: "assign_case", caseId: "c", teamName: "One" });
  rows = await roster();
  assert.equal(rows[0].submission.caseId, "c");
  assert.equal(rows.filter(r => r.submission.caseId === "c").length, 2);
  await request(cfg, { action: "set_duration", durationMinutes: 0 }, host, 400);
  await request(cfg, { action: "set_duration", durationMinutes: 10 });
  await request(cfg, { action: "start_round" });
  await request(cfg, { action: "adjust_time", adjustSeconds: 300 });
  assert.equal((await request("config")).config.timerDurationMinutes, 15);
  await request(sub, { action: "join", teamName: "Late" }, {}, 409);
  await request(admin, { action: "release", caseId: "c", clueId: "e", release: true });
  rows = await roster();
  for (const r of rows) {
    if (r.submission.caseId === "c")
      assert.ok(r.caseData.evidence[0].releasedAt);
    else
      assert.equal(r.caseData.evidence.length, 0);
    assert(!r.caseData.answerKey && !r.answerKey);
  }
  await request(admin, { action: "release", caseId: "c", release: true });
  assert.equal((await roster())[0].caseData.evidence[0].releasedAt, rows[0].caseData.evidence[0].releasedAt);
  await request(admin, { action: "release", caseId: "c", release: false });
  assert.equal((await roster())[0].caseData.evidence.length, 0);
  const submit = (i, answers, status = 200) => request(sub, { action: "submit", teamName: teams[i]["x-team-name"], answers, timeTakenSeconds: -1234 }, teams[i], status);
  await submit(0, { q: "invalid" }, 400);
  const attempts = await Promise.all([0, 1].map(() => dispatch(sub, { headers: first, method: "POST", body: JSON.stringify({ action: "submit", teamName: "One", answers: { q: "B" }, timeTakenSeconds: -1234 }) })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  const winner = (await roster())[0].submission;
  assert(winner.timeTakenSeconds >= 0 && winner.score <= 1000 && winner.score >= 750);
  await request("admin/submissions", { action: "force_submit", teamName: "Two" });
  await submit(1, { q: "B" }, 409);
  await submit(2, { q: "A" });
  await request(cfg, { action: "end_round" });
  await submit(3, { q: "B" }, 409);
  assert.equal((await roster())[0].leaderboard.length, 6);
  await request(cfg, { action: "reset_round" });
  assert.equal((await request(sub, { action: "join", teamName: "Fresh" }, {})).caseId, "a");
});
