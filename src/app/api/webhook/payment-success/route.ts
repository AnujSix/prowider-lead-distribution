import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/webhook-service";

export const dynamic = "force-dynamic";

/**
 * Payment gateway webhook callback endpoint.
 * Reads the RAW request text before JSON parsing so HMAC-SHA256 verification
 * matches the exact bytes signed by the gateway.
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signatureHeader =
      request.headers.get("x-webhook-signature") ??
      request.headers.get("x-signature");
    const timestampHeader = request.headers.get("x-webhook-timestamp");

    const result = await processPaymentWebhook({
      rawBody,
      signatureHeader,
      timestampHeader,
    });

    return NextResponse.json(
      {
        success: result.success,
        outcome: result.outcome,
        duplicate: result.duplicate ?? false,
        message: result.message,
        eventId: result.eventId,
        orderId: result.orderId,
        providerId: result.providerId,
        providerName: result.providerName,
        quotaRemaining: result.quotaRemaining,
      },
      { status: result.httpStatus }
    );
  } catch (err) {
    console.error("POST /api/webhook/payment-success error:", err);
    return NextResponse.json(
      { error: "Unexpected error processing payment webhook." },
      { status: 500 }
    );
  }
}
