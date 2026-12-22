import Link from "next/link";
import {
  ArrowRight,
  Database,
  LayoutDashboard,
  Lock,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";

const ALLOCATION_MATRIX = [
  {
    service: "Service 1",
    mandatory: "Provider 1",
    rotation: "Providers 2, 3, 4 (pick 2)",
    quota: "10 leads / month per provider",
  },
  {
    service: "Service 2",
    mandatory: "Provider 5",
    rotation: "Providers 6, 7, 8 (pick 2)",
    quota: "10 leads / month per provider",
  },
  {
    service: "Service 3",
    mandatory: "Providers 1 & 4",
    rotation: "Providers 2, 3, 5, 6, 7, 8 (pick 1)",
    quota: "10 leads / month per provider",
  },
];

const HIGHLIGHTS = [
  {
    icon: Lock,
    title: "Deadlock-Free Concurrency",
    desc: "PostgreSQL transactions lock eligible providers in ascending ID order (`FOR UPDATE`) and serialize per-service rotation cursors.",
  },
  {
    icon: Database,
    title: "DB-Level Integrity",
    desc: "UNIQUE `(mobile_number, service_id)`, UNIQUE `(lead_id, provider_id)`, UNIQUE `event_id`, and CHECK constraints guard quota limits.",
  },
  {
    icon: Radio,
    title: "Real-Time Live Dashboard",
    desc: "Hybrid SSE stream with in-process events plus PostgreSQL state fingerprint polling works across serverless instances.",
  },
  {
    icon: RefreshCw,
    title: "Resilient Recovery",
    desc: "Notifications dispatch outside the lead transaction so email failures never lose or duplicate lead assignments.",
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Hero */}
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-10">
        <div className="max-w-3xl">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            PostgreSQL • Prisma • Next.js App Router
          </span>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Automated Lead Generation &amp; Fair Distribution Platform
          </h1>
          <p className="mt-3 text-base leading-relaxed text-slate-600">
            Submit customer enquiries, automatically route each lead to{" "}
            <strong className="font-semibold text-slate-900">
              exactly three eligible providers
            </strong>{" "}
            with persistent round-robin fairness, monitor all eight providers in
            real time, and verify HMAC-signed payment webhooks with zero
            duplicates.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/request-service"
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
            >
              <Send className="h-4 w-4" />
              Submit Enquiry
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <LayoutDashboard className="h-4 w-4" />
              Open Provider Dashboard
            </Link>
            <Link
              href="/test-tools"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <ShieldCheck className="h-4 w-4" />
              Protected Test Tools
            </Link>
          </div>
        </div>
      </div>

      {/* Allocation Matrix */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Persistent Lead Allocation Rules
            </h2>
            <p className="text-sm text-slate-500">
              Stored in PostgreSQL with a persistent round-robin cursor that
              survives server restarts.
            </p>
          </div>
          <span className="inline-flex w-fit items-center rounded-lg bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            Exact 3 providers per lead • All-or-nothing
          </span>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-3 pr-4">Service</th>
                <th className="py-3 px-4">Mandatory Providers</th>
                <th className="py-3 px-4">Rotation Pool</th>
                <th className="py-3 pl-4">Monthly Quota</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ALLOCATION_MATRIX.map((row) => (
                <tr key={row.service} className="hover:bg-slate-50/70">
                  <td className="py-3.5 pr-4 font-semibold text-slate-900">
                    {row.service}
                  </td>
                  <td className="py-3.5 px-4">
                    <span className="inline-flex rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
                      {row.mandatory}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-slate-700">{row.rotation}</td>
                  <td className="py-3.5 pl-4 text-slate-600">{row.quota}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-slate-500">
          If any mandatory provider is inactive or has exhausted their monthly
          quota (10/10), the lead is saved as{" "}
          <span className="font-semibold text-amber-700">
            PENDING_ALLOCATION
          </span>{" "}
          with the exact reason recorded — rules are never silently violated.
        </p>
      </section>

      {/* Architecture Highlights */}
      <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {HIGHLIGHTS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="mt-3.5 text-sm font-bold text-slate-900">
                {item.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {item.desc}
              </p>
            </div>
          );
        })}
      </section>
    </div>
  );
}
