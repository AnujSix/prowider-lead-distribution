import { EventEmitter } from "events";
import { prisma } from "./prisma";

export interface RealtimeChangeEvent {
  type: "dashboard_update";
  reason: string;
  leadId?: number;
  providerIds?: number[];
  timestamp: string;
}

const globalForRealtime = globalThis as unknown as {
  prowiderRealtimeEmitter: EventEmitter | undefined;
};

const emitter =
  globalForRealtime.prowiderRealtimeEmitter ?? new EventEmitter();
emitter.setMaxListeners(100);
if (process.env.NODE_ENV !== "production") {
  globalForRealtime.prowiderRealtimeEmitter = emitter;
}

export function broadcastDashboardUpdate(
  event: Omit<RealtimeChangeEvent, "type" | "timestamp">
): void {
  const fullEvent: RealtimeChangeEvent = {
    type: "dashboard_update",
    ...event,
    timestamp: new Date().toISOString(),
  };
  emitter.emit("change", fullEvent);
}

export function subscribeToDashboardUpdates(
  listener: (event: RealtimeChangeEvent) => void
): () => void {
  emitter.on("change", listener);
  return () => {
    emitter.off("change", listener);
  };
}

/**
 * Lightweight PostgreSQL state fingerprint so SSE remains 100% consistent
 * across serverless instances (e.g. Vercel multi-lambda deployments) where
 * in-memory EventEmitters cannot bridge between API invocations.
 */
export async function getDatabaseStateFingerprint(): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ fingerprint: string }>>`
    SELECT concat_ws('|',
      (SELECT count(*)::text || ':' || coalesce(max(extract(epoch from updated_at))::text, '0') FROM leads),
      (SELECT count(*)::text || ':' || coalesce(max(id)::text, '0') FROM lead_assignments),
      (SELECT count(*)::text || ':' || coalesce(max(extract(epoch from updated_at))::text, '0') || ':' || coalesce(sum(quota_used)::text, '0') FROM providers),
      (SELECT count(*)::text || ':' || coalesce(max(extract(epoch from updated_at))::text, '0') FROM notifications),
      (SELECT count(*)::text || ':' || coalesce(max(id)::text, '0') FROM payment_events)
    ) AS fingerprint
  `;
  return rows[0]?.fingerprint ?? "0";
}
