import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { discardDrafts, saveImage } from "@/lib/cases";
import { imageIdPattern } from "@/lib/mystery";

const limit = 3 * 1024 * 1024;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function DELETE(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  const ids = await request.json().catch(() => null);
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !imageIdPattern.test(id)))
    return fail("Invalid draft image list.", 400);
  try {
    await discardDrafts(ids);
    return NextResponse.json({ success: true });
  } catch {
    return fail("Draft cleanup unavailable.", 503);
  }
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

export async function POST(request: NextRequest) {
  if (!verifyAdminAuth(request)) return fail("Unauthorized", 401);
  const size = Number(request.headers.get("content-length"));
  if (!size || size > limit) return fail("Choose a file up to 3 MB.", 413);
  const bytes = Buffer.from(await request.arrayBuffer());
  const mime = imageType(bytes);
  if (!mime || mime !== request.headers.get("content-type") || bytes.length > limit)
    return fail("Choose a PNG, JPEG or WebP image.", 415);

  const id = randomBytes(16).toString("hex");
  try {
    const storage = await saveImage(id, { mime, bytes });
    return NextResponse.json({ imageId: id, storage });
  } catch {
    return fail("Image storage unavailable.", 502);
  }
}
