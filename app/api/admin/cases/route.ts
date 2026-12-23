import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import GameConfig from "@/models/GameConfig";
import { updateLobby } from "@/lib/lobby";
import { caseList, currentConfig, loadCase, readImage } from "@/lib/cases";
import { releaseChanges, validateCase } from "@/lib/mystery";

export const dynamic = "force-dynamic";
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function GET(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  try {
    const config = await currentConfig();
    const appStorage = (await connectToDatabase()).isConnected ? "MongoDB" : "Demo memory";
    return NextResponse.json({
      success: true, cases: await caseList(), releases: config.releases || {},
      appStorage,
      storage: process.env.CLOUDINARY_CLOUD_NAME?.trim() ? "Cloudinary" : appStorage,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return fail("Could not load the case library.", 500);
  }
}

export async function POST(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  try {
    if (Number(request.headers.get("content-length")) > 1024 * 1024) return fail("Case JSON exceeds 1 MB.", 413);
    const { action, caseId, caseJson, clueId, release } = await request.json();
    const config = await currentConfig();
    const { isConnected } = await connectToDatabase();
    const filter = { configKey: "global" };

    if (action === "release") {
      const story = await loadCase(caseId);
      const clues = story.evidence.filter(e => !clueId || e.id === clueId);
      if (!clues.length || typeof release !== "boolean") return fail("Choose a valid clue.");
      const key = "c_" + story.id;
      const changes = releaseChanges(story, clues, config.releases, release, config.roundStatus === "active");
      if (!Object.keys(changes).length) return NextResponse.json({ success: true });
      if (isConnected) {
        const fields = Object.fromEntries(Object.entries(changes).map(([id, value]) => ["releases." + key + "." + id, value]));
        await GameConfig.updateOne(filter, { $set: fields });
      } else {
        config.releases ??= {};
        config.releases[key] = { ...config.releases[key], ...changes };
      }
      return NextResponse.json({ success: true });
    }

    if (config.roundStatus !== "waiting") return fail("Reset the lobby before changing the story or assignments.", 409);
    const saving = action === "upload" || action === "save";
    if (saving) {
      const error = validateCase(caseJson);
      if (error) return fail(error);
      for (const clue of caseJson.evidence) {
        if (clue.imageId && !await readImage(clue.imageId)) return fail("Upload the missing clue image again.");
      }
      const result = await updateLobby({ action: "save", story: caseJson });
      if ("error" in result) return fail(result.error, 409);
      return NextResponse.json(result);
    }
    return fail("Unknown action.");
  } catch {
    return fail("Could not update the case. Reload the library and try again.", 500);
  }
}
