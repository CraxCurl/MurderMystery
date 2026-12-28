import { NextResponse } from "next/server";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import { currentConfig, hasCases, loadCase, publicCase } from "@/lib/cases";
import Submission from "@/models/Submission";

export const dynamic = "force-dynamic";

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
          .select("teamName squadBadge isSubmitted teamStatus joinedAt")
          .sort({ joinedAt: 1 })
          .lean()
      : Array.from(getInMemoryStore().submissions.values());

    const totalTeams = rawTeams.length;
    const waitingCount = rawTeams.filter(t => t.teamStatus === "waiting" && !t.isSubmitted).length;
    const submittedCount = rawTeams.filter(t => t.isSubmitted || t.teamStatus === "submitted" || t.teamStatus === "ended").length;
    const investigatingCount = rawTeams.filter(t => t.teamStatus === "active" && !t.isSubmitted).length;

    // This public display shows participation only, including after the event.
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
        leaderboard: [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ success: false, error: "Failed to load projector feed." }, { status: 500 });
  }
}
