import {
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
  WebhookOutcome,
} from "@prisma/client";
import { prisma } from "./prisma";
import { broadcastDashboardUpdate } from "./realtime";
import { getCurrentQuotaPeriod, isPrismaError } from "./utils";
import { webhookPayloadSchema } from "./validation";
import { verifyWebhookSignature } from "./webhook-security";

export interface WebhookProcessResult {
  httpStatus: number;
  success: boolean;
  outcome: WebhookOutcome;
  message: string;
  eventId?: string;
  orderId?: string;
  providerId?: number;
  providerName?: string;
  quotaRemaining?: number;
  duplicate?: boolean;
}

function safeParseJson(rawBody: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(rawBody) };
  } catch {
    return { ok: false };
  }
}

/**
 * Processes an incoming payment webhook with full gateway-grade security:
 *   1. Timing-safe HMAC-SHA256 verification against the RAW request body.
 *   2. Invalid signatures are logged (without reserving `event_id`!) and rejected with 401.
 *   3. Atomic DB transaction prevents duplicate processing via UNIQUE `event_id` AND
 *      locks the `payments` + `providers` rows (`FOR UPDATE`) so repeated callbacks
 *      can NEVER reset a provider's monthly quota multiple times.
 *   4. Failed payments update status to FAILED without activating subscription or resetting quota.
 */
