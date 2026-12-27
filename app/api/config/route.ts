import { NextResponse } from "next/server";
import { currentConfig, hasCases } from "@/lib/cases";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cfg = await currentConfig();
    const {
      configKey,
      timerDurationMinutes,
      roundStatus,
      roundStartedAt,
      answerKeyRevealed,
      roundName,
      eventName = "",
      totalRounds = 1,
      currentRound = 1,
    } = cfg;
    const isFinalRoundEnded = roundStatus === "ended" && currentRound >= totalRounds;
    return NextResponse.json({
      success: true,
      config: {
        configKey,
        timerDurationMinutes,
        roundStatus,
        roundStartedAt,
        answerKeyRevealed,
        roundName,
        eventName,
        totalRounds,
        currentRound,
        isFinalRoundEnded,
        registrationOpen: roundStatus === "waiting" && currentRound === 1 && await hasCases(),
        serverTime: new Date().toISOString(),
      },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Failed to fetch game config." }, { status: 500 });
  }
}
