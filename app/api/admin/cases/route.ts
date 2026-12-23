import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import GameConfig from "@/models/GameConfig";
import Submission from "@/models/Submission";
import { caseList, currentConfig, loadCase, saveCase, readImage } from "@/lib/cases";
import { validateCase } from "@/lib/mystery";

export const dynamic = "force-dynamic";
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

export async function GET(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  try {
    const config = await currentConfig();
    return NextResponse.json({
      success: true, cases: await caseList(), releases: config.releases || {},
      activeCaseId: config.caseId,
      storage: process.env.CLOUDINARY_CLOUD_NAME ? "Cloudinary" :
        (await connectToDatabase()).isConnected ? "MongoDB" : "Demo memory",
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return fail("Could not load the case library.", 500);
  }
}

export async function POST(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  try {
    if (Number(request.headers.get("content-length")) > 1024 * 1024) return fail("Case JSON exceeds 1 MB.", 413);
    const { action, caseId, caseJson, clueId, release, setActiveImmediately } = await request.json();
    const config = await currentConfig();
    const { isConnected } = await connectToDatabase();
    const filter = { configKey: "global" };

    if (action === "release") {
      const story = await loadCase(caseId);
      const clues = story.evidence.filter(e => !clueId || e.id === clueId);
      if (!clues.length || typeof release !== "boolean") return fail("Choose a valid clue.");
      const key = "c_" + story.id;
      const changes = Object.fromEntries(clues.map(e => ["e_" + e.id, release]));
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
      await saveCase(caseJson);
      const key = "c_" + caseJson.id;
      if (isConnected) await GameConfig.updateOne(filter, { $unset: { ["releases." + key]: 1 } });
      else if (config.releases) delete config.releases[key];
      if (!setActiveImmediately) return NextResponse.json({ success: true, caseId: caseJson.id });
    } else if (action !== "set_active") return fail("Unknown action.");

    const id = (await loadCase(saving ? caseJson.id : caseId)).id;
    if (isConnected) {
      await GameConfig.updateOne(filter, { $set: { caseId: id } });
      await Submission.updateMany({ teamStatus: "waiting" }, { $set: { caseId: id } });
    } else {
      config.caseId = id;
      getInMemoryStore().submissions.forEach(s => {
        if (s.teamStatus === "waiting") s.caseId = id;
      });
    }
    return NextResponse.json({ success: true, caseId: id });
  } catch {
    return fail("Could not update the case. Reload the library and try again.", 500);
  }
}
