/**
 * Shared formatting, normalization, and period helpers.
 */

export function getCurrentQuotaPeriod(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

/**
 * Normalizes a mobile number to a canonical digit string so inputs like
 * "99999 99999", "+91-9999999999", and "9999999999" all collide cleanly
 * against the PostgreSQL UNIQUE (mobile_number, service_id) constraint.
 */
export function normalizeMobileNumber(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  // Strip common leading country code for 12-digit Indian mobile numbers (91XXXXXXXXXX)
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  }
  // Strip leading 0091XXXXXXXXXX
  if (digits.length === 14 && digits.startsWith("0091")) {
    digits = digits.slice(4);
  }
  // Strip single leading trunk 0 on 11-digit numbers (0XXXXXXXXXX)
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return digits;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(d);
}

export function formatCurrency(amountCents: number, currency = "INR"): string {
  const amount = amountCents / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function isPrismaError(
  error: unknown,
  code?: string
): error is { code: string; meta?: Record<string, unknown>; message: string } {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const errCode = (error as { code: unknown }).code;
  if (typeof errCode !== "string") return false;
  return code ? errCode === code : true;
}

export function sanitizeCsvOrText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}
