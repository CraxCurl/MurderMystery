import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import Submission from "@/models/Submission";
import { clearSquadSessionCookie, getSquadSessionFromReq, setSquadSessionCookie } from "@/lib/session";
import { loadCase, publicCase, currentConfig } from "@/lib/cases";
import { computeCumulativeTotals, gradeSubmission, RoundRecord, toPlainAnswers } from "@/lib/mystery";
import { updateLobby } from "@/lib/lobby";

export const dynamic = "force-dynamic";

function sortLeaderboard(rows: any[]) {
  return [...rows].sort((a: any, b: any) => {
    const scoreA = typeof a.cumulativeScore === "number" ? a.cumulativeScore : (a.score || 0);
    const scoreB = typeof b.cumulativeScore === "number" ? b.cumulativeScore : (b.score || 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    const timeA = typeof a.totalTimeTakenSeconds === "number" ? a.totalTimeTakenSeconds : (a.timeTakenSeconds || 0);
    const timeB = typeof b.totalTimeTakenSeconds === "number" ? b.totalTimeTakenSeconds : (b.timeTakenSeconds || 0);
    if (timeA !== timeB) return timeA - timeB;
    return new Date(a.joinedAt || 0).getTime() - new Date(b.joinedAt || 0).getTime();
  });
}

// Helper to fetch sorted leaderboard (safe public fields only)
async function getLeaderboardList() {
  const { isConnected } = await connectToDatabase();
  if (isConnected) {
    const list = await Submission.find({})
      .select("teamName caseId squadBadge score breakdown timeTakenSeconds isSubmitted teamStatus joinedAt submittedAt cumulativeScore totalCorrectCount totalQuestionsCount totalTimeTakenSeconds roundHistory")
      .lean();
    return sortLeaderboard(
      list.map((row: any) => {
        const { roundHistory = [], ...rest } = row;
        return {
          ...rest,
          cumulativeScore: typeof row.cumulativeScore === "number" ? row.cumulativeScore : (row.score || 0),
          totalCorrectCount: typeof row.totalCorrectCount === "number" ? row.totalCorrectCount : (row.breakdown?.correctCount || 0),
          totalQuestionsCount: typeof row.totalQuestionsCount === "number" ? row.totalQuestionsCount : (row.breakdown?.totalQuestions || 0),
          totalTimeTakenSeconds: typeof row.totalTimeTakenSeconds === "number" ? row.totalTimeTakenSeconds : (row.timeTakenSeconds || 0),
          roundsPlayed: roundHistory.length + (row.isSubmitted || row.teamStatus === "ended" ? 1 : 0),
        };
      })
    );
  }
  const memory = getInMemoryStore();
  return sortLeaderboard(
    Array.from(memory.submissions.values(), ({ teamToken, answers, roundHistory = [], ...row }) => ({
      ...row,
      cumulativeScore: typeof row.cumulativeScore === "number" ? row.cumulativeScore : (row.score || 0),
      totalCorrectCount: typeof row.totalCorrectCount === "number" ? row.totalCorrectCount : (row.breakdown?.correctCount || 0),
      totalQuestionsCount: typeof row.totalQuestionsCount === "number" ? row.totalQuestionsCount : (row.breakdown?.totalQuestions || 0),
      totalTimeTakenSeconds: typeof row.totalTimeTakenSeconds === "number" ? row.totalTimeTakenSeconds : (row.timeTakenSeconds || 0),
      roundsPlayed: roundHistory.length + (row.isSubmitted || row.teamStatus === "ended" ? 1 : 0),
    }))
  );
}

async function buildRoundReviews(submission: any, currentRound: number) {
  const history: RoundRecord[] = submission.roundHistory || [];
  const entries = [
    ...history.map(h => ({
      roundNumber: h.roundNumber,
      caseId: h.caseId,
      answers: toPlainAnswers(h.answers),
      score: h.score || 0,
      breakdown: h.breakdown || { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
      timeTakenSeconds: h.timeTakenSeconds || 0,
      isSubmitted: Boolean(h.isSubmitted),
    })),
    {
      roundNumber: currentRound,
      caseId: submission.caseId,
      answers: toPlainAnswers(submission.answers),
      score: submission.score || 0,
      breakdown: submission.breakdown || { correctCount: 0, totalQuestions: 0, basePoints: 0, timeBonus: 0 },
      timeTakenSeconds: submission.timeTakenSeconds || 0,
      isSubmitted: Boolean(submission.isSubmitted),
    },
  ];

  const reviews = await Promise.all(
    entries.map(async entry => {
      try {
        const story = await loadCase(entry.caseId);
        return {
          ...entry,
          caseTitle: story.title || entry.caseId,
          questions: (story.questions || []).map(q => ({ id: q.id, label: q.label, question: q.question })),
          answerKey: story.answerKey || {},
        };
      } catch {
        return {
          ...entry,
          caseTitle: entry.caseId,
          questions: [],
          answerKey: {},
        };
      }
    })
  );

  return reviews;
}

export async function GET(request: NextRequest) {
  try {
    const session = getSquadSessionFromReq(request);
    const { searchParams } = new URL(request.url);
    const teamName = searchParams.get("teamName") || session?.teamName;
    const teamToken = searchParams.get("teamToken") || request.headers.get("x-team-token") || session?.teamToken;
    const isPublicLeaderboardRequest = searchParams.get("leaderboard") === "true";

    if (isPublicLeaderboardRequest) {
      const config = await currentConfig();
      const totalRounds = Math.max(1, config.totalRounds || 1);
      const currentRound = Math.max(1, config.currentRound || 1);
      if (config.roundStatus !== "ended" || currentRound < totalRounds) {
        return NextResponse.json(
          { success: false, error: "Leaderboard is available after the final round ends." },
          { status: 409 }
        );
      }
      return NextResponse.json({ success: true, leaderboard: await getLeaderboardList() });
    }

    if (!teamName) {
      return NextResponse.json({
        success: false,
        isRemoved: true,
        error: "No active squad session found.",
      }, { status: 200 });
    }

    const trimmedTeam = teamName.trim();
    const { isConnected } = await connectToDatabase();

    let submission: any = null;
    if (isConnected) {
      submission = await Submission.findOne({ teamName: trimmedTeam }).collation({ locale: "en", strength: 2 });
    } else {
      submission = getInMemoryStore().submissions.get(trimmedTeam.toLowerCase());
    }

    if (!submission) {
      const response = NextResponse.json({
        success: false,
        isRemoved: true,
        error: "Squad docket not found or reset by host.",
      }, { status: 200 });
      clearSquadSessionCookie(response);
      return response;
    }

    if (submission.teamToken !== teamToken) {
      return NextResponse.json({ success: false, error: "Unauthorized: Invalid team token." }, { status: 401 });
    }

    const config = await currentConfig();
    const totalRounds = Math.max(1, config.totalRounds || 1);
    const currentRound = Math.max(1, config.currentRound || 1);
    const isFinalRoundEnded = config.roundStatus === "ended" && currentRound >= totalRounds;
    const canReveal = isFinalRoundEnded && Boolean(config.answerKeyRevealed);

    const caseData = await loadCase(submission.caseId);
    const answerKey = submission.teamStatus !== "waiting" && canReveal ? (caseData.answerKey || {}) : undefined;
    const roundReviews = canReveal ? await buildRoundReviews(submission, currentRound) : undefined;

    return NextResponse.json({
      success: true,
      submission,
      roundStatus: config.roundStatus || "waiting",
      roundStartedAt: config.roundStartedAt || null,
      timerDurationMinutes: config.timerDurationMinutes || 15,
      eventName: config.eventName || "",
      roundName: config.roundName || `Round ${currentRound}`,
      currentRound,
      totalRounds,
      isFinalRoundEnded,
      caseData: submission.teamStatus === "waiting" ? { title: caseData.title } : publicCase(caseData, config.releases),
      answerKey,
      roundReviews,
      leaderboard: isFinalRoundEnded ? await getLeaderboardList() : [],
      serverTime: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: "Unable to load team status." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const session = getSquadSessionFromReq(request);

    const receivedAt = Date.now();
    const { action, squadBadge, answers } = body;
    let teamName = body.teamName || session?.teamName;
    let teamToken = body.teamToken || request.headers.get("x-team-token") || session?.teamToken;

    if (!teamName || typeof teamName !== "string" || !teamName.trim()) {
      return NextResponse.json({ success: false, error: "Team name is required." }, { status: 400 });
    }

    const trimmedTeam = teamName.trim();
    const { isConnected } = await connectToDatabase();

    // ── JOIN ──────────────────────────────────────────────────────────────
    if (action === "join") {
      if (trimmedTeam.length > 30 || /[\x00-\x1f\x7f]/.test(trimmedTeam) ||
          (squadBadge != null && (typeof squadBadge !== "string" || squadBadge.length > 64)))
        return NextResponse.json({ success: false, error: "Invalid team name or badge." }, { status: 400 });
      const existing = isConnected
        ? await Submission.findOne({ teamName: trimmedTeam }).collation({ locale: "en", strength: 2 })
        : getInMemoryStore().submissions.get(trimmedTeam.toLowerCase());
      if (existing && existing.teamToken !== teamToken)
        return NextResponse.json({ success: false, error: "Team name already taken." }, { status: 409 });

      const badge = existing?.squadBadge || squadBadge || "search";
      const result = existing || await updateLobby({ action: "join", teamName: trimmedTeam, squadBadge: badge });
      if ("error" in result) return NextResponse.json({ success: false, error: result.error }, { status: 409 });
      const sessionData = {
        teamName: existing?.teamName || trimmedTeam, teamToken: result.teamToken!,
        squadBadge: badge, caseId: result.caseId!,
      };
      const response = NextResponse.json({
        success: true, ...sessionData, submission: existing || { ...sessionData, teamStatus: "waiting" },
        roundStatus: existing ? (await currentConfig()).roundStatus : "waiting", isResume: !!existing,
      });
      setSquadSessionCookie(response, sessionData);
      return response;
    }

    // ── SUBMIT ────────────────────────────────────────────────────────────
    if (action === "submit") {
      if (!answers || Array.isArray(answers) || typeof answers !== "object") {
        return NextResponse.json({ success: false, error: "Answers payload is required." }, { status: 400 });
      }
      if (!teamToken) {
        return NextResponse.json({ success: false, error: "Unauthorized: Missing team security token." }, { status: 401 });
      }

      const key = trimmedTeam.toLowerCase();
      const submission = isConnected
        ? await Submission.findOne({ teamName: trimmedTeam }).collation({ locale: "en", strength: 2 })
        : getInMemoryStore().submissions.get(key);
      if (!submission) return NextResponse.json({ success: false, error: "Squad not found." }, { status: 404 });
      if (submission.teamToken !== teamToken) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });

      const closed = () => NextResponse.json({ success: false, error: "Round closed or answers already recorded." }, { status: 409 });
      const config = await currentConfig();
      if (config.roundStatus !== "active" || submission.teamStatus !== "active" || submission.isSubmitted) return closed();
      const story = await loadCase(submission.caseId);
      const grade = gradeSubmission(story, answers, config.roundStartedAt, config.timerDurationMinutes, receivedAt);
      if ("error" in grade) return NextResponse.json({ success: false, error: grade.error }, { status: grade.status });
      const totals = computeCumulativeTotals(submission.roundHistory || [], grade);
      const update = {
        ...grade,
        ...totals,
        answers,
        teamStatus: "submitted",
        isSubmitted: true,
        submittedAt: new Date(receivedAt).toISOString(),
      };
      if (isConnected && "_id" in submission) {
        const saved = await Submission.findOneAndUpdate(
          { _id: submission._id, teamStatus: "active", isSubmitted: false },
          { $set: update }, { new: true });
        if (!saved) return closed();
        return NextResponse.json({ success: true, message: "Answers recorded.", submission: saved });
      }
      if (getInMemoryStore().submissions.get(key) !== submission || submission.teamStatus !== "active" || submission.isSubmitted) return closed();
      Object.assign(submission, update);
      return NextResponse.json({ success: true, message: "Answers recorded.", submission });
    }

    return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: "Could not process submission. Please retry." }, { status: 500 });
  }
}
