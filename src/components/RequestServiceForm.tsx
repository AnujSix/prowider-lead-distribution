"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  MailCheck,
  MailWarning,
  Send,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface ServiceOption {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  requiredCount: number;
  mandatoryProviders: string[];
  rotationProviders: string[];
}

interface SubmissionResult {
  ok: boolean;
  code: string;
  message: string;
  lead?: {
    id: number;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    status: string;
    pendingReason: string | null;
  };
  assignments?: Array<{
    providerId: number;
    providerName: string;
    allocationType: "MANDATORY" | "ROTATION";
  }>;
  notifications?: Array<{
    providerName: string;
    status: string;
    error?: string | null;
  }>;
}

export function RequestServiceForm({
  services,
}: {
  services: ServiceOption[];
}) {
  const [customerName, setCustomerName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [city, setCity] = useState("");
  const [serviceId, setServiceId] = useState<string>("");
  const [description, setDescription] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [httpError, setHttpError] = useState<string | null>(null);

  const selectedService = services.find((s) => String(s.id) === serviceId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setResult(null);
    setHttpError(null);

    // Lightweight client validation (authoritative validation runs server-side + DB level!)
    const errors: Record<string, string> = {};
    if (customerName.trim().length < 2) {
      errors.customerName = "Customer name must be at least 2 characters.";
    }
    const digits = mobileNumber.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) {
      errors.mobileNumber = "Enter a valid mobile number (10–15 digits).";
    }
    if (city.trim().length < 2) {
      errors.city = "City must be at least 2 characters.";
    }
    if (!serviceId) {
      errors.serviceId = "Please select a service type.";
    }
    if (description.trim().length < 10) {
      errors.description = "Please enter at least 10 characters.";
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: customerName.trim(),
          mobileNumber: mobileNumber.trim(),
          city: city.trim(),
          serviceId: Number(serviceId),
          description: description.trim(),
        }),
      });

      const data = await response.json();

      if (response.status === 400) {
        setFieldErrors(data.fieldErrors ?? {});
        setHttpError(data.error ?? "Please fix the highlighted fields.");
        return;
      }

      if (response.status === 409) {
        setResult({
          ok: false,
          code: "DUPLICATE_LEAD",
          message:
            data.message ??
            "This mobile number has already submitted an enquiry for the selected service.",
        });
        return;
      }

      if (!response.ok) {
        setHttpError(data.error ?? "Submission failed. Please try again.");
        return;
      }

      setResult(data as SubmissionResult);
      // Clear form on successful save (allocated or pending allocation)
      setCustomerName("");
      setCity("");
      setServiceId("");
      setDescription("");
      // Keep mobileNumber intentionally cleared? Clearing gives clean fresh form.
      setMobileNumber("");
    } catch {
      setHttpError("Network error. Please check your connection and retry.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          {/* Customer Name */}
          <div>
            <label
              htmlFor="customerName"
              className="block text-sm font-semibold text-slate-800"
            >
              Customer Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="customerName"
              name="customerName"
              type="text"
              autoComplete="name"
              placeholder="e.g. Aarav Sharma"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className={cn(
                "mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:ring-2",
                fieldErrors.customerName
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-200"
                  : "border-slate-300 focus:border-slate-900 focus:ring-slate-200"
              )}
            />
            {fieldErrors.customerName && (
              <p className="mt-1 text-xs font-medium text-rose-600">
                {fieldErrors.customerName}
              </p>
            )}
          </div>

          {/* Mobile Number */}
          <div>
            <label
              htmlFor="mobileNumber"
              className="block text-sm font-semibold text-slate-800"
            >
              Mobile Number <span className="text-rose-500">*</span>
            </label>
            <input
              id="mobileNumber"
              name="mobileNumber"
              type="tel"
              autoComplete="tel"
              placeholder="e.g. 9999999999"
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              className={cn(
                "mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:ring-2",
                fieldErrors.mobileNumber
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-200"
                  : "border-slate-300 focus:border-slate-900 focus:ring-slate-200"
              )}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Same number can request different services, but not the same
              service twice.
            </p>
            {fieldErrors.mobileNumber && (
              <p className="mt-1 text-xs font-medium text-rose-600">
                {fieldErrors.mobileNumber}
              </p>
            )}
          </div>

          {/* City */}
          <div>
            <label
              htmlFor="city"
              className="block text-sm font-semibold text-slate-800"
            >
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="city"
              name="city"
              type="text"
              autoComplete="address-level2"
              placeholder="e.g. Bengaluru"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={cn(
                "mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:ring-2",
                fieldErrors.city
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-200"
                  : "border-slate-300 focus:border-slate-900 focus:ring-slate-200"
              )}
            />
            {fieldErrors.city && (
              <p className="mt-1 text-xs font-medium text-rose-600">
                {fieldErrors.city}
              </p>
            )}
          </div>

          {/* Service Type */}
          <div>
            <label
              htmlFor="serviceId"
              className="block text-sm font-semibold text-slate-800"
            >
              Service Type <span className="text-rose-500">*</span>
            </label>
            <select
              id="serviceId"
              name="serviceId"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className={cn(
                "mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:ring-2",
                fieldErrors.serviceId
                  ? "border-rose-400 focus:border-rose-500 focus:ring-rose-200"
                  : "border-slate-300 focus:border-slate-900 focus:ring-slate-200"
              )}
            >
              <option value="">Select a service...</option>
              {services.map((svc) => (
                <option key={svc.id} value={String(svc.id)}>
                  {svc.name}
                </option>
              ))}
            </select>
            {selectedService && (
              <p className="mt-1 text-[11px] text-indigo-600">
                Mandatory: {selectedService.mandatoryProviders.join(", ")} •
                Rotation: {selectedService.rotationProviders.join(", ")}
              </p>
            )}
            {fieldErrors.serviceId && (
              <p className="mt-1 text-xs font-medium text-rose-600">
                {fieldErrors.serviceId}
              </p>
            )}
          </div>
        </div>

        {/* Description */}
        <div className="mt-5">
          <label
            htmlFor="description"
            className="block text-sm font-semibold text-slate-800"
          >
            Description of the Requirement{" "}
            <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="description"
            name="description"
            rows={4}
            placeholder="Describe what you need, expected timeline, and any specific requirements..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={cn(
              "mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:ring-2",
              fieldErrors.description
                ? "border-rose-400 focus:border-rose-500 focus:ring-rose-200"
                : "border-slate-300 focus:border-slate-900 focus:ring-slate-200"
            )}
          />
          {fieldErrors.description && (
            <p className="mt-1 text-xs font-medium text-rose-600">
              {fieldErrors.description}
            </p>
          )}
        </div>

        {httpError && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{httpError}</span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Your enquiry is saved atomically in PostgreSQL and instantly routed
            to 3 eligible providers.
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting &amp; Distributing...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Enquiry
              </>
            )}
          </button>
        </div>
      </form>

      {/* Result Banner */}
      {result && result.code === "ALLOCATED" && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-xs">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
            <div className="flex-1">
              <h3 className="text-base font-bold text-emerald-900">
                Enquiry Submitted &amp; Distributed Automatically
              </h3>
              <p className="mt-1 text-sm text-emerald-800">{result.message}</p>

              {result.assignments && result.assignments.length > 0 && (
                <div className="mt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                    Assigned Providers (Lead #{result.lead?.id} •{" "}
                    {result.lead?.serviceName})
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {result.assignments.map((a) => (
                      <span
                        key={a.providerId}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-xs ring-1 ring-emerald-200"
                      >
                        {a.providerName}
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                            a.allocationType === "MANDATORY"
                              ? "bg-indigo-100 text-indigo-700"
                              : "bg-emerald-100 text-emerald-700"
                          )}
                        >
                          {a.allocationType}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {result.notifications && result.notifications.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {result.notifications.map((n, idx) => (
                    <span
                      key={idx}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium",
                        n.status === "SENT"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-900"
                      )}
                    >
                      {n.status === "SENT" ? (
                        <MailCheck className="h-3.5 w-3.5" />
                      ) : (
                        <MailWarning className="h-3.5 w-3.5" />
                      )}
                      {n.providerName}: {n.status}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-4">
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 underline underline-offset-4 hover:text-emerald-950"
                >
                  View live on Provider Dashboard
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {result && result.code === "PENDING_ALLOCATION" && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 shadow-xs">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
            <div>
              <h3 className="text-base font-bold text-amber-900">
                Enquiry Saved — Pending Allocation
              </h3>
              <p className="mt-1 text-sm text-amber-800">{result.message}</p>
              <p className="mt-2 text-xs text-amber-700">
                No allocation rule was violated and zero partial assignments were
                created. Once the provider is reactivated or quota is reset, an
                admin can retry allocation from <strong>/test-tools</strong>.
              </p>
            </div>
          </div>
        </div>
      )}

      {result && result.code === "DUPLICATE_LEAD" && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 shadow-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-rose-600" />
            <div>
              <h3 className="text-base font-bold text-rose-900">
                Duplicate Enquiry Blocked (HTTP 409)
              </h3>
              <p className="mt-1 text-sm text-rose-800">{result.message}</p>
              <p className="mt-2 text-xs text-rose-700">
                Enforced at the PostgreSQL level via{" "}
                <code className="rounded bg-rose-100 px-1 py-0.5 font-mono">
                  UNIQUE (mobile_number, service_id)
                </code>
                .
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
