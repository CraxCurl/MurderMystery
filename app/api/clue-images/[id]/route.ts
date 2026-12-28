import { NextRequest } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { currentConfig, loadCase, readImage } from "@/lib/cases";
import { imageIdPattern, visible } from "@/lib/mystery";
import { getSquadSessionFromReq } from "@/lib/session";
import { connectToDatabase, getInMemoryStore } from "@/lib/mongodb";
import Submission from "@/models/Submission";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!imageIdPattern.test(params.id)) return missing();
  try {
    if (!verifyAdminAuth(request)) {
      const config = await currentConfig();
      let allowed = false;

      // 1. Allow images from currently released clues of the active common case (for live projector display)
      if (config.roundStatus === "active" && config.caseId) {
        try {
          const activeStory = await loadCase(config.caseId);
          if (activeStory.evidence.some(e => e.imageId === params.id && visible(activeStory.id, e, config.releases))) {
            allowed = true;
          }
        } catch {
          // Ignore missing active case
        }
      }

      // 2. Otherwise require a valid non-waiting squad session whose case reveals this image
      if (!allowed) {
        const session = getSquadSessionFromReq(request);
        if (!session || typeof session.teamToken !== "string" || typeof session.teamName !== "string") return missing();
        const team = (await connectToDatabase()).isConnected
          ? await Submission.findOne({ teamToken: session.teamToken })
          : getInMemoryStore().submissions.get(session.teamName.toLowerCase());
        if (!team || team.teamToken !== session.teamToken || team.teamStatus === "waiting") return missing();
        const story = await loadCase(team.caseId);
        if (!story.evidence.some(e => e.imageId === params.id && visible(story.id, e, config.releases))) return missing();
      }
    }
    const image = await readImage(params.id);
    if (!image?.bytes?.length) return missing();
    const headers = { "Content-Type": image.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    return new Response(new Uint8Array(image.bytes), { headers });
  } catch {
    return missing();
  }
}
