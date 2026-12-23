import { randomBytes } from "crypto";
import { clueUploadForm, readUploadResponse } from "@/lib/cloudinary-upload";
import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { saveImage } from "@/lib/cases";

const limit = 3 * 1024 * 1024;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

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
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  const useAppStorage = request.headers.get("x-image-storage") === "app";
  let warning: string | undefined;
  let url: string | undefined;
  if (!useAppStorage && cloud && key && secret) {
    try {
      // Keep the browser request binary. Only encode the validated image for Cloudinary.
      const file = "data:" + mime + ";base64," + bytes.toString("base64");
      const form = clueUploadForm(file, key, secret, Math.floor(Date.now() / 1000));
      const response = await fetch("https://api.cloudinary.com/v1_1/" + encodeURIComponent(cloud) + "/image/upload",
        { method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(15000) });
      const result = await readUploadResponse(response);
      if ("error" in result) warning = result.error;
      else url = result.url;
    } catch {
      warning = "Provider unavailable.";
    }
  } else if (!useAppStorage && (cloud || key || secret)) {
    warning = "Cloudinary configuration incomplete.";
  }

  // Persist a single record. A database failure must never be reported as success.
  try {
    const storage = await saveImage(id, url ? { mime, url } : { mime, bytes });
    return NextResponse.json({ imageId: id, storage, warning });
  } catch {
    return fail("Image storage unavailable.", 502);
  }
}
