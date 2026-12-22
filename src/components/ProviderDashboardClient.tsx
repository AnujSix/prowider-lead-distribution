"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  MailCheck,
  MailWarning,
  Radio,
  RefreshCw,
  Search,
  Send,
  Users,
} from "lucide-react";
import { cn, formatDateTime } from "@/lib/utils";

interface LeadRow {
  assignmentId: number;
  leadId: number;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: number;
  serviceName: string;
  description: string;
  allocationType: "MANDATORY" | "ROTATION";
  receivedAt: string;
  notification: {
    id: number;
    status: "PENDING" | "SENT" | "FAILED";
    attempts: number;
    lastError: string | null;
    sentAt: string | null;
  } | null;
}

interface ProviderSection {
  id: number;
  code: string;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionStatus: string;
  monthlyQuota: number;
  quotaUsed: number;
  remainingQuota: number;
  quotaPeriod: string;
  lastQuotaResetAt: string | null;
  totalLeadsReceived: number;
  servicesOffered: Array<{ id: number; name: string; slug: string }>;
  filteredLeadsCount: number;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  leads: LeadRow[];
}

interface DashboardPayload {
  generatedAt: string;
  quotaPeriod: string;
  services: Array<{ id: number; name: string; slug: string }>;
  summary: {
    totalLeads: number;
    allocatedLeads: number;
    pendingLeads: number;
    totalAssignments: number;
    failedNotifications: number;
    activeProviders: number;
    totalProviders: number;
  };
  pendingAllocations: Array<{
    id: number;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    reason: string | null;
    createdAt: string;
  }>;
  allocationRules: Array<{
    serviceId: number;
    serviceName: string;
    requiredCount: number;
    rotationCursor: number;
    mandatoryProviders: string[];
    rotationPool: string[];
    nextRotationProvider: string | null;
  }>;
  providers: ProviderSection[];
}

const SUB_BADGE_CLASSES: Record<string, string> = {
  ACTIVE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  PAST_DUE: "bg-rose-50 text-rose-700 ring-rose-200",
  INACTIVE: "bg-slate-100 text-slate-600 ring-slate-200",
};