export async function processPaymentWebhook(params: {
  rawBody: string;
  signatureHeader: string | null;
  timestampHeader?: string | null;
}): Promise<WebhookProcessResult> {
  const { rawBody, signatureHeader, timestampHeader } = params;
  const parsedRaw = safeParseJson(rawBody);
  const rawPayloadForAudit: Prisma.InputJsonValue = parsedRaw.ok
    ? (parsedRaw.value as Prisma.InputJsonValue)
    : { rawBody: rawBody.slice(0, 1000) };

  // 1. Verify HMAC-SHA256 signature BEFORE trusting any payload field
  let sigCheck: { valid: boolean; reason?: string };
  try {
    sigCheck = verifyWebhookSignature({
      rawBody,
      signatureHeader,
      timestampHeader,
    });
  } catch (err) {
    return {
      httpStatus: 500,
      success: false,
      outcome: WebhookOutcome.REJECTED_INVALID_SIGNATURE,
      message:
        err instanceof Error
          ? err.message
          : "Webhook secret is not configured on the server.",
    };
  }

  if (!sigCheck.valid) {
    // Store audit log with eventId = NULL so an attacker cannot poison the real eventId slot!
    const rawObj =
      parsedRaw.ok && typeof parsedRaw.value === "object" && parsedRaw.value !== null
        ? (parsedRaw.value as Record<string, unknown>)
        : {};
    await prisma.paymentEvent.create({
      data: {
        eventId: null,
        duplicateOfEventId:
          typeof rawObj.eventId === "string" ? rawObj.eventId : null,
        orderId: typeof rawObj.orderId === "string" ? rawObj.orderId : null,
        eventType:
          typeof rawObj.eventType === "string"
            ? rawObj.eventType
            : "unknown",
        outcome: WebhookOutcome.REJECTED_INVALID_SIGNATURE,
        signatureValid: false,
        payload: rawPayloadForAudit,
        errorMessage: sigCheck.reason ?? "Invalid signature.",
      },
    });

    broadcastDashboardUpdate({ reason: "webhook_rejected_signature" });

    return {
      httpStatus: 401,
      success: false,
      outcome: WebhookOutcome.REJECTED_INVALID_SIGNATURE,
      message: sigCheck.reason ?? "Invalid webhook signature.",
    };
  }

  // 2. Validate JSON schema
  if (!parsedRaw.ok) {
    await prisma.paymentEvent.create({
      data: {
        eventId: null,
        eventType: "malformed",
        outcome: WebhookOutcome.REJECTED_INVALID_PAYLOAD,
        signatureValid: true,
        payload: rawPayloadForAudit,
        errorMessage: "Request body is not valid JSON.",
      },
    });
    return {
      httpStatus: 400,
      success: false,
      outcome: WebhookOutcome.REJECTED_INVALID_PAYLOAD,
      message: "Request body must be valid JSON.",
    };
  }

  const validated = webhookPayloadSchema.safeParse(parsedRaw.value);
  if (!validated.success) {
    const errMsg = validated.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    await prisma.paymentEvent.create({
      data: {
        eventId: null,
        eventType: "invalid",
        outcome: WebhookOutcome.REJECTED_INVALID_PAYLOAD,
        signatureValid: true,
        payload: rawPayloadForAudit,
        errorMessage: errMsg,
      },
    });
    return {
      httpStatus: 400,
      success: false,
      outcome: WebhookOutcome.REJECTED_INVALID_PAYLOAD,
      message: `Invalid webhook payload: ${errMsg}`,
    };
  }

  const payload = validated.data;
  const currentPeriod = getCurrentQuotaPeriod();

  // 3. Process inside an atomic DB transaction with unique eventId & row locks
  try {
    const result = await prisma.$transaction(async (tx) => {
      // Lock payment row first
      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: number;
          order_id: string;
          provider_id: number;
          status: PaymentStatus;
          amount_cents: number;
        }>
      >`
        SELECT id, order_id, provider_id, status, amount_cents
        FROM payments
        WHERE order_id = ${payload.orderId}
        FOR UPDATE
      `;

      const payment = lockedPayments[0];
      if (!payment) {
        await tx.paymentEvent.create({
          data: {
            eventId: payload.eventId,
            orderId: payload.orderId,
            eventType: payload.eventType,
            outcome: WebhookOutcome.REJECTED_ORDER_NOT_FOUND,
            signatureValid: true,
            payload: rawPayloadForAudit,
            errorMessage: `Payment order ${payload.orderId} not found.`,
          },
        });
        return {
          httpStatus: 404,
          success: false,
          outcome: WebhookOutcome.REJECTED_ORDER_NOT_FOUND,
          message: `Payment order ${payload.orderId} not found.`,
          eventId: payload.eventId,
          orderId: payload.orderId,
        } satisfies WebhookProcessResult;
      }

      // Lock provider row before reading/mutating quota or subscription
      const lockedProviders = await tx.$queryRaw<
        Array<{
          id: number;
          name: string;
          monthly_quota: number;
          quota_used: number;
        }>
      >`
        SELECT id, name, monthly_quota, quota_used
        FROM providers
        WHERE id = ${payment.provider_id}
        FOR UPDATE
      `;
      const provider = lockedProviders[0];

      // Insert the unique eventId FIRST inside the tx: concurrent duplicate throws P2002!
      const isFailureEvent = payload.eventType === "payment.failed";

      // Secondary guard: if this order was already PAID, do not reset quota again even with a new eventId!
      if (!isFailureEvent && payment.status === PaymentStatus.PAID) {
        await tx.paymentEvent.create({
          data: {
            eventId: null,
            duplicateOfEventId: payload.eventId,
            paymentId: payment.id,
            orderId: payment.order_id,
            providerId: payment.provider_id,
            eventType: payload.eventType,
            outcome: WebhookOutcome.REJECTED_DUPLICATE,
            signatureValid: true,
            payload: rawPayloadForAudit,
            errorMessage: `Order ${payment.order_id} is already PAID. Quota was NOT reset again.`,
          },
        });

        return {
          httpStatus: 409,
          success: false,
          duplicate: true,
          outcome: WebhookOutcome.REJECTED_DUPLICATE,
          message: `Order ${payment.order_id} was already paid. Duplicate activation prevented; quota unchanged.`,
          eventId: payload.eventId,
          orderId: payment.order_id,
          providerId: payment.provider_id,
          providerName: provider?.name,
          quotaRemaining: provider
            ? Math.max(0, provider.monthly_quota - provider.quota_used)
            : undefined,
        } satisfies WebhookProcessResult;
      }

      await tx.paymentEvent.create({
        data: {
          eventId: payload.eventId,
          paymentId: payment.id,
          orderId: payment.order_id,
          providerId: payment.provider_id,
          eventType: payload.eventType,
          outcome: isFailureEvent
            ? WebhookOutcome.PROCESSED_FAILED
            : WebhookOutcome.PROCESSED_SUCCESS,
          signatureValid: true,
          payload: rawPayloadForAudit,
          errorMessage: isFailureEvent
            ? payload.failureReason ?? "Payment failed at gateway."
            : null,
        },
      });

      const now = new Date();

      if (isFailureEvent) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.FAILED,
            failureReason:
              payload.failureReason ?? "Payment failed at gateway.",
          },
        });

        await tx.provider.update({
          where: { id: payment.provider_id },
          data: {
            subscriptionStatus: SubscriptionStatus.PAST_DUE,
          },
        });

        return {
          httpStatus: 200,
          success: true,
          outcome: WebhookOutcome.PROCESSED_FAILED,
          message: `Payment failure recorded for ${provider?.name ?? "provider"} (order ${payment.order_id}). Subscription was NOT activated and quota was NOT reset.`,
          eventId: payload.eventId,
          orderId: payment.order_id,
          providerId: payment.provider_id,
          providerName: provider?.name,
          quotaRemaining: provider
            ? Math.max(0, provider.monthly_quota - provider.quota_used)
            : undefined,
        } satisfies WebhookProcessResult;
      }

      // SUCCESSFUL payment: mark PAID, activate subscription, reset monthly quota to 10!
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.PAID,
          paidAt: now,
          failureReason: null,
        },
      });

      await tx.provider.update({
        where: { id: payment.provider_id },
        data: {
          subscriptionStatus: SubscriptionStatus.ACTIVE,
          subscriptionActivatedAt: now,
          monthlyQuota: 10,
          quotaUsed: 0,
          quotaPeriod: currentPeriod,
          lastQuotaResetAt: now,
        },
      });

      return {
        httpStatus: 200,
        success: true,
        outcome: WebhookOutcome.PROCESSED_SUCCESS,
        message: `Payment confirmed for ${provider?.name ?? "provider"}. Subscription is now ACTIVE and monthly quota has been reset to 10.`,
        eventId: payload.eventId,
        orderId: payment.order_id,
        providerId: payment.provider_id,
        providerName: provider?.name,
        quotaRemaining: 10,
      } satisfies WebhookProcessResult;
    });

    broadcastDashboardUpdate({
      reason: `webhook_${result.outcome.toLowerCase()}`,
      providerIds: result.providerId ? [result.providerId] : undefined,
    });

    return result;
  } catch (err) {
    // UNIQUE violation on payment_events.event_id = duplicate webhook (even concurrently!)
    if (isPrismaError(err, "P2002")) {
      await prisma.paymentEvent.create({
        data: {
          eventId: null,
          duplicateOfEventId: payload.eventId,
          orderId: payload.orderId,
          eventType: payload.eventType,
          outcome: WebhookOutcome.REJECTED_DUPLICATE,
          signatureValid: true,
          payload: rawPayloadForAudit,
          errorMessage: `Duplicate webhook eventId '${payload.eventId}' rejected; already processed.`,
        },
      });

      broadcastDashboardUpdate({ reason: "webhook_rejected_duplicate" });

      return {
        httpStatus: 409,
        success: false,
        duplicate: true,
        outcome: WebhookOutcome.REJECTED_DUPLICATE,
        message: `Duplicate webhook event (${payload.eventId}) rejected. Quota was NOT modified.`,
        eventId: payload.eventId,
        orderId: payload.orderId,
      };
    }

    throw err;
  }
}
