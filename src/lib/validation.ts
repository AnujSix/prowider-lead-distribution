import { z } from "zod";
import { normalizeMobileNumber } from "./utils";

export const createLeadSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(120, "Customer name is too long."),
  mobileNumber: z
    .string()
    .trim()
    .transform(normalizeMobileNumber)
    .refine(
      (val) => /^\d{10,15}$/.test(val),
      "Enter a valid mobile number (10 to 15 digits)."
    ),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(80, "City name is too long."),
  serviceId: z.coerce
    .number({ invalid_type_error: "Please select a service type." })
    .int()
    .positive("Please select a service type."),
  description: z
    .string()
    .trim()
    .min(10, "Please describe your requirement (at least 10 characters).")
    .max(1500, "Description must be under 1500 characters."),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const subscribeSchema = z.object({
  providerId: z.coerce.number().int().positive("Valid providerId is required."),
  planName: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .optional()
    .default("Monthly Lead Quota (10 Leads)"),
  amountCents: z.coerce
    .number()
    .int()
    .positive()
    .max(100_000_000)
    .optional()
    .default(99900), // ₹999
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .length(3)
    .optional()
    .default("INR"),
});

export const webhookPayloadSchema = z.object({
  eventId: z
    .string()
    .trim()
    .min(4, "eventId is required.")
    .max(128, "eventId is too long."),
  eventType: z
    .enum(["payment.succeeded", "payment.failed"])
    .default("payment.succeeded"),
  orderId: z
    .string()
    .trim()
    .min(4, "orderId is required.")
    .max(128, "orderId is too long."),
  providerId: z.coerce.number().int().positive().optional(),
  amountCents: z.coerce.number().int().positive().optional(),
  currency: z.string().trim().length(3).optional(),
  failureReason: z.string().trim().max(500).optional(),
  timestamp: z.string().optional(),
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

export const retryNotificationSchema = z.object({
  notificationId: z.coerce.number().int().positive().optional(),
  retryAll: z.boolean().optional(),
});

export const toggleProviderSchema = z.object({
  providerId: z.coerce.number().int().positive(),
  isActive: z.boolean(),
});

export const adminLoginSchema = z.object({
  adminKey: z.string().min(1, "Admin key is required."),
});

export const simulateBulkLeadsSchema = z.object({
  count: z.coerce.number().int().min(1).max(25),
  mode: z
    .enum(["mixed", "service-1", "service-2", "service-3", "duplicate-race"])
    .optional()
    .default("mixed"),
  simulateNotificationFailure: z.boolean().optional().default(false),
});

export const simulateWebhookSchema = z.object({
  scenario: z.enum([
    "payment_succeeded",
    "payment_failed",
    "duplicate_last_event",
    "invalid_signature",
  ]),
  providerId: z.coerce.number().int().positive().optional(),
  orderId: z.string().trim().min(4).optional(),
  eventId: z.string().trim().min(4).optional(),
});