export function ProviderDashboardClient() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceId, setServiceId] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const [liveStatus, setLiveStatus] = useState<
    "connecting" | "live" | "polling"
  >("connecting");
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<number>>(new Set());

  const seenAssignmentIdsRef = useRef<Set<number> | null>(null);
  const highlightTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchDashboard = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
        });
        if (search) params.set("search", search);
        if (serviceId !== "all") params.set("serviceId", serviceId);

        const res = await fetch(`/api/dashboard?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? "Failed to load dashboard.");
        }

        const payload = (await res.json()) as DashboardPayload;

        // Track newly arrived assignment IDs for subtle flash highlight
        const currentIds = new Set<number>();
        const newlyArrived: number[] = [];
        for (const p of payload.providers) {
          for (const lead of p.leads) {
            currentIds.add(lead.assignmentId);
            if (
              seenAssignmentIdsRef.current &&
              !seenAssignmentIdsRef.current.has(lead.assignmentId)
            ) {
              newlyArrived.push(lead.assignmentId);
            }
          }
        }
        seenAssignmentIdsRef.current = currentIds;

        if (newlyArrived.length > 0) {
          setHighlightedIds((prev) => {
            const next = new Set(prev);
            for (const id of newlyArrived) next.add(id);
            return next;
          });
          const t = setTimeout(() => {
            setHighlightedIds((prev) => {
              const next = new Set(prev);
              for (const id of newlyArrived) next.delete(id);
              return next;
            });
          }, 2500);
          highlightTimersRef.current.push(t);
        }

        setData(payload);
        setLastUpdated(payload.generatedAt);
        setError(null);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to fetch dashboard."
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [page, pageSize, search, serviceId]
  );

  // Initial & filter-triggered load
  useEffect(() => {
    fetchDashboard(false);
  }, [fetchDashboard]);

  // Real-time SSE subscription + graceful polling fallback
  useEffect(() => {
    let es: EventSource | null = null;
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;

    const startFallbackPolling = () => {
      setLiveStatus("polling");
      if (!fallbackInterval) {
        fallbackInterval = setInterval(() => {
          fetchDashboard(true);
        }, 3000);
      }
    };

    const stopFallbackPolling = () => {
      if (fallbackInterval) {
        clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
    };

    try {
      es = new EventSource("/api/events");

      es.addEventListener("connected", () => {
        setLiveStatus("live");
        stopFallbackPolling();
      });

      es.addEventListener("update", () => {
        fetchDashboard(true);
      });

      es.onerror = () => {
        // Browser auto-reconnects SSE; use polling in the meantime so updates never stop
        startFallbackPolling();
      };
    } catch {
      startFallbackPolling();
    }

    return () => {
      if (es) es.close();
      stopFallbackPolling();
      for (const t of highlightTimersRef.current) clearTimeout(t);
      highlightTimersRef.current = [];
    };
  }, [fetchDashboard]);

  const maxTotalPages = data
    ? Math.max(1, ...data.providers.map((p) => p.pagination.totalPages))
    : 1;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Provider Dashboard
            </h1>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset",
                liveStatus === "live"
                  ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                  : liveStatus === "polling"
                  ? "bg-amber-50 text-amber-700 ring-amber-200"
                  : "bg-slate-100 text-slate-600 ring-slate-200"
              )}
            >
              <Radio
                className={cn(
                  "h-3 w-3",
                  liveStatus === "live" && "animate-subtle-pulse"
                )}
              />
              {liveStatus === "live"
                ? "Live SSE"
                : liveStatus === "polling"
                ? "Auto-Polling"
                : "Connecting"}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            All 8 providers update automatically without refreshing when a new
            lead is submitted or a webhook resets quota.
            {lastUpdated && (
              <span className="ml-2 text-xs text-slate-400">
                Updated {formatDateTime(lastUpdated)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fetchDashboard(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <Link
            href="/request-service"
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <Send className="h-3.5 w-3.5" />
            New Enquiry
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            {
              label: "Total Leads",
              value: data.summary.totalLeads,
              tone: "text-slate-900",
            },
            {
              label: "Allocated",
              value: data.summary.allocatedLeads,
              tone: "text-emerald-700",
            },
            {
              label: "Pending",
              value: data.summary.pendingLeads,
              tone:
                data.summary.pendingLeads > 0
                  ? "text-amber-700"
                  : "text-slate-900",
            },
            {
              label: "Assignments",
              value: data.summary.totalAssignments,
              tone: "text-indigo-700",
            },
            {
              label: "Failed Emails",
              value: data.summary.failedNotifications,
              tone:
                data.summary.failedNotifications > 0
                  ? "text-rose-700"
                  : "text-slate-900",
            },
            {
              label: "Active Providers",
              value: `${data.summary.activeProviders}/${data.summary.totalProviders}`,
              tone: "text-slate-900",
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {kpi.label}
              </p>
              <p className={cn("mt-1 text-2xl font-bold tabular-nums", kpi.tone)}>
                {kpi.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Persistent Rotation Cursors Strip */}
      {data && data.allocationRules.length > 0 && (
        <div className="grid gap-3 md:grid-cols-3">
          {data.allocationRules.map((rule) => (
            <div
              key={rule.serviceId}
              className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {rule.serviceName} Rule
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                  cursor: {rule.rotationCursor}
                </span>
              </div>
              <p className="mt-1.5 text-slate-600">
                <span className="font-semibold text-indigo-700">Mandatory:</span>{" "}
                {rule.mandatoryProviders.join(", ")}
              </p>
              <p className="mt-0.5 text-slate-600">
                <span className="font-semibold text-emerald-700">
                  Next in rotation:
                </span>{" "}
                {rule.nextRotationProvider ?? "—"} (pool:{" "}
                {rule.rotationPool.map((n) => n.replace("Provider ", "P")).join(", ")})
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Pending Allocations Alert */}
      {data && data.pendingAllocations.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-xs">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              {data.pendingAllocations.length} Pending Lead Allocation(s)
            </div>
            <Link
              href="/test-tools"
              className="text-xs font-semibold text-amber-800 underline underline-offset-4 hover:text-amber-950"
            >
              Manage &amp; retry in /test-tools →
            </Link>
          </div>
          <div className="mt-3 space-y-1.5">
            {data.pendingAllocations.slice(0, 5).map((p) => (
              <div
                key={p.id}
                className="flex flex-col justify-between gap-1 rounded-lg bg-white/80 px-3 py-2 text-xs ring-1 ring-amber-200 sm:flex-row sm:items-center"
              >
                <span className="font-medium text-slate-900">
                  Lead #{p.id} • {p.customerName} ({p.serviceName})
                </span>
                <span className="text-amber-800">{p.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search, Service Filter, Pagination Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs md:flex-row md:items-center md:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search customer, mobile, city, or requirement..."
            className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:ring-2 focus:ring-slate-200"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by service"
            value={serviceId}
            onChange={(e) => {
              setServiceId(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
          >
            <option value="all">All Services</option>
            {data?.services.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Leads per provider page"
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
          >
            <option value="5">5 / page</option>
            <option value="10">10 / page</option>
            <option value="20">20 / page</option>
          </select>

          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white disabled:opacity-35"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-2 text-xs font-semibold tabular-nums text-slate-700">
              Page {page} / {maxTotalPages}
            </span>
            <button
              type="button"
              disabled={page >= maxTotalPages}
              onClick={() => setPage((p) => Math.min(maxTotalPages, p + 1))}
              className="rounded-lg p-1.5 text-slate-600 transition hover:bg-white disabled:opacity-35"
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Loading / Error States */}
      {loading && !data && (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 shadow-xs">
          Loading all 8 providers from PostgreSQL...
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Provider Sections (All 8 Providers) */}
      {data && (
        <div className="grid gap-5 lg:grid-cols-2">
          {data.providers.map((provider) => {
            const pct =
              provider.monthlyQuota > 0
                ? Math.min(
                    100,
                    Math.round((provider.quotaUsed / provider.monthlyQuota) * 100)
                  )
                : 0;
            const barColor =
              pct >= 100
                ? "bg-rose-500"
                : pct >= 70
                ? "bg-amber-500"
                : "bg-emerald-500";

            return (
              <section
                key={provider.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                {/* Provider Card Header */}
                <div className="border-b border-slate-100 bg-slate-50/70 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-xs font-bold text-white">
                        P{provider.id}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="text-base font-bold text-slate-900">
                            {provider.name}
                          </h2>
                          <span
                            className={cn(
                              "inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ring-inset",
                              provider.isActive
                                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                                : "bg-rose-50 text-rose-700 ring-rose-200"
                            )}
                          >
                            {provider.isActive ? "Active" : "Inactive"}
                          </span>
                          <span
                            className={cn(
                              "inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ring-inset",
                              SUB_BADGE_CLASSES[provider.subscriptionStatus] ??
                                SUB_BADGE_CLASSES.INACTIVE
                            )}
                          >
                            Sub: {provider.subscriptionStatus}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {provider.servicesOffered.map((svc) => (
                            <span
                              key={svc.id}
                              className="inline-flex rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200"
                            >
                              {svc.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-[11px] font-medium text-slate-500">
                        Total Leads Received
                      </p>
                      <p className="text-xl font-bold tabular-nums text-slate-900">
                        {provider.totalLeadsReceived}
                      </p>
                    </div>
                  </div>

                  {/* Quota Meter */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-600">
                        Monthly Quota:{" "}
                        <strong className="text-slate-900">
                          {provider.quotaUsed} / {provider.monthlyQuota}
                        </strong>{" "}
                        used
                      </span>
                      <span
                        className={cn(
                          "font-bold tabular-nums",
                          provider.remainingQuota === 0
                            ? "text-rose-600"
                            : provider.remainingQuota <= 3
                            ? "text-amber-600"
                            : "text-emerald-700"
                        )}
                      >
                        {provider.remainingQuota} remaining
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all duration-500",
                          barColor
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Received Leads Table */}
                <div className="flex-1 overflow-x-auto">
                  {provider.leads.length === 0 ? (
                    <div className="flex h-36 flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-slate-400">
                      <Users className="h-5 w-5 text-slate-300" />
                      <span>
                        {search || serviceId !== "all"
                          ? "No leads match your current filters."
                          : "No leads assigned to this provider yet."}
                      </span>
                    </div>
                  ) : (
                    <table className="w-full min-w-[560px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-white text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          <th className="py-2.5 pl-4 pr-2">Customer</th>
                          <th className="py-2.5 px-2">Service</th>
                          <th className="py-2.5 px-2">Requirement</th>
                          <th className="py-2.5 pl-2 pr-4 text-right">
                            Received
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {provider.leads.map((lead) => {
                          const isFlashing = highlightedIds.has(
                            lead.assignmentId
                          );
                          return (
                            <tr
                              key={lead.assignmentId}
                              className={cn(
                                "align-top transition-colors hover:bg-slate-50/70",
                                isFlashing && "animate-lead-flash"
                              )}
                            >
                              <td className="py-2.5 pl-4 pr-2">
                                <p className="font-semibold text-slate-900">
                                  {lead.customerName}
                                </p>
                                <p className="font-mono text-[11px] text-slate-600">
                                  {lead.mobileNumber}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {lead.city}
                                </p>
                              </td>
                              <td className="py-2.5 px-2 whitespace-nowrap">
                                <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                                  {lead.serviceName}
                                </span>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  <span
                                    className={cn(
                                      "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
                                      lead.allocationType === "MANDATORY"
                                        ? "bg-indigo-50 text-indigo-700"
                                        : "bg-emerald-50 text-emerald-700"
                                    )}
                                  >
                                    {lead.allocationType === "MANDATORY"
                                      ? "Mandatory"
                                      : "Rotation"}
                                  </span>
                                  {lead.notification && (
                                    <span
                                      title={
                                        lead.notification.lastError ??
                                        `Email ${lead.notification.status}`
                                      }
                                      className={cn(
                                        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
                                        lead.notification.status === "SENT"
                                          ? "bg-emerald-50 text-emerald-700"
                                          : lead.notification.status === "FAILED"
                                          ? "bg-rose-50 text-rose-700"
                                          : "bg-amber-50 text-amber-700"
                                      )}
                                    >
                                      {lead.notification.status === "SENT" ? (
                                        <MailCheck className="h-2.5 w-2.5" />
                                      ) : lead.notification.status ===
                                        "FAILED" ? (
                                        <MailWarning className="h-2.5 w-2.5" />
                                      ) : (
                                        <Clock className="h-2.5 w-2.5" />
                                      )}
                                      {lead.notification.status}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 max-w-[210px]">
                                <p className="line-clamp-2 text-slate-700">
                                  {lead.description}
                                </p>
                              </td>
                              <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap text-[11px] text-slate-500">
                                {formatDateTime(lead.receivedAt)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Per-card footer showing filtered count */}
                <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-4 py-2 text-[11px] text-slate-500">
                  <span>
                    Showing {provider.leads.length} of{" "}
                    {provider.filteredLeadsCount} matching lead(s)
                  </span>
                  <span className="tabular-nums">
                    Page {provider.pagination.page} /{" "}
                    {provider.pagination.totalPages}
                  </span>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
