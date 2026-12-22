import {
  getDatabaseStateFingerprint,
  subscribeToDashboardUpdates,
} from "@/lib/realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events (SSE) realtime stream.
 *
 * Combines:
 *  1) Instant in-process EventEmitter wake-ups (sub-50ms on single-node servers).
 *  2) Lightweight PostgreSQL state fingerprint polling every 1.5s so updates
 *     propagate reliably across serverless instances (e.g. Vercel multi-lambda).
 *
 * Cleanly closes after 50s so serverless limits are never hit; browser EventSource
 * automatically reconnects immediately.
 */
export async function GET(request: Request) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastFingerprint = "";

      const send = (event: string, data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const sendHeartbeat = () => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: keep-alive\n\n`));
        } catch {
          closed = true;
        }
      };

      // Initial snapshot handshake
      try {
        lastFingerprint = await getDatabaseStateFingerprint();
      } catch {
        lastFingerprint = "";
      }
      send("connected", {
        status: "live",
        timestamp: new Date().toISOString(),
      });

      // Instant in-process updates
      const unsubscribe = subscribeToDashboardUpdates((evt) => {
        send("update", evt as unknown as Record<string, unknown>);
      });

      // Cross-instance DB change detection (works on Vercel serverless!)
      const pollTimer = setInterval(async () => {
        if (closed) return;
        try {
          const current = await getDatabaseStateFingerprint();
          if (current !== lastFingerprint) {
            lastFingerprint = current;
            send("update", {
              type: "dashboard_update",
              reason: "db_change_detected",
              timestamp: new Date().toISOString(),
            });
          }
        } catch {
          // Transient DB hiccup; retry on next tick
        }
      }, 1500);

      const heartbeatTimer = setInterval(sendHeartbeat, 15000);

      // Graceful close before serverless maxDuration
      const maxLifeTimer = setTimeout(() => {
        cleanup();
      }, 50000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        clearInterval(heartbeatTimer);
        clearTimeout(maxLifeTimer);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
