import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import Submission from "@/models/Submission";
import { clearSquadSessionCookie, getSquadSessionFromReq, setSquadSessionCookie } from "@/lib/session";
import { loadCase, hasCase, publicCase, currentConfig } from "@/lib/cases";
import { normalizeAnswer as normalizeString, baseScore } from "@/lib/mystery";
import crypto from "crypto";

export const dynamic = "force-dynamic";

// Scoring constants — max possible = 1000
const MAX_TIME_BONUS = 250;    // 250 time bonus → total cap 1000

// Helper to fetch sorted leaderboard
async function getLeaderboardList() {
  const { isConnected } = await connectToDatabase();
  if (isConnected) {
    const list = await Submission.find({})
      .select("teamName caseId squadBadge score breakdown timeTakenSeconds isSubmitted teamStatus joinedAt submittedAt")
      .sort({ score: -1, timeTakenSeconds: 1, submittedAt: 1 })
      .lean();
    return list;
  }
  const memory = getInMemoryStore();
  return Array.from(memory.submissions.values(), ({ teamToken, answers, ...row }) => row).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.timeTakenSeconds !== b.timeTakenSeconds) return a.timeTakenSeconds - b.timeTakenSeconds;
    return new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
  });
}

export async function GET(request: NextRequest) {
  try {
    const session = getSquadSessionFromReq(request);
    const { searchParams } = new URL(request.url);
    const teamName = searchParams.get("teamName") || session?.teamName;
    const teamToken = searchParams.get("teamToken") || request.headers.get("x-team-token") || session?.teamToken;
    const isPublicLeaderboardRequest = searchParams.get("leaderboard") === "true";

    const leaderboard = await getLeaderboardList();

    if (isPublicLeaderboardRequest) {
      const config = await currentConfig();
      if (config.roundStatus !== "ended") {
        return NextResponse.json(
          { success: false, error: "Leaderboard is available after the host ends the round." },
          { status: 409 }
        );
      }
      return NextResponse.json({ success: true, leaderboard });
    }

    if (!teamName) {
      return NextResponse.json({
        success: false,
        isRemoved: true,
        leaderboard,
        error: "No active squad session found.",
      }, { status: 200 });
    }

    const trimmedTeam = teamName.trim();
    const { isConnected } = await connectToDatabase();

    if (isConnected) {
      const submission = await Submission.findOne({ teamName: new RegExp(`^${trimmedTeam}$`, "i") });
      if (!submission) {
        const response = NextResponse.json({
          success: false,
          isRemoved: true,
          leaderboard,
          error: "Squad docket not found or reset by host.",
        }, { status: 200 });
        clearSquadSessionCookie(response);
        return response;
      }

      if (submission.teamToken !== teamToken) {
        return NextResponse.json({ success: false, error: "Unauthorized: Invalid team token." }, { status: 401 });
      }

      const config = await currentConfig();
      const caseData = await loadCase(submission.caseId);
      const answerKey = submission.teamStatus !== "waiting" && config.answerKeyRevealed ? (caseData.answerKey || {}) : undefined;

      return NextResponse.json({
        success: true,
        submission,
        roundStatus: config.roundStatus,
        roundStartedAt: config.roundStartedAt,
        timerDurationMinutes: config.timerDurationMinutes,
        caseData: submission.teamStatus === "waiting" ? { title: caseData.title } : publicCase(caseData, config.releases),
        answerKey,
        leaderboard,
        serverTime: new Date().toISOString(),
      });
    }

    // Fallback in-memory
    const memory = getInMemoryStore();
    const submission = memory.submissions.get(trimmedTeam.toLowerCase());
    if (!submission) {
      const response = NextResponse.json({
        success: false,
        isRemoved: true,
        leaderboard,
        error: "Squad docket not found or reset by host.",
      }, { status: 200 });
      clearSquadSessionCookie(response);
      return response;
    }
    if (submission.teamToken !== teamToken) {
      return NextResponse.json({ success: false, error: "Unauthorized: Invalid team token." }, { status: 401 });
    }

    const cfg = memory.config;
    const caseData = await loadCase(submission.caseId);
    const answerKey = submission.teamStatus !== "waiting" && cfg.answerKeyRevealed ? (caseData.answerKey || {}) : undefined;

    return NextResponse.json({
      success: true,
      submission,
      roundStatus: cfg.roundStatus || "waiting",
      roundStartedAt: cfg.roundStartedAt || null,
      timerDurationMinutes: cfg.timerDurationMinutes || 15,
      caseData: submission.teamStatus === "waiting" ? { title: caseData.title } : publicCase(caseData, cfg.releases),
      answerKey,
      leaderboard,
      serverTime: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const session = getSquadSessionFromReq(request);

    const { action, squadBadge, answers, timeTakenSeconds = 0 } = body;
    let teamName = body.teamName || session?.teamName;
    let teamToken = body.teamToken || request.headers.get("x-team-token") || session?.teamToken;

    if (!teamName || typeof teamName !== "string" || !teamName.trim()) {
      return NextResponse.json({ success: false, error: "Team name is required." }, { status: 400 });
    }

    const trimmedTeam = teamName.trim();
    const { isConnected } = await connectToDatabase();

    // ── JOIN ──────────────────────────────────────────────────────────────
    if (action === "join") {


      if (isConnected) {
        const existing = await Submission.findOne({ teamName: new RegExp(`^${trimmedTeam}$`, "i") });

        if (existing) {
          if (teamToken && existing.teamToken === teamToken) {
            const config = await currentConfig();
            const response = NextResponse.json({
              success: true,
              message: "Session resumed.",
              teamToken: existing.teamToken,
              submission: existing,
              roundStatus: config.roundStatus,
              isResume: true,
            });
            setSquadSessionCookie(response, {
              teamName: existing.teamName,
              teamToken: existing.teamToken,
              squadBadge: existing.squadBadge || "search",
              caseId: existing.caseId,
            });
            return response;
          }
          return NextResponse.json(
            { success: false, error: `Team name '${trimmedTeam}' is already taken! Please choose a unique team name.` },
            { status: 409 }
          );
        }

        const config = await currentConfig();
        const teamCount = await Submission.countDocuments({});
        const assignedCaseId = config.caseId;
        if (config.roundStatus !== "waiting" || !await hasCase(assignedCaseId)) return NextResponse.json({ success: false, error: "Waiting for the host to select a case." }, { status: 409 });

        const newTeamToken = crypto.randomBytes(16).toString("hex");
        const now = new Date();

        const newSubmission = await Submission.create({
          teamName: trimmedTeam,
          caseId: assignedCaseId,
          squadBadge: squadBadge || "search",
          teamToken: newTeamToken,
          assignedQuestionIndex: teamCount,
          teamStatus: "waiting",
          isSubmitted: false,
          joinedAt: now,
          startTime: now,
        });

        const response = NextResponse.json({
          success: true,
          teamToken: newTeamToken,
          submission: newSubmission,
          roundStatus: config.roundStatus,
          message: `Squad registered. Assigned case: ${assignedCaseId}`,
        });

        setSquadSessionCookie(response, {
          teamName: newSubmission.teamName,
          teamToken: newTeamToken,
          squadBadge: newSubmission.squadBadge || "search",
          caseId: newSubmission.caseId,
        });

        return response;
      } else {
        const memory = getInMemoryStore();
        const key = trimmedTeam.toLowerCase();
        const existing = memory.submissions.get(key);

        if (existing) {
          if (teamToken && existing.teamToken === teamToken) {
            const response = NextResponse.json({
              success: true,
              message: "Session resumed in memory.",
              teamToken: existing.teamToken,
              submission: existing,
              roundStatus: memory.config.roundStatus || "waiting",
              isResume: true,
            });
            setSquadSessionCookie(response, {
              teamName: existing.teamName,
              teamToken: existing.teamToken,
              squadBadge: existing.squadBadge || "search",
              caseId: existing.caseId,
            });
            return response;
          }
          return NextResponse.json(
            { success: false, error: `Team name '${trimmedTeam}' is already taken!` },
            { status: 409 }
          );
        }

        const cfg = memory.config;
        const teamCount = memory.submissions.size;
        const assignedCaseId = cfg.caseId;
        if (cfg.roundStatus !== "waiting" || !await hasCase(assignedCaseId)) return NextResponse.json({ success: false, error: "Waiting for the host to select a case." }, { status: 409 });

        const newTeamToken = crypto.randomBytes(16).toString("hex");
        const nowISO = new Date().toISOString();

        const newSubmission = {
          teamName: trimmedTeam,
          caseId: assignedCaseId,
          squadBadge: squadBadge || "search",
          teamToken: newTeamToken,
          assignedQuestionIndex: teamCount,
          teamStatus: "waiting" as const,
          answers: {},
          score: 0,
          breakdown: { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
          timeTakenSeconds: 0,
          isSubmitted: false,
          joinedAt: nowISO,
          startTime: nowISO,
        };

        memory.submissions.set(key, newSubmission);

        const response = NextResponse.json({
          success: true,
          teamToken: newTeamToken,
          submission: newSubmission,
          roundStatus: cfg.roundStatus || "waiting",
          message: `Squad registered in memory. Assigned case: ${assignedCaseId}`,
        });

        setSquadSessionCookie(response, {
          teamName: newSubmission.teamName,
          teamToken: newTeamToken,
          squadBadge: newSubmission.squadBadge,
          caseId: newSubmission.caseId,
        });

        return response;
      }
    }

    // ── SUBMIT ────────────────────────────────────────────────────────────
    if (action === "submit") {
      if (!answers || typeof answers !== "object") {
        return NextResponse.json({ success: false, error: "Answers payload is required." }, { status: 400 });
      }
      if (!teamToken) {
        return NextResponse.json({ success: false, error: "Unauthorized: Missing team security token." }, { status: 401 });
      }

      if (isConnected) {
        const submission = await Submission.findOne({ teamName: new RegExp(`^${trimmedTeam}$`, "i") });
        if (!submission) return NextResponse.json({ success: false, error: "Squad not found." }, { status: 404 });
        if (submission.teamToken !== teamToken) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });

        const config = await currentConfig();
        if (config.roundStatus !== "active" || submission.teamStatus !== "active") {
          return NextResponse.json(
            { success: false, error: "The host has not started this round, or it has already ended." },
            { status: 409 }
          );
        }
        const caseData = await loadCase(submission.caseId);
        const questions: Array<{ id: string }> = caseData.questions || [];
        const answerKey: Record<string, string> = caseData.answerKey || {};

        let correctCount = 0;
        questions.forEach((q) => {
          const teamAns = normalizeString(answers[q.id]);
          const correctAns = normalizeString(answerKey[q.id]);
          if (teamAns && correctAns && teamAns === correctAns) {
            correctCount++;
          }
        });

        const basePoints = baseScore(correctCount, questions.length);
        const totalRoundSeconds = config.timerDurationMinutes * 60;
        const timeBonus = correctCount > 0
          ? Math.floor((Math.max(0, totalRoundSeconds - timeTakenSeconds) / totalRoundSeconds) * MAX_TIME_BONUS)
          : 0;
        const totalScore = Math.min(1000, basePoints + timeBonus);

        submission.answers = answers;
        submission.score = totalScore;
        submission.breakdown = { correctCount, totalQuestions: questions.length, basePoints, timeBonus };
        submission.timeTakenSeconds = timeTakenSeconds;
        submission.isSubmitted = true;
        submission.teamStatus = "submitted";
        submission.submittedAt = new Date();
        await submission.save();

        return NextResponse.json({ success: true, message: "Answers recorded.", submission });
      } else {
        const memory = getInMemoryStore();
        const key = trimmedTeam.toLowerCase();
        const submission = memory.submissions.get(key);
        if (!submission) return NextResponse.json({ success: false, error: "Squad not found." }, { status: 404 });
        if (submission.teamToken !== teamToken) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });

        const cfg = memory.config;
        if (cfg.roundStatus !== "active" || submission.teamStatus !== "active") {
          return NextResponse.json(
            { success: false, error: "The host has not started this round, or it has already ended." },
            { status: 409 }
          );
        }
        const caseData = await loadCase(submission.caseId);
        const questions: Array<{ id: string }> = caseData.questions || [];
        const answerKey: Record<string, string> = caseData.answerKey || {};

        let correctCount = 0;
        questions.forEach((q) => {
          const teamAns = normalizeString(answers[q.id]);
          const correctAns = normalizeString(answerKey[q.id]);
          if (teamAns && correctAns && teamAns === correctAns) {
            correctCount++;
          }
        });

        const basePoints = baseScore(correctCount, questions.length);
        const totalRoundSeconds = (cfg.timerDurationMinutes || 15) * 60;
        const timeBonus = correctCount > 0
          ? Math.floor((Math.max(0, totalRoundSeconds - timeTakenSeconds) / totalRoundSeconds) * MAX_TIME_BONUS)
          : 0;

        submission.answers = answers;
        submission.score = Math.min(1000, basePoints + timeBonus);
        submission.breakdown = { correctCount, totalQuestions: questions.length, basePoints, timeBonus };
        submission.timeTakenSeconds = timeTakenSeconds;
        submission.isSubmitted = true;
        submission.teamStatus = "submitted";
        submission.submittedAt = new Date().toISOString();
        memory.submissions.set(key, submission);

        return NextResponse.json({ success: true, message: "Answers recorded.", submission });
      }
    }

    return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || "Failed to process submission." }, { status: 500 });
  }
}
