import { NextRequest, NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { loadCase } from "@/lib/cases";

export const dynamic = "force-dynamic";

// Players receive only the released parts of their assignment via /api/submissions.
export async function GET(request: NextRequest, { params }: { params: { caseId: string } }) {
  if (!verifyAdminAuth(request)) return NextResponse.json({ success: false }, { status: 401 });
  try {
    const story = await loadCase(params.caseId);
    return NextResponse.json({ success: true, case: story }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ success: false }, { status: 404 });
  }
}
