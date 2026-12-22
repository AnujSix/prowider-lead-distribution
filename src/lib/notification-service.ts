import { NotificationStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { broadcastDashboardUpdate } from "./realtime";

export interface NotificationDispatchResult {
  notificationId: number;
  providerId: number;
  providerName: string;
  recipient: string;
  status: NotificationStatus;
  attempts: number;
  error?: string | null;
}

/**
 * Dispatches notifications for a lead AFTER the allocation transaction has committed.
 * A notification failure NEVER rolls back or deletes the lead or its assignments.
 */
export async function dispatchNotificationsForLead(
  leadId: number,
  options?: { simulateFailure?: boolean }
): Promise<NotificationDispatchResult[]> {
  const notifications = await prisma.notification.findMany({
    where: {
      leadId,
      status: { in: [NotificationStatus.PENDING, NotificationStatus.FAILED] },
    },
    include: {
      provider: { select: { id: true, name: true, email: true } },
    },
    orderBy: { id: "asc" },
  });

  if (notifications.length === 0) return [];

  const shouldFail =
    options?.simulateFailure === true ||
    process.env.SIMULATE_NOTIFICATION_FAILURE?.toLowerCase() === "true";

  const results: NotificationDispatchResult[] = [];

  for (const notif of notifications) {
    const result = await attemptSingleNotification(notif.id, shouldFail);
    if (result) results.push(result);
  }

  broadcastDashboardUpdate({
    reason: "notifications_updated",
    leadId,
    providerIds: results.map((r) => r.providerId),
  });

  return results;
}

async function attemptSingleNotification(
  notificationId: number,
  forceFailure: boolean
): Promise<NotificationDispatchResult | null> {
  const existing = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      provider: { select: { id: true, name: true, email: true } },
      lead: {
        select: {
          id: true,
          customerName: true,
          service: { select: { name: true } },
        },
      },
    },
  });

  if (!existing) return null;

  // Idempotency guard: never re-send already delivered notifications
  if (existing.status === NotificationStatus.SENT) {
    return {
      notificationId: existing.id,
      providerId: existing.providerId,
      providerName: existing.provider.name,
      recipient: existing.recipient,
      status: existing.status,
      attempts: existing.attempts,
      error: null,
    };
  }

  const now = new Date();
  const nextAttempts = existing.attempts + 1;

  try {
    if (forceFailure) {
      throw new Error(
        `Simulated SMTP delivery timeout while notifying ${existing.recipient} (attempt #${nextAttempts}).`
      );
    }

    // Simulated email provider delivery (plug in Resend/SMTP here when credentials exist)
    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: NotificationStatus.SENT,
        attempts: nextAttempts,
        lastAttemptAt: now,
        sentAt: now,
        lastError: null,
      },
    });

    return {
      notificationId: updated.id,
      providerId: existing.providerId,
      providerName: existing.provider.name,
      recipient: existing.recipient,
      status: updated.status,
      attempts: updated.attempts,
      error: null,
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Unknown notification error";

    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: NotificationStatus.FAILED,
        attempts: nextAttempts,
        lastAttemptAt: now,
        lastError: errorMessage,
      },
    });

    return {
      notificationId: updated.id,
      providerId: existing.providerId,
      providerName: existing.provider.name,
      recipient: existing.recipient,
      status: updated.status,
      attempts: updated.attempts,
      error: errorMessage,
    };
  }
}

/**
 * Retries a single failed notification WITHOUT modifying or duplicating LeadAssignment rows.
 */
export async function retrySingleNotification(
  notificationId: number
): Promise<NotificationDispatchResult | null> {
  const result = await attemptSingleNotification(notificationId, false);
  if (result) {
    broadcastDashboardUpdate({
      reason: "notification_retried",
      providerIds: [result.providerId],
    });
  }
  return result;
}

/**
 * Retries all FAILED or stuck PENDING notifications without creating duplicate assignments.
 */
export async function retryAllFailedNotifications(): Promise<
  NotificationDispatchResult[]
> {
  const failed = await prisma.notification.findMany({
    where: {
      status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] },
    },
    orderBy: { id: "asc" },
    take: 100,
  });

  const results: NotificationDispatchResult[] = [];
  for (const notif of failed) {
    const res = await attemptSingleNotification(notif.id, false);
    if (res) results.push(res);
  }

  if (results.length > 0) {
    broadcastDashboardUpdate({
      reason: "notifications_retried_all",
      providerIds: Array.from(new Set(results.map((r) => r.providerId))),
    });
  }

  return results;
}
