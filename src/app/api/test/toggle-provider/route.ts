import { NextRequest, NextResponse } from "next/server";
import { isRequestAdminAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { broadcastDashboardUpdate } from "@/lib/realtime";
import { toggleProviderSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = toggleProviderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid providerId and isActive boolean are required." },
        { status: 400 }
      );
    }

    const updated = await prisma.provider.update({
      where: { id: parsed.data.providerId },
      data: { isActive: parsed.data.isActive },
      select: { id: true, name: true, isActive: true },
    });

    broadcastDashboardUpdate({
      reason: "provider_status_toggled",
      providerIds: [updated.id],
    });

    return NextResponse.json({
      message: `${updated.name} is now ${updated.isActive ? "ACTIVE" : "INACTIVE"}.`,
      provider: updated,
    });
  } catch (err) {
    console.error("POST /api/test/toggle-provider error:", err);
    return NextResponse.json(
      { error: "Failed to update provider status." },
      { status: 500 }
    );
  }
}
