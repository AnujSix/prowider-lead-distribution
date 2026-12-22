"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MailWarning,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  Zap,
} from "lucide-react";
import { cn, formatCurrency, formatDateTime } from "@/lib/utils";

interface TestOverview {
  quotaPeriod: string;
  services: Array<{ id: number; slug: string; name: string }>;
  providers: Array<{
    id: number;
    code: string;
    name: string;
    email: string;
    isActive: boolean;
    subscriptionStatus: string;
    monthlyQuota: number;
    quotaUsed: number;
    remainingQuota: number;
    totalLeadsReceived: number;
    servicesOffered: string[];
    lastQuotaResetAt: string | null;
  }>;
  allocationRules: Array<{
    serviceId: number;
    serviceName: string;
    serviceSlug: string;
    requiredCount: number;
    rotationCursor: number;
    mandatoryProviders: string[];
    rotationPool: string[];
    nextRotationProvider: string | null;
  }>;
  pendingAllocations: Array<{
    id: number;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    pendingReason: string | null;
    createdAt: string;
  }>;
  failedNotifications: Array<{
    id: number;
    leadId: number;
    providerName: string;
    recipient: string;
    customerName: string;
    serviceName: string;
    status: string;
    attempts: number;
    lastError: string | null;
    lastAttemptAt: string | null;
  }>;
  recentPayments: Array<{
    id: number;
    orderId: string;
    providerId: number;
    providerName: string;
    amountCents: number;
    currency: string;
    status: string;
    failureReason: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
  recentEvents: Array<{
    id: number;
    eventId: string | null;
    duplicateOfEventId: string | null;
    orderId: string | null;
    providerId: number | null;
    eventType: string;
    outcome: string;
    signatureValid: boolean;
    errorMessage: string | null;
    receivedAt: string;
  }>;
}

interface OperationLogEntry {
  id: string;
  title: string;
  status: "success" | "warning" | "error";
  httpStatus?: number;
  summary: string;
  payload?: unknown;
  timestamp: string;
}

const OUTCOME_BADGE: Record<string, string> = {
  PROCESSED_SUCCESS: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  PROCESSED_FAILED: "bg-amber-50 text-amber-700 ring-amber-200",
  REJECTED_INVALID_SIGNATURE: "bg-rose-50 text-rose-700 ring-rose-200",
  REJECTED_DUPLICATE: "bg-purple-50 text-purple-700 ring-purple-200",
  REJECTED_INVALID_PAYLOAD: "bg-slate-100 text-slate-700 ring-slate-200",
  REJECTED_ORDER_NOT_FOUND: "bg-slate-100 text-slate-700 ring-slate-200",
};

export function TestToolsClient({
  initialAuthorized,
  configured,
}: {
  initialAuthorized: boolean;
  configured: boolean;
}) {
  const [authorized, setAuthorized] = useState(initialAuthorized);
  const [adminKeyInput, setAdminKeyInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [overview, setOverview] = useState<TestOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [leadMode, setLeadMode] = useState<
    "mixed" | "service-1" | "service-2" | "service-3"
  >("mixed");
  const [simulateNotifFailure, setSimulateNotifFailure] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<number>(1);
  const [lastCreatedOrderId, setLastCreatedOrderId] = useState<string | null>(
    null
  );

  const [logs, setLogs] = useState<OperationLogEntry[]>([]);

  const pushLog = useCallback(
    (entry: Omit<OperationLogEntry, "id" | "timestamp">) => {
      setLogs((prev) => [
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
        },
        ...prev.slice(0, 14),
      ]);
    },
    []
  );

  const fetchOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await fetch("/api/test/overview", { cache: "no-store" });
      if (res.status === 401) {
        setAuthorized(false);
        return;
      }
      if (!res.ok) throw new Error("Failed to load test panel state.");
      const data = (await res.json()) as TestOverview;
      setOverview(data);
    } catch (err) {
      pushLog({
        title: "Refresh Overview Failed",
        status: "error",
        summary: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setLoadingOverview(false);
    }
  }, [pushLog]);

