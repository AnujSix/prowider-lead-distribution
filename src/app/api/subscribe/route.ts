import { NextRequest, NextResponse } from "next/server";
import { PaymentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { subscribeSchema } from "@/lib/validation";
import { generateOrderId } from "@/lib/webhook-security";
import { broadcastDashboardUpdate } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/**
 * Creates a PENDING subscription payment record.
 * IMPORTANT: Never activates the subscription or resets quota here — only a
 * verified HMAC-SHA256 webhook to POST /api/webhook/payment-success can do that.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = subscribeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Validation failed.",
          issues: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const provider = await prisma.provider.findUnique({
      where: { id: parsed.data.providerId },
      select: {
        id: true,
        name: true,
        subscriptionStatus: true,
        monthlyQuota: true,
        quotaUsed: true,
      },
    });

    if (!provider) {
      return NextResponse.json(
        { error: `Provider ${parsed.data.providerId} not found.` },
        { status: 404 }
      );
    }

    const orderId = generateOrderId();

    const payment = await prisma.payment.create({
      data: {
        orderId,
        providerId: provider.id,
        planName: parsed.data.planName,
        amountCents: parsed.data.amountCents,
        currency: parsed.data.currency,
        status: PaymentStatus.PENDING,
      },
    });

    broadcastDashboardUpdate({
      reason: "payment_created_pending",
      providerIds: [provider.id],
    });

    return NextResponse.json(
      {
        message:
          "Pending payment record created. Subscription will ONLY activate after a verified payment confirmation webhook.",
        payment: {
          id: payment.id,
          orderId: payment.orderId,
          providerId: payment.providerId,
          providerName: provider.name,
          planName: payment.planName,
          amountCents: payment.amountCents,
          currency: payment.currency,
          status: payment.status,
          createdAt: payment.createdAt.toISOString(),
        },
        providerCurrentState: {
          subscriptionStatus: provider.subscriptionStatus,
          quotaRemaining: Math.max(0, provider.monthlyQuota - provider.quotaUsed),
          note: "Unchanged until verified webhook confirmation.",
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/subscribe error:", err);
    return NextResponse.json(
      { error: "Failed to create pending subscription payment." },
      { status: 500 }
    );
  }
}
