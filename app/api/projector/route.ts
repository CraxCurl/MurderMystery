import { NextResponse } from "next/server";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import { currentConfig, hasCases, loadCase, publicCase } from "@/lib/cases";
import Submission from "@/models/Submission";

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

export async function GET() {
  try {
    const cfg = await currentConfig();
    const totalRounds = Math.max(1, cfg.totalRounds || 1);
    const currentRound = Math.max(1, cfg.currentRound || 1);
    const roundStatus = cfg.roundStatus || "waiting";
    const isFinalRoundEnded = roundStatus === "ended" && currentRound >= totalRounds;

    const { isConnected } = await connectToDatabase();
    const rawTeams: any[] = isConnected
      ? await Submission.find({})
          .select("teamName squadBadge isSubmitted teamStatus score breakdown timeTakenSeconds cumulativeScore totalCorrectCount totalQuestionsCount totalTimeTakenSeconds roundHistory joinedAt")
          .sort({ joinedAt: 1 })
          .lean()
      : Array.from(getInMemoryStore().submissions.values());

    const totalTeams = rawTeams.length;
    const waitingCount = rawTeams.filter(t => t.teamStatus === "waiting" && !t.isSubmitted).length;
    const submittedCount = rawTeams.filter(t => t.isSubmitted || t.teamStatus === "submitted" || t.teamStatus === "ended").length;
    const investigatingCount = rawTeams.filter(t => t.teamStatus === "active" && !t.isSubmitted).length;

    // Never leak scores, rankings, hidden clues, or answers before the final round finishes.
    const teams = rawTeams.map(t => ({
      teamName: t.teamName,
      squadBadge: t.squadBadge || "search",
      status: t.isSubmitted || t.teamStatus === "submitted" ? "submitted" : t.teamStatus === "ended" ? "ended" : t.teamStatus || "waiting",
    }));

    // During an active round, share ONLY revealed clues from the common active case.
    let activeCaseTitle = "";
    let revealedClues: Array<{
      id: string;
      title: string;
      tag: string;
      timestamp: string;
      type: string;
      content: string;
      alt?: string;
      imageOnly?: boolean;
      releasedAt?: number;
      imageUrl?: string;
    }> = [];
    if (roundStatus === "active" && cfg.caseId) {
      try {
        const story = await loadCase(cfg.caseId);
        const pub = publicCase(story, cfg.releases);
        activeCaseTitle = pub.title;
        revealedClues = pub.evidence;
      } catch {
        // Ignore if active case cannot be loaded
      }
    }

    const leaderboard = isFinalRoundEnded
      ? sortLeaderboard(rawTeams).map(row => {
          const history = Array.isArray(row.roundHistory) ? row.roundHistory : [];
          return {
            teamName: row.teamName,
            squadBadge: row.squadBadge || "search",
            cumulativeScore: typeof row.cumulativeScore === "number" ? row.cumulativeScore : (row.score || 0),
            totalCorrectCount: typeof row.totalCorrectCount === "number" ? row.totalCorrectCount : (row.breakdown?.correctCount || 0),
            totalQuestionsCount: typeof row.totalQuestionsCount === "number" ? row.totalQuestionsCount : (row.breakdown?.totalQuestions || 0),
            totalTimeTakenSeconds: typeof row.totalTimeTakenSeconds === "number" ? row.totalTimeTakenSeconds : (row.timeTakenSeconds || 0),
            roundsPlayed: history.length + (row.isSubmitted || row.teamStatus === "ended" ? 1 : 0),
          };
        })
      : [];

    return NextResponse.json(
      {
        success: true,
        config: {
          eventName: cfg.eventName || "",
          roundName: cfg.roundName || `Round ${currentRound}`,
          totalRounds,
          currentRound,
          roundStatus,
          roundStartedAt: cfg.roundStartedAt || null,
          timerDurationMinutes: cfg.timerDurationMinutes || 15,
          answerKeyRevealed: Boolean(cfg.answerKeyRevealed),
          registrationOpen: roundStatus === "waiting" && currentRound === 1 && await hasCases(),
          isFinalRoundEnded,
          activeCaseTitle,
          serverTime: new Date().toISOString(),
        },
        stats: {
          totalTeams,
          waitingCount,
          investigatingCount,
          submittedCount,
        },
        teams,
        revealedClues,
        leaderboard,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ success: false, error: "Failed to load projector feed." }, { status: 500 });
  }
}
