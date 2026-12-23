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
      const session = getSquadSessionFromReq(request);
      if (!session || typeof session.teamToken !== "string" || typeof session.teamName !== "string") return missing();
      const team = (await connectToDatabase()).isConnected
        ? await Submission.findOne({ teamToken: session.teamToken })
        : getInMemoryStore().submissions.get(session.teamName.toLowerCase());
      if (!team || team.teamToken !== session.teamToken || team.teamStatus === "waiting") return missing();
      const story = await loadCase(team.caseId);
      const config = await currentConfig();
      if (!story.evidence.some(e => e.imageId === params.id && visible(story.id, e, config.releases))) return missing();
    }
    const image = await readImage(params.id);
    if (!image) return missing();
    const headers = { "Content-Type": image.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (image.url) {
      const response = await fetch(image.url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      return response.ok ? new Response(response.body, { headers }) : missing();
    }
    return image.bytes ? new Response(new Uint8Array(image.bytes), { headers }) : missing();
  } catch {
    return missing();
  }
}
