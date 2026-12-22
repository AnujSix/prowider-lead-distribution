import { NextRequest, NextResponse } from "next/server";
import { isRequestAdminAuthorized } from "@/lib/auth";
import {
  retryAllFailedNotifications,
  retrySingleNotification,
} from "@/lib/notification-service";
import { retryNotificationSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = retryNotificationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Provide notificationId or retryAll: true." },
        { status: 400 }
      );
    }

    if (parsed.data.retryAll) {
      const results = await retryAllFailedNotifications();
      const sentCount = results.filter((r) => r.status === "SENT").length;
      return NextResponse.json({
        message:
          results.length === 0
            ? "No failed or pending notifications to retry."
            : `Retried ${results.length} notification(s); ${sentCount} delivered successfully without duplicating lead assignments.`,
        results,
      });
    }

    if (!parsed.data.notificationId) {
      return NextResponse.json(
        { error: "notificationId is required when retryAll is not set." },
        { status: 400 }
      );
    }

    const result = await retrySingleNotification(parsed.data.notificationId);
    if (!result) {
      return NextResponse.json(
        { error: `Notification #${parsed.data.notificationId} not found.` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message:
        result.status === "SENT"
          ? `Notification #${result.notificationId} delivered to ${result.providerName} (${result.recipient}). Lead assignments untouched.`
          : `Notification #${result.notificationId} failed again: ${result.error}`,
      result,
    });
  } catch (err) {
    console.error("POST /api/notifications/retry error:", err);
    return NextResponse.json(
      { error: "Failed to retry notification(s)." },
      { status: 500 }
    );
  }
}
