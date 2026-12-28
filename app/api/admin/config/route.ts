import { updateLobby } from "@/lib/lobby";
import { NextRequest, NextResponse } from "next/server";
import { currentConfig } from "@/lib/cases";
import GameConfig from "@/models/GameConfig";
import { verifyAdminAuth } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (!verifyAdminAuth(request)) {
      return NextResponse.json({ success: false, error: "Unauthorized. Invalid Admin Access Key." }, { status: 401 });
    }

    const { action, durationMinutes, roundName, eventName, totalRounds, adjustSeconds, caseId } = await request.json();
    if (["start_round", "end_round", "next_round", "reset_round", "select_case"].includes(action)) {
      const lobbyAction = action === "start_round" ? "start" : action;
      const payload =
        lobbyAction === "select_case"
          ? { action: "select_case" as const, caseId }
          : lobbyAction === "next_round" || lobbyAction === "start"
          ? { action: lobbyAction as "next_round" | "start", caseId }
          : { action: lobbyAction as "end_round" | "reset_round" };
      const result = await updateLobby(payload);
      if ("error" in result) return NextResponse.json({ success: false, error: result.error }, { status: 409 });
      return NextResponse.json(result);
    }

    const config = await currentConfig();
    const invalid = (error: string) => NextResponse.json({ success: false, error }, { status: 400 });
    let patch:
      | { timerDurationMinutes: number }
      | { roundName: string }
      | { eventName: string }
      | { totalRounds: number };

    if (action === "update_round_name" && typeof roundName === "string" && roundName.trim()) {
      patch = { roundName: roundName.trim().slice(0, 80) };
    } else if (action === "update_event_name" && typeof eventName === "string") {
      patch = { eventName: eventName.trim().slice(0, 80) };
    } else if (action === "set_total_rounds") {
      if (config.roundStatus !== "waiting") {
        return NextResponse.json({ success: false, error: "Total rounds can only be changed before the event starts." }, { status: 409 });
      }
      const count = Number(totalRounds);
      if (!Number.isInteger(count) || count < 1 || count > 20) {
        return invalid("Choose between 1 and 20 rounds.");
      }
      patch = { totalRounds: count };
    } else if (action === "adjust_time" || action === "set_duration") {
      if (action === "adjust_time" && ![300, -300].includes(adjustSeconds)) return invalid("Invalid time adjustment.");
      const minutes = action === "adjust_time" ? config.timerDurationMinutes + adjustSeconds / 60 : durationMinutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) return invalid("Choose 1 to 120 whole minutes.");
      if (config.roundStatus === "active" && config.roundStartedAt && new Date(config.roundStartedAt).getTime() + minutes * 60000 <= Date.now())
        return invalid("That duration has already elapsed. Use End Round to close the round.");
      patch = { timerDurationMinutes: minutes };
    } else return invalid("Invalid round settings.");

    if ("_id" in config) {
      const result = await GameConfig.updateOne({ _id: config._id, roundStatus: config.roundStatus,
        roundStartedAt: config.roundStartedAt, timerDurationMinutes: config.timerDurationMinutes }, { $set: patch });
      if (!result.matchedCount) return NextResponse.json({ success: false, error: "Round settings changed. Please retry." }, { status: 409 });
    } else Object.assign(config, patch);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: "Failed to update round settings." }, { status: 500 });
  }
}