  useEffect(() => {
    if (authorized) {
      fetchOverview();
    }
  }, [authorized, fetchOverview]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminKey: adminKeyInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error ?? "Invalid admin key.");
        return;
      }
      setAuthorized(true);
      setAdminKeyInput("");
    } catch {
      setAuthError("Network error while unlocking Test Tools.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLock() {
    await fetch("/api/admin/auth", { method: "DELETE" });
    setAuthorized(false);
    setOverview(null);
    setLogs([]);
  }

  async function runBulkLeads(
    count: number,
    modeOverride?: "mixed" | "service-1" | "service-2" | "service-3" | "duplicate-race"
  ) {
    const modeToUse = modeOverride ?? leadMode;
    const actionKey = `bulk-${modeToUse}-${count}`;
    setBusyAction(actionKey);
    try {
      const res = await fetch("/api/test/bulk-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count,
          mode: modeToUse,
          simulateNotificationFailure: simulateNotifFailure,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushLog({
          title: `Bulk Leads (${count}) Failed`,
          status: "error",
          httpStatus: res.status,
          summary: data.error ?? "Operation failed.",
          payload: data,
        });
        return;
      }

      const s = data.summary;
      const status =
        s.errors > 0 || s.anyQuotaExceeded
          ? "error"
          : s.pendingAllocation > 0 || s.failedNotifications > 0
          ? "warning"
          : "success";

      pushLog({
        title:
          modeToUse === "duplicate-race"
            ? `Duplicate Race Test (${count} simultaneous identical requests)`
            : count === 1
            ? "Generated 1 Test Lead"
            : `Generated ${count} Simultaneous Leads (${modeToUse})`,
        status,
        httpStatus: res.status,
        summary: `Completed in ${data.durationMs}ms • Allocated: ${s.allocated} • Pending: ${s.pendingAllocation} • Duplicates Blocked: ${s.duplicatesRejected} • Failed Emails: ${s.failedNotifications} • Quota Exceeded: ${s.anyQuotaExceeded ? "YES (BUG)" : "NO (PASS)"}`,
        payload: data,
      });

      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreatePendingSubscription() {
    setBusyAction("subscribe");
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: selectedProviderId }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushLog({
          title: "Create Pending Subscription Failed",
          status: "error",
          httpStatus: res.status,
          summary: data.error ?? "Failed.",
          payload: data,
        });
        return;
      }
      setLastCreatedOrderId(data.payment.orderId);
      pushLog({
        title: "Pending Payment Created (POST /api/subscribe)",
        status: "success",
        httpStatus: res.status,
        summary: `Order ${data.payment.orderId} created as PENDING for ${data.payment.providerName}. Quota was NOT reset yet (awaiting verified webhook).`,
        payload: data,
      });
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleWebhookScenario(
    scenario:
      | "payment_succeeded"
      | "payment_failed"
      | "duplicate_last_event"
      | "invalid_signature"
  ) {
    setBusyAction(`webhook-${scenario}`);
    try {
      const res = await fetch("/api/test/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenario,
          providerId: selectedProviderId,
          orderId:
            scenario === "payment_succeeded" || scenario === "payment_failed"
              ? lastCreatedOrderId ?? undefined
              : undefined,
        }),
      });
      const data = await res.json();
      const httpCode = data.httpStatus ?? res.status;

      // Clear saved orderId if it just got settled so next click creates a fresh order
      if (
        (scenario === "payment_succeeded" || scenario === "payment_failed") &&
        httpCode === 200
      ) {
        setLastCreatedOrderId(null);
      }

      const logStatus =
        scenario === "duplicate_last_event" && httpCode === 409
          ? "success"
          : scenario === "invalid_signature" && httpCode === 401
          ? "success"
          : scenario === "payment_failed" && httpCode === 200
          ? "warning"
          : httpCode >= 400
          ? "error"
          : "success";

      const labelMap = {
        payment_succeeded: "Simulate Successful Payment Webhook",
        payment_failed: "Simulate Failed Payment Webhook",
        duplicate_last_event: "Trigger Duplicate Webhook Replay",
        invalid_signature: "Test Invalid Webhook Signature",
      };

      pushLog({
        title: labelMap[scenario],
        status: logStatus,
        httpStatus: httpCode,
        summary: data.message ?? data.error ?? "Completed.",
        payload: data,
      });

      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleProvider(providerId: number, nextActive: boolean) {
    setBusyAction(`toggle-${providerId}`);
    try {
      const res = await fetch("/api/test/toggle-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, isActive: nextActive }),
      });
      const data = await res.json();
      pushLog({
        title: `Provider Status Updated`,
        status: res.ok ? "success" : "error",
        httpStatus: res.status,
        summary: data.message ?? data.error ?? "Updated.",
        payload: data,
      });
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryAllocation(leadId: number) {
    setBusyAction(`retry-lead-${leadId}`);
    try {
      const res = await fetch(`/api/leads/${leadId}/retry-allocation`, {
        method: "POST",
      });
      const data = await res.json();
      pushLog({
        title: `Retry Allocation — Lead #${leadId}`,
        status: res.ok ? "success" : "warning",
        httpStatus: res.status,
        summary: data.message ?? data.error ?? "Completed.",
        payload: data,
      });
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryNotification(
    notificationId?: number,
    retryAll = false
  ) {
    setBusyAction(retryAll ? "retry-all-notif" : `retry-notif-${notificationId}`);
    try {
      const res = await fetch("/api/notifications/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          retryAll ? { retryAll: true } : { notificationId }
        ),
      });
      const data = await res.json();
      pushLog({
        title: retryAll
          ? "Retry All Failed Notifications"
          : `Retry Notification #${notificationId}`,
        status: res.ok ? "success" : "error",
        httpStatus: res.status,
        summary: data.message ?? data.error ?? "Completed.",
        payload: data,
      });
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  // Protected Auth Gate for ordinary visitors
  if (!authorized) {
    return (
      <div className="mx-auto max-w-md py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Protected Testing Panel
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            This panel can simulate payment webhooks, toggle provider status,
            and run concurrency stress tests. Enter the configured{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
              TEST_ADMIN_KEY
            </code>{" "}
            to unlock.
          </p>

          {!configured && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <strong>Note:</strong> <code>TEST_ADMIN_KEY</code> is not set in
              the server environment yet. Set it in <code>.env</code> or Vercel
              environment variables to enable unlocking.
            </div>
          )}

          <form onSubmit={handleUnlock} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="adminKey"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                Reviewer Admin Key
              </label>
              <div className="relative mt-1.5">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="adminKey"
                  type="password"
                  value={adminKeyInput}
                  onChange={(e) => setAdminKeyInput(e.target.value)}
                  placeholder="Enter TEST_ADMIN_KEY..."
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
                  required
                />
              </div>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {authLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Unlock Test Tools
            </button>
          </form>

          <p className="mt-5 text-[11px] leading-relaxed text-slate-500">
            Security note: <code className="font-mono">WEBHOOK_SECRET</code>{" "}
            remains strictly server-side and is never sent to the browser.
            Ordinary visitors cannot activate subscriptions.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Test Tools &amp; Reliability Panel
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
              <ShieldCheck className="h-3.5 w-3.5" />
              Admin Unlocked
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Run concurrency stress tests, simulate HMAC-signed payment webhooks,
            inspect DB rotation cursors, and retry pending allocations or failed
            emails — no Postman needed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchOverview}
            disabled={loadingOverview}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", loadingOverview && "animate-spin")}
            />
            Refresh Data
          </button>
          <button
            type="button"
            onClick={handleLock}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            Lock Panel
          </button>
        </div>
      </div>

      {/* Action Decks */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Deck 1: Lead Generation & Concurrency Stress Tests */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">
              1. Lead Distribution &amp; Concurrency Tests
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Fires real parallel requests through PostgreSQL transactions with
            row-level locks (<code className="font-mono">FOR UPDATE</code>).
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <select
              aria-label="Target service for generated leads"
              value={leadMode}
              onChange={(e) =>
                setLeadMode(
                  e.target.value as
                    | "mixed"
                    | "service-1"
                    | "service-2"
                    | "service-3"
                )
              }
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-slate-900"
            >
              <option value="mixed">Mixed (Services 1, 2 &amp; 3)</option>
              <option value="service-1">Only Service 1</option>
              <option value="service-2">Only Service 2</option>
              <option value="service-3">Only Service 3</option>
            </select>

            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={simulateNotifFailure}
                onChange={(e) => setSimulateNotifFailure(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-slate-900"
              />
              Simulate email notification failure
            </label>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkLeads(1)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {busyAction === `bulk-${leadMode}-1` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Generate 1 Test Lead
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkLeads(10)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {busyAction === `bulk-${leadMode}-10` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              10 Simultaneous Leads
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkLeads(20)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {busyAction === `bulk-${leadMode}-20` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              20 Simultaneous Leads
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkLeads(5, "duplicate-race")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
            >
              {busyAction === "bulk-duplicate-race-5" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
              )}
              5× Duplicate Race Test
            </button>
          </div>
        </section>

        {/* Deck 2: Subscription & Payment Webhook Simulator */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-emerald-600" />
            <h2 className="text-base font-bold text-slate-900">
              2. Payment &amp; Webhook Simulator
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Webhooks are signed server-side using HMAC-SHA256.{" "}
            <code className="font-mono">WEBHOOK_SECRET</code> is never sent to
            the browser.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Provider for subscription webhook"
              value={String(selectedProviderId)}
              onChange={(e) => {
                setSelectedProviderId(Number(e.target.value));
                setLastCreatedOrderId(null);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-slate-900"
            >
              {(overview?.providers ?? []).map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name} (Quota {p.quotaUsed}/{p.monthlyQuota})
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleCreatePendingSubscription}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
            >
              {busyAction === "subscribe" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Create Pending Payment
            </button>
          </div>

          {lastCreatedOrderId && (
            <p className="mt-2 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-mono text-slate-700">
              Active pending order: {lastCreatedOrderId}
            </p>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleWebhookScenario("payment_succeeded")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {busyAction === "webhook-payment_succeeded" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Simulate Success Payment
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleWebhookScenario("payment_failed")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
            >
              {busyAction === "webhook-payment_failed" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              Simulate Failed Payment
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleWebhookScenario("duplicate_last_event")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-60"
            >
              {busyAction === "webhook-duplicate_last_event" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Trigger Duplicate Webhook
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleWebhookScenario("invalid_signature")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
            >
              {busyAction === "webhook-invalid_signature" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              Test Invalid Signature
            </button>
          </div>
        </section>
      </div>

      {/* Operation Results Log */}
      {logs.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Latest Operation Results
            </h2>
            <button
              type="button"
              onClick={() => setLogs([])}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Clear log
            </button>
          </div>
          <div className="mt-3 space-y-2.5 max-h-96 overflow-y-auto pr-1">
            {logs.map((entry) => (
              <div
                key={entry.id}
                className={cn(
                  "rounded-xl border p-3.5 text-xs",
                  entry.status === "success"
                    ? "border-emerald-200 bg-emerald-50/70"
                    : entry.status === "warning"
                    ? "border-amber-200 bg-amber-50/70"
                    : "border-rose-200 bg-rose-50/70"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    {entry.title}
                    {entry.httpStatus && (
                      <span className="ml-2 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 ring-1 ring-slate-200">
                        HTTP {entry.httpStatus}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {formatDateTime(entry.timestamp)}
                  </span>
                </div>
                <p className="mt-1 text-slate-800">{entry.summary}</p>
                {entry.payload !== undefined && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11px] font-semibold text-slate-600 hover:text-slate-900">
                      View raw JSON response
                    </summary>
                    <pre className="mt-1.5 max-h-56 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[10px] text-slate-100">
                      {JSON.stringify(entry.payload, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Provider Quotas & Active Toggles */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">
          3. Provider Quotas &amp; Availability
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Toggle a mandatory provider (e.g., Provider 1 or Provider 5) inactive
          to verify that new enquiries are marked{" "}
          <span className="font-semibold text-amber-700">
            PENDING_ALLOCATION
          </span>{" "}
          instead of violating allocation rules.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pr-3">Provider</th>
                <th className="py-2.5 px-3">Services</th>
                <th className="py-2.5 px-3">Quota Used</th>
                <th className="py-2.5 px-3">Remaining</th>
                <th className="py-2.5 px-3">All-Time Leads</th>
                <th className="py-2.5 px-3">Subscription</th>
                <th className="py-2.5 pl-3 text-right">Status Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.providers ?? []).map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">
                    {p.name}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {p.servicesOffered.join(", ")}
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">
                    {p.quotaUsed} / {p.monthlyQuota}
                  </td>
                  <td
                    className={cn(
                      "py-2.5 px-3 font-mono font-bold",
                      p.remainingQuota === 0
                        ? "text-rose-600"
                        : p.remainingQuota <= 3
                        ? "text-amber-600"
                        : "text-emerald-700"
                    )}
                  >
                    {p.remainingQuota}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">
                    {p.totalLeadsReceived}
                  </td>
                  <td className="py-2.5 px-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                      {p.subscriptionStatus}
                    </span>
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      disabled={busyAction === `toggle-${p.id}`}
                      onClick={() => handleToggleProvider(p.id, !p.isActive)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition",
                        p.isActive
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:ring-rose-200"
                          : "bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-emerald-50 hover:text-emerald-700 hover:ring-emerald-200"
                      )}
                    >
                      {p.isActive ? "Active (Set Inactive)" : "Inactive (Activate)"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Failed Notifications */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Pending Lead Allocations */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-bold text-slate-900">
              4. Pending Lead Allocations (
              {overview?.pendingAllocations.length ?? 0})
            </h2>
          </div>

          {(overview?.pendingAllocations.length ?? 0) === 0 ? (
            <p className="mt-4 text-xs text-slate-400">
              No pending allocations right now.
            </p>
          ) : (
            <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
              {overview?.pendingAllocations.map((lead) => (
                <div
                  key={lead.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      Lead #{lead.id} • {lead.customerName} ({lead.serviceName})
                    </p>
                    <p className="mt-0.5 text-amber-800">
                      {lead.pendingReason}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      {formatDateTime(lead.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleRetryAllocation(lead.id)}
                    className="shrink-0 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    Retry Allocation
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Failed Notifications */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MailWarning className="h-4 w-4 text-rose-600" />
              <h2 className="text-sm font-bold text-slate-900">
                5. Failed / Pending Notifications (
                {overview?.failedNotifications.length ?? 0})
              </h2>
            </div>
            {(overview?.failedNotifications.length ?? 0) > 0 && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleRetryNotification(undefined, true)}
                className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                Retry All
              </button>
            )}
          </div>

          {(overview?.failedNotifications.length ?? 0) === 0 ? (
            <p className="mt-4 text-xs text-slate-400">
              All notifications delivered cleanly! Enable &ldquo;Simulate email
              notification failure&rdquo; above to test recovery.
            </p>
          ) : (
            <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
              {overview?.failedNotifications.map((n) => (
                <div
                  key={n.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      #{n.id} • {n.providerName} ← Lead #{n.leadId} (
                      {n.serviceName})
                    </p>
                    <p className="mt-0.5 text-rose-700">
                      {n.lastError ?? n.status} (attempts: {n.attempts})
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleRetryNotification(n.id, false)}
                    className="shrink-0 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Persistent Allocation Rules & DB Cursors */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">
          6. Persistent Allocation Rules &amp; DB Rotation Cursors
        </h2>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {(overview?.allocationRules ?? []).map((r) => (
            <div
              key={r.serviceId}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {r.serviceName}
                </span>
                <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200">
                  cursor = {r.rotationCursor}
                </span>
              </div>
              <p className="mt-2 text-slate-700">
                <strong>Mandatory:</strong> {r.mandatoryProviders.join(", ")}
              </p>
              <p className="mt-1 text-slate-700">
                <strong>Pool:</strong> {r.rotationPool.join(", ")}
              </p>
              <p className="mt-1 text-emerald-700 font-semibold">
                Next rotation pick: {r.nextRotationProvider ?? "—"}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Payment & Webhook Audit Log */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">
          7. Payment Orders &amp; Webhook Event History
        </h2>

        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          {/* Payments */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recent Payments
            </h3>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <th className="py-2 pr-2">Order ID</th>
                    <th className="py-2 px-2">Provider</th>
                    <th className="py-2 px-2">Amount</th>
                    <th className="py-2 pl-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.recentPayments ?? []).length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-4 text-center text-slate-400"
                      >
                        No payment orders yet.
                      </td>
                    </tr>
                  ) : (
                    overview?.recentPayments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="py-2 pr-2 font-mono text-[11px] text-slate-800">
                          {pay.orderId}
                        </td>
                        <td className="py-2 px-2 text-slate-700">
                          {pay.providerName}
                        </td>
                        <td className="py-2 px-2 text-slate-700">
                          {formatCurrency(pay.amountCents, pay.currency)}
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase",
                              pay.status === "PAID"
                                ? "bg-emerald-50 text-emerald-700"
                                : pay.status === "FAILED"
                                ? "bg-rose-50 text-rose-700"
                                : "bg-amber-50 text-amber-700"
                            )}
                          >
                            {pay.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Webhook Events */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Webhook Audit Trail (Idempotent Event Log)
            </h3>
            <div className="mt-2 overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <th className="py-2 pr-2">Event ID</th>
                    <th className="py-2 px-2">Outcome</th>
                    <th className="py-2 px-2">Sig</th>
                    <th className="py-2 pl-2 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.recentEvents ?? []).length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-4 text-center text-slate-400"
                      >
                        No webhook events received yet.
                      </td>
                    </tr>
                  ) : (
                    overview?.recentEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 pr-2 font-mono text-[10px] text-slate-700">
                          {ev.eventId ?? ev.duplicateOfEventId ?? "—"}
                        </td>
                        <td className="py-2 px-2">
                          <span
                            className={cn(
                              "inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 ring-inset",
                              OUTCOME_BADGE[ev.outcome] ??
                                "bg-slate-100 text-slate-700 ring-slate-200"
                            )}
                          >
                            {ev.outcome}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-[10px] font-semibold">
                          {ev.signatureValid ? (
                            <span className="text-emerald-700">VALID</span>
                          ) : (
                            <span className="text-rose-700">INVALID</span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-right text-[10px] text-slate-500 whitespace-nowrap">
                          {formatDateTime(ev.receivedAt)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
