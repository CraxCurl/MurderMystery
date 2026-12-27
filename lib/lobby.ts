import mongoose, { ClientSession } from "mongoose";
import { randomBytes } from "node:crypto";
import GameConfig from "@/models/GameConfig";
import Submission from "@/models/Submission";
import { caseIds, currentConfig, saveCase } from "./cases";
import { connectToDatabase, getInMemoryStore } from "./mongodb";
import { computeCumulativeTotals, Mystery, RoundRecord, toPlainAnswers } from "./mystery";
import { assignNextRoundCases, rotateCases } from "./rotation";

type Change =
  | { action: "join"; teamName: string; squadBadge: string }
  | { action: "save"; story: Mystery }
  | { action: "swap"; teamName: string; caseId: string }
  | { action: "end_round" }
  | { action: "next_round" }
  | { action: "reset_round" }
  | { action: "start" };

type Result = { error: string } | { success: true; caseId?: string; teamToken?: string };

function nextRoundLabel(existing: string | undefined, nextRound: number) {
  if (!existing || /^Round\s+\d+$/i.test(existing.trim())) {
    return `Round ${nextRound}`;
  }
  return existing;
}

function buildHistoryEntry(team: any, roundNumber: number): RoundRecord {
  return {
    roundNumber,
    caseId: team.caseId,
    answers: toPlainAnswers(team.answers),
    score: team.score || 0,
    breakdown: {
      correctCount: team.breakdown?.correctCount || 0,
      totalQuestions: team.breakdown?.totalQuestions || 0,
      basePoints: team.breakdown?.basePoints || 0,
      timeBonus: team.breakdown?.timeBonus || 0,
    },
    timeTakenSeconds: team.timeTakenSeconds || 0,
    isSubmitted: Boolean(team.isSubmitted),
    submittedAt: team.submittedAt ? new Date(team.submittedAt).toISOString() : undefined,
  };
}

