import { NextRequest, NextResponse } from "next/server";
import { isRequestAdminAuthorized } from "@/lib/auth";
import { retryLeadAllocation } from "@/lib/lead-distribution";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const leadId = Number(id);
  if (!Number.isInteger(leadId) || leadId <= 0) {
    return NextResponse.json({ error: "Invalid lead ID." }, { status: 400 });
  }

  try {
    const result = await retryLeadAllocation(leadId);
    if (result.code === "LEAD_NOT_FOUND") {
      return NextResponse.json(result, { status: 404 });
    }
    if (result.code === "ALREADY_ALLOCATED") {
      return NextResponse.json(result, { status: 409 });
    }
    if (!result.ok) {
      return NextResponse.json(result, { status: 422 });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/leads/[id]/retry-allocation error:", err);
    return NextResponse.json(
      { error: "Failed to retry lead allocation." },
      { status: 500 }
    );
  }
}
