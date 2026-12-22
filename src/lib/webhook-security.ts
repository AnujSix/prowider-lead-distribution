import crypto from "crypto";

const DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS = 300; // 5 minutes

export function getWebhookSecret(): string {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      "WEBHOOK_SECRET is missing or too short (minimum 16 characters). Configure it in your environment."
    );
  }
  return secret.trim();
}

/**
 * Computes HMAC-SHA256 hex digest over the raw JSON request body.
 * If a timestamp is supplied, it is domain-separated as `${timestamp}.${rawBody}`.
 */
export function computeWebhookSignature(
  rawBody: string,
  secret: string,
  timestamp?: string | null
): string {
  const payload = timestamp ? `${timestamp}.${rawBody}` : rawBody;
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * Timing-safe verification of incoming webhook signature.
 */
export function verifyWebhookSignature(options: {
  rawBody: string;
  signatureHeader: string | null;
  timestampHeader?: string | null;
  secret?: string;
}): { valid: boolean; reason?: string } {
  const { rawBody, signatureHeader, timestampHeader } = options;

  if (!signatureHeader || signatureHeader.trim().length === 0) {
    return { valid: false, reason: "Missing x-webhook-signature header." };
  }

  const secret = options.secret ?? getWebhookSecret();

  // Optional replay-window protection when x-webhook-timestamp header is sent
  let normalizedTimestamp: string | null = null;
  if (timestampHeader && timestampHeader.trim().length > 0) {
    const parsedTs = Number(timestampHeader.trim());
    if (!Number.isFinite(parsedTs)) {
      return { valid: false, reason: "Invalid x-webhook-timestamp header." };
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSeconds - parsedTs) > DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS) {
      return {
        valid: false,
        reason: "Webhook timestamp outside allowed 5-minute replay window.",
      };
    }
    normalizedTimestamp = timestampHeader.trim();
  }

  // Accept optional "sha256=" prefix gracefully
  const providedHex = signatureHeader
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return {
      valid: false,
      reason: "Malformed signature format (expected 64-char hex HMAC-SHA256).",
    };
  }

  const expectedHex = computeWebhookSignature(
    rawBody,
    secret,
    normalizedTimestamp
  );

  const a = Buffer.from(providedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "Invalid HMAC-SHA256 webhook signature." };
  }

  return { valid: true };
}

export function generateOrderId(): string {
  return `ord_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
}

export function generateEventId(): string {
  return `evt_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
}
