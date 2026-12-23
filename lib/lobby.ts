import mongoose, { ClientSession } from "mongoose";
import { randomBytes } from "node:crypto";
import GameConfig from "@/models/GameConfig";
import Submission from "@/models/Submission";
import { caseIds, currentConfig, saveCase } from "./cases";
import { connectToDatabase, getInMemoryStore } from "./mongodb";
import { Mystery } from "./mystery";
import { rotateCases } from "./rotation";

type Change =
  | { action: "join"; teamName: string; squadBadge: string }
  | { action: "save"; story: Mystery }
  | { action: "swap"; teamName: string; caseId: string }
  | { action: "end_round" }
  | { action: "reset_round" }
  | { action: "start" };

type Result = { error: string } | { success: true; caseId?: string; teamToken?: string };

async function applyChange(change: Change, session?: ClientSession): Promise<Result> {
  if (change.action === "reset_round" || change.action === "end_round") {
    const reset = change.action === "reset_round";
    const patch = reset
      ? { roundStatus: "waiting", roundStartedAt: null, releases: {}, answerKeyRevealed: false }
      : { roundStatus: "ended", answerKeyRevealed: true };
    const error = "Only an active round can be ended.";
    if (session) {
      const result = await GameConfig.updateOne({ configKey: "global", ...(!reset && { roundStatus: "active" }) },
        { $set: patch, $inc: { lobbyRevision: 1 } }, { session });
      if (!result.matchedCount) return { error };
      if (reset) await Submission.deleteMany({}, { session });
      else await Submission.updateMany({ teamStatus: { $in: ["waiting", "active"] } },
        { $set: { teamStatus: "ended" } }, { session });
    } else {
      const memory = getInMemoryStore();
      if (!reset && memory.config.roundStatus !== "active") return { error };
      Object.assign(memory.config, patch);
      if (reset) memory.submissions.clear();
      else memory.submissions.forEach(team => {
        if (!team.isSubmitted) team.teamStatus = "ended";
      });
    }
    return { success: true };
  }
  // Write first so MongoDB retries concurrent joins against the latest roster.
  const config = session
    ? await GameConfig.findOneAndUpdate({ configKey: "global", roundStatus: "waiting" },
        { $inc: { lobbyRevision: 1 } }, { new: true, session })
    : getInMemoryStore().config;
  if (config?.roundStatus !== "waiting") return { error: "Registration is closed." };

  const teams = session
    ? await Submission.find({ teamStatus: "waiting" }, "teamName caseId").sort({ joinedAt: 1, _id: 1 }).session(session)
    : Array.from(getInMemoryStore().submissions.values()).filter(t => t.teamStatus === "waiting");
  const index = "teamName" in change
    ? teams.findIndex(t => t.teamName.toLowerCase() === change.teamName.toLowerCase()) : -1;
  if (change.action === "join" && index !== -1) return { error: "Team name already taken." };
  if (change.action === "save") {
    if (!await saveCase(change.story, session)) return { error: "A clue image is missing or expired. Please re-upload it." };
    const key = "c_" + change.story.id;
    if (session) await GameConfig.updateOne({ configKey: "global" }, { $unset: { ["releases." + key]: 1 } }, { session });
    else if (config.releases) delete config.releases[key];
  }

  const ids = await caseIds(session);
  if (!ids.length) return { error: "Waiting for the host to add a mystery." };
  if (change.action === "swap" && (index < 0 || !ids.includes(change.caseId)))
    return { error: "Select a waiting team and an available case." };

  const previous = teams.map(t => t.caseId);
  if (change.action === "join") previous.push("");
  const plan = rotateCases(ids, previous, change.action === "swap" ? { index, caseId: change.caseId } : undefined);
  const updates = teams.flatMap((team, i) => {
    if (team.caseId === plan[i]) return [];
    if (!session) team.caseId = plan[i];
    return [{ updateOne: { filter: { teamName: team.teamName, teamStatus: "waiting" }, update: { $set: { caseId: plan[i] } } } }];
  });
  if (session && updates.length) await Submission.bulkWrite(updates, { session });

  if (change.action === "join") {
    const now = new Date().toISOString();
    const team = {
      teamName: change.teamName, caseId: plan[teams.length], squadBadge: change.squadBadge,
      teamToken: randomBytes(16).toString("hex"), assignedQuestionIndex: teams.length,
      teamStatus: "waiting" as const, isSubmitted: false, joinedAt: now, startTime: now,
      answers: {}, score: 0, timeTakenSeconds: 0,
      breakdown: { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
    };
    if (session) await Submission.create([team], { session });
    else getInMemoryStore().submissions.set(team.teamName.toLowerCase(), team);
    return { success: true, teamToken: team.teamToken, caseId: team.caseId };
  }
  if (change.action === "start") {
    const start = { roundStartedAt: new Date().toISOString(), roundStatus: "active", answerKeyRevealed: false };
    if (session) {
      await GameConfig.updateOne({ configKey: "global" }, { $set: start }, { session });
      await Submission.updateMany({ teamStatus: "waiting" }, { $set: { teamStatus: "active" } }, { session });
    } else {
      Object.assign(config, start);
      teams.forEach(t => { t.teamStatus = "active"; });
    }
  }
  return { success: true, caseId: change.action === "save" ? change.story.id : undefined };
}

declare global {
  var lobbyQueue: Promise<void> | undefined;
}

export async function updateLobby(change: Change): Promise<Result> {
  if ((await connectToDatabase()).isConnected) {
    await currentConfig();
    return mongoose.connection.transaction(session => applyChange(change, session));
  }
  const pending = (global.lobbyQueue ?? Promise.resolve()).then(() => applyChange(change));
  global.lobbyQueue = pending.then(() => {}, () => {});
  return pending;
}
