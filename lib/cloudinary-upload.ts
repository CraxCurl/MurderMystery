import { createHash } from "node:crypto";

export function clueUploadForm(file: Blob, apiKey: string, secret: string, timestamp: number) {
  // Dynamic folders group assets independently of their delivery public IDs.
  const signed = { asset_folder: "aimurdle", timestamp: String(timestamp) };
  const fields = Object.entries(signed).sort(([a], [b]) => a.localeCompare(b));
  const payload = fields.map(([key, value]) => key + "=" + value).join("&");
  const signature = createHash("sha256").update(payload + secret).digest("hex");

  const form = new FormData();
  for (const [key, value] of fields) form.append(key, value);
  form.append("file", file, "clue");
  form.append("signature", signature);
  form.append("api_key", apiKey);
  return form;
}

function category(status: number) {
  switch (status) {
    case 400: return "Bad request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 429: return "Rate limited";
    default: return status >= 500 ? "Server error" : "Other HTTP error";
  }
}

export async function readUploadResponse(response: Response): Promise<{ url: string } | { error: string }> {
  // Provider error bodies and status text can echo sensitive request details.
  if (!response.ok) {
    return { error: `Provider HTTP ${response.status} — ${category(response.status)}` };
  }
  try {
    const url = (await response.json())?.secure_url;
    if (typeof url === "string" && url.startsWith("https://res.cloudinary.com/") &&
        new URL(url).pathname.length > 1) return { url };
  } catch {
    // JSON and URL parser errors may include their input.
  }
  return { error: "Provider response validation failed." };
}