async function applyChange(change: Change, session?: ClientSession): Promise<Result> {
  if (change.action === "reset_round") {
    const patch = {
      roundStatus: "waiting" as const,
      currentRound: 1,
      roundStartedAt: null,
      releases: {},
      answerKeyRevealed: false,
    };
    if (session) {
      const cfg = await GameConfig.findOne({ configKey: "global" }).session(session);
      const resetName = nextRoundLabel(cfg?.roundName, 1);
      await GameConfig.updateOne(
        { configKey: "global" },
        { $set: { ...patch, roundName: resetName }, $inc: { lobbyRevision: 1 } },
        { session }
      );
      await Submission.deleteMany({}, { session });
    } else {
      const memory = getInMemoryStore();
      Object.assign(memory.config, patch, {
        roundName: nextRoundLabel(memory.config.roundName, 1),
      });
      memory.submissions.clear();
    }
    return { success: true };
  }

  if (change.action === "end_round") {
    const error = "Only an active round can be ended.";
    if (session) {
      const cfg = await GameConfig.findOne({ configKey: "global", roundStatus: "active" }).session(session);
      if (!cfg) return { error };
      const currentRound = Math.max(1, cfg.currentRound || 1);
      const totalRounds = Math.max(1, cfg.totalRounds || 1);
      const isFinalRound = currentRound >= totalRounds;
      const roundDuration = Math.max(0, (cfg.timerDurationMinutes || 15) * 60);

      await GameConfig.updateOne(
        { configKey: "global", roundStatus: "active" },
        {
          $set: { roundStatus: "ended", answerKeyRevealed: isFinalRound },
          $inc: { lobbyRevision: 1 },
        },
        { session }
      );

      const teams = await Submission.find({}).session(session);
      if (teams.length) {
        const bulk = teams.map((team: any) => {
          const wasUnsubmitted = !team.isSubmitted && (team.teamStatus === "waiting" || team.teamStatus === "active");
          const currentTime = wasUnsubmitted ? roundDuration : (team.timeTakenSeconds || 0);
          const currentScore = wasUnsubmitted ? 0 : (team.score || 0);
          const currentBreakdown = wasUnsubmitted
            ? {
                correctCount: 0,
                totalQuestions: team.breakdown?.totalQuestions || 0,
                basePoints: 0,
                timeBonus: 0,
              }
            : (team.breakdown || { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 });
          const totals = computeCumulativeTotals(team.roundHistory || [], {
            score: currentScore,
            breakdown: currentBreakdown,
            timeTakenSeconds: currentTime,
          });
          return {
            updateOne: {
              filter: { _id: team._id },
              update: {
                $set: {
                  ...(wasUnsubmitted
                    ? { teamStatus: "ended" as const, score: 0, timeTakenSeconds: currentTime, breakdown: currentBreakdown }
                    : {}),
                  ...totals,
                },
              },
            },
          };
        });
        await Submission.bulkWrite(bulk, { session });
      }
      return { success: true };
    } else {
      const memory = getInMemoryStore();
      if (memory.config.roundStatus !== "active") return { error };
      const currentRound = Math.max(1, memory.config.currentRound || 1);
      const totalRounds = Math.max(1, memory.config.totalRounds || 1);
      const isFinalRound = currentRound >= totalRounds;
      const roundDuration = Math.max(0, (memory.config.timerDurationMinutes || 15) * 60);

      Object.assign(memory.config, {
        roundStatus: "ended",
        answerKeyRevealed: isFinalRound,
      });

      memory.submissions.forEach(team => {
        if (!team.isSubmitted && (team.teamStatus === "waiting" || team.teamStatus === "active")) {
          team.teamStatus = "ended";
          team.score = 0;
          team.timeTakenSeconds = roundDuration;
          team.breakdown = {
            correctCount: 0,
            totalQuestions: team.breakdown?.totalQuestions || 0,
            basePoints: 0,
            timeBonus: 0,
          };
        }
        const totals = computeCumulativeTotals(team.roundHistory || [], {
          score: team.score || 0,
          breakdown: team.breakdown,
          timeTakenSeconds: team.timeTakenSeconds || 0,
        });
        Object.assign(team, totals);
      });
      return { success: true };
    }
  }

  if (change.action === "next_round") {
    const now = new Date().toISOString();
    const ids = await caseIds(session);
    if (!ids.length) return { error: "Add at least one mystery case before starting the next round." };

    if (session) {
      const cfg = await GameConfig.findOne({ configKey: "global", roundStatus: "ended" }).session(session);
      if (!cfg) return { error: "End the current round before starting the next round." };
      const currentRound = Math.max(1, cfg.currentRound || 1);
      const totalRounds = Math.max(1, cfg.totalRounds || 1);
      if (currentRound >= totalRounds) return { error: "All rounds are already completed." };

      const nextRound = currentRound + 1;
      const teams = await Submission.find({}).sort({ joinedAt: 1, _id: 1 }).session(session);
      const rotationInput = teams.map((team: any) => {
        const played = Array.isArray(team.playedCaseIds) ? [...team.playedCaseIds] : [];
        if (team.caseId && !played.includes(team.caseId)) played.push(team.caseId);
        // Include repeat occurrences cleanly so multi-cycle fairness works accurately
        const historyCases = (team.roundHistory || []).map((h: RoundRecord) => h.caseId).filter(Boolean);
        const allPlayed = historyCases.length ? [...historyCases, team.caseId].filter(Boolean) : played;
        return { playedCaseIds: allPlayed, lastCaseId: team.caseId };
      });
      const assigned = assignNextRoundCases(ids, rotationInput, nextRound);

      if (teams.length) {
        const bulk = teams.map((team: any, i: number) => {
          const history: RoundRecord[] = [...(team.roundHistory || []), buildHistoryEntry(team, currentRound)];
          const played: string[] = Array.isArray(team.playedCaseIds) ? [...team.playedCaseIds] : [];
          if (team.caseId && !played.includes(team.caseId)) played.push(team.caseId);
          const nextCaseId = assigned[i];
          if (nextCaseId && !played.includes(nextCaseId)) played.push(nextCaseId);
          const totals = computeCumulativeTotals(history);

          return {
            updateOne: {
              filter: { _id: team._id },
              update: {
                $set: {
                  caseId: nextCaseId,
                  playedCaseIds: played,
                  roundHistory: history,
                  answers: {},
                  score: 0,
                  breakdown: { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
                  timeTakenSeconds: 0,
                  isSubmitted: false,
                  teamStatus: "active" as const,
                  startTime: new Date(now),
                  ...totals,
                },
                $unset: { submittedAt: 1 as const },
              },
            },
          };
        });
        await Submission.bulkWrite(bulk, { session });
      }

      await GameConfig.updateOne(
        { configKey: "global" },
        {
          $set: {
            currentRound: nextRound,
            roundName: nextRoundLabel(cfg.roundName, nextRound),
            roundStatus: "active",
            roundStartedAt: new Date(now),
            releases: {},
            answerKeyRevealed: false,
          },
          $inc: { lobbyRevision: 1 },
        },
        { session }
      );
      return { success: true };
    } else {
      const memory = getInMemoryStore();
      const cfg = memory.config;
      if (cfg.roundStatus !== "ended") return { error: "End the current round before starting the next round." };
      const currentRound = Math.max(1, cfg.currentRound || 1);
      const totalRounds = Math.max(1, cfg.totalRounds || 1);
      if (currentRound >= totalRounds) return { error: "All rounds are already completed." };

      const nextRound = currentRound + 1;
      const teams = Array.from(memory.submissions.values()).sort(
        (a, b) => new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime()
      );
      const rotationInput = teams.map(team => {
        const historyCases = (team.roundHistory || []).map(h => h.caseId).filter(Boolean);
        const allPlayed = historyCases.length ? [...historyCases, team.caseId].filter(Boolean) : [...(team.playedCaseIds || []), team.caseId].filter(Boolean);
        return { playedCaseIds: allPlayed, lastCaseId: team.caseId };
      });
      const assigned = assignNextRoundCases(ids, rotationInput, nextRound);

      teams.forEach((team, i) => {
        const history: RoundRecord[] = [...(team.roundHistory || []), buildHistoryEntry(team, currentRound)];
        const played = Array.isArray(team.playedCaseIds) ? [...team.playedCaseIds] : [];
        if (team.caseId && !played.includes(team.caseId)) played.push(team.caseId);
        const nextCaseId = assigned[i];
        if (nextCaseId && !played.includes(nextCaseId)) played.push(nextCaseId);
        const totals = computeCumulativeTotals(history);

        Object.assign(team, {
          caseId: nextCaseId,
          playedCaseIds: played,
          roundHistory: history,
          answers: {},
          score: 0,
          breakdown: { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
          timeTakenSeconds: 0,
          isSubmitted: false,
          teamStatus: "active" as const,
          startTime: now,
          submittedAt: undefined,
          ...totals,
        });
      });

      Object.assign(cfg, {
        currentRound: nextRound,
        roundName: nextRoundLabel(cfg.roundName, nextRound),
        roundStatus: "active",
        roundStartedAt: now,
        releases: {},
        answerKeyRevealed: false,
      });
      return { success: true };
    }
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
    return [{ updateOne: { filter: { teamName: team.teamName, teamStatus: "waiting" }, update: { $set: { caseId: plan[i], playedCaseIds: [plan[i]] } } } }];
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
      playedCaseIds: [plan[teams.length]],
      roundHistory: [] as RoundRecord[],
      cumulativeScore: 0,
      totalCorrectCount: 0,
      totalQuestionsCount: 0,
      totalTimeTakenSeconds: 0,
    };
    if (session) await Submission.create([team], { session });
    else getInMemoryStore().submissions.set(team.teamName.toLowerCase(), team);
    return { success: true, teamToken: team.teamToken, caseId: team.caseId };
  }
  if (change.action === "start") {
    const now = new Date().toISOString();
    const start = {
      currentRound: 1,
      roundStartedAt: now,
      roundStatus: "active" as const,
      answerKeyRevealed: false,
    };
    if (session) {
      await GameConfig.updateOne({ configKey: "global" }, { $set: start }, { session });
      const waitingTeams = await Submission.find({ teamStatus: "waiting" }).session(session);
      if (waitingTeams.length) {
        const bulk = waitingTeams.map((t: any) => ({
          updateOne: {
            filter: { _id: t._id },
            update: {
              $set: {
                teamStatus: "active" as const,
                playedCaseIds: t.caseId ? [t.caseId] : [],
                roundHistory: [],
                cumulativeScore: 0,
                totalCorrectCount: 0,
                totalQuestionsCount: 0,
                totalTimeTakenSeconds: 0,
              },
            },
          },
        }));
        await Submission.bulkWrite(bulk, { session });
      }
    } else {
      Object.assign(config, start);
      teams.forEach(t => {
        t.teamStatus = "active";
        t.playedCaseIds = t.caseId ? [t.caseId] : [];
        t.roundHistory = [];
        t.cumulativeScore = 0;
        t.totalCorrectCount = 0;
        t.totalQuestionsCount = 0;
        t.totalTimeTakenSeconds = 0;
      });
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
