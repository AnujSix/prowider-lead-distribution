import { NextRequest, NextResponse } from "next/server";
import { PaymentStatus, WebhookOutcome } from "@prisma/client";
import { isRequestAdminAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { simulateWebhookSchema } from "@/lib/validation";
import {
  computeWebhookSignature,
  generateEventId,
  generateOrderId,
  getWebhookSecret,
} from "@/lib/webhook-security";
import { processPaymentWebhook } from "@/lib/webhook-service";

export const dynamic = "force-dynamic";

/**
 * Server-side webhook simulator for /test-tools.
 * WEBHOOK_SECRET stays strictly on the server and is NEVER exposed to browsers.
 * All scenarios execute through the exact same `processPaymentWebhook` pipeline
 * used by POST /api/webhook/payment-success.
 */
export async function POST(request: NextRequest) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = simulateWebhookSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid scenario." },
        { status: 400 }
      );
    }

    const { scenario, providerId, orderId, eventId } = parsed.data;
    const secret = getWebhookSecret();
    const timestamp = String(Math.floor(Date.now() / 1000));

    // Scenario: replay the last successfully processed (or failed) webhook eventId
    if (scenario === "duplicate_last_event") {
      const targetEvent = eventId
        ? await prisma.paymentEvent.findUnique({ where: { eventId } })
        : await prisma.paymentEvent.findFirst({
            where: {
              eventId: { not: null },
              outcome: {
                in: [
                  WebhookOutcome.PROCESSED_SUCCESS,
                  WebhookOutcome.PROCESSED_FAILED,
                ],
              },
            },
            orderBy: { receivedAt: "desc" },
          });

      if (!targetEvent || !targetEvent.eventId) {
        return NextResponse.json(
          {
            error:
              "No previously processed webhook event found. Run a successful or failed payment simulation first.",
          },
          { status: 400 }
        );
      }

      const rawBody = JSON.stringify(targetEvent.payload);
      const signature = computeWebhookSignature(rawBody, secret, timestamp);
      const result = await processPaymentWebhook({
        rawBody,
        signatureHeader: signature,
        timestampHeader: timestamp,
      });

      return NextResponse.json({
        scenario,
        replayedEventId: targetEvent.eventId,
        ...result,
      });
    }

    // Resolve or create a pending order for the chosen provider
    let resolvedOrderId = orderId;
    let resolvedProviderId = providerId;

    if (!resolvedOrderId) {
      if (!resolvedProviderId) {
        const firstProvider = await prisma.provider.findFirst({
          orderBy: { id: "asc" },
          select: { id: true },
        });
        if (!firstProvider) {
          return NextResponse.json(
            { error: "No providers found in database." },
            { status: 400 }
          );
        }
        resolvedProviderId = firstProvider.id;
      }

      const pendingOrder = await prisma.payment.findFirst({
        where: {
          providerId: resolvedProviderId,
          status: PaymentStatus.PENDING,
        },
        orderBy: { createdAt: "desc" },
      });

      if (pendingOrder) {
        resolvedOrderId = pendingOrder.orderId;
      } else {
        const created = await prisma.payment.create({
          data: {
            orderId: generateOrderId(),
            providerId: resolvedProviderId,
            planName: "Monthly Lead Quota (10 Leads)",
            amountCents: 99900,
            currency: "INR",
            status: PaymentStatus.PENDING,
          },
        });
        resolvedOrderId = created.orderId;
      }
    }

    const simulatedEventId = eventId ?? generateEventId();

    if (scenario === "invalid_signature") {
      const payload = {
        eventId: simulatedEventId,
        eventType: "payment.succeeded",
        orderId: resolvedOrderId,
        providerId: resolvedProviderId,
        amountCents: 99900,
        currency: "INR",
        timestamp: new Date().toISOString(),
      };
      const rawBody = JSON.stringify(payload);
      const forgedSignature = "0".repeat(60) + "dead";

      const result = await processPaymentWebhook({
        rawBody,
        signatureHeader: forgedSignature,
        timestampHeader: timestamp,
      });

      return NextResponse.json({
        scenario,
        sentSignature: forgedSignature,
        ...result,
      });
    }

    const isFailure = scenario === "payment_failed";
    const payload = {
      eventId: simulatedEventId,
      eventType: isFailure ? "payment.failed" : "payment.succeeded",
      orderId: resolvedOrderId,
      providerId: resolvedProviderId,
      amountCents: 99900,
      currency: "INR",
      ...(isFailure
        ? { failureReason: "Simulated card declined by issuing bank." }
        : {}),
      timestamp: new Date().toISOString(),
    };

    const rawBody = JSON.stringify(payload);
    const validSignature = computeWebhookSignature(rawBody, secret, timestamp);

    const result = await processPaymentWebhook({
      rawBody,
      signatureHeader: validSignature,
      timestampHeader: timestamp,
    });

    return NextResponse.json({
      scenario,
      ...result,
    });
  } catch (err) {
    console.error("POST /api/test/simulate-webhook error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to simulate webhook event.",
      },
      { status: 500 }
    );
  }
}
