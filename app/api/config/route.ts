import { NextResponse } from "next/server";
import { currentConfig, hasCase } from "@/lib/cases";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cfg = await currentConfig();
    const { configKey, caseId, timerDurationMinutes, roundStatus, roundStartedAt, answerKeyRevealed, roundName } = cfg;
    return NextResponse.json({
      success: true,
      config: {
        configKey, caseId, timerDurationMinutes, roundStatus, roundStartedAt, answerKeyRevealed, roundName,
        registrationOpen: roundStatus === "waiting" && await hasCase(caseId),
        serverTime: new Date().toISOString(),
      },
    });
  } catch {
    return NextResponse.json({ success: false, error: "Failed to fetch game config." }, { status: 500 });
  }
}

