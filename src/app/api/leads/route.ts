import { NextRequest, NextResponse } from "next/server";
import { createLeadSchema } from "@/lib/validation";
import { submitAndDistributeLead } from "@/lib/lead-distribution";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = createLeadSchema.safeParse(body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] ? String(issue.path[0]) : "form";
        if (!fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
      }
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Validation failed.",
          fieldErrors,
        },
        { status: 400 }
      );
    }

    const result = await submitAndDistributeLead(parsed.data);

    if (result.code === "DUPLICATE_LEAD") {
      return NextResponse.json(result, { status: 409 });
    }
    if (result.code === "SERVICE_NOT_FOUND") {
      return NextResponse.json(result, { status: 404 });
    }

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    console.error("POST /api/leads error:", err);
    return NextResponse.json(
      { error: "An unexpected server error occurred while submitting your enquiry." },
      { status: 500 }
    );
  }
}
