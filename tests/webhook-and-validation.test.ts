import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeMobileNumber } from "../src/lib/utils";
import { createLeadSchema } from "../src/lib/validation";
import {
  computeWebhookSignature,
  verifyWebhookSignature,
} from "../src/lib/webhook-security";
import {
  createAdminSessionToken,
  verifyAdminKey,
  verifyAdminSessionToken,
} from "../src/lib/auth";

describe("Normalization & Validation", () => {
  it("normalizes common mobile number formats to canonical digits", () => {
    assert.equal(normalizeMobileNumber("9999999999"), "9999999999");
    assert.equal(normalizeMobileNumber("99999 99999"), "9999999999");
    assert.equal(normalizeMobileNumber("+91-99999-99999"), "9999999999");
    assert.equal(normalizeMobileNumber("00919999999999"), "9999999999");
    assert.equal(normalizeMobileNumber("09999999999"), "9999999999");
  });

  it("validates enquiry payload strictly with Zod", () => {
    const ok = createLeadSchema.safeParse({
      customerName: "Aarav Sharma",
      mobileNumber: "+91 98765 43210",
      city: "Mumbai",
      serviceId: 1,
      description: "Need full website redesign and lead funnel setup.",
    });
    assert.equal(ok.success, true);
    if (ok.success) {
      assert.equal(ok.data.mobileNumber, "9876543210");
    }

    const bad = createLeadSchema.safeParse({
      customerName: "A",
      mobileNumber: "123",
      city: "",
      serviceId: "",
      description: "short",
    });
    assert.equal(bad.success, false);
  });
});

describe("Webhook HMAC-SHA256 Security", () => {
  const secret = "test-webhook-secret-key-with-plenty-of-entropy-12345";
  const body = JSON.stringify({
    eventId: "evt_test_001",
    eventType: "payment.succeeded",
    orderId: "ord_test_001",
    amountCents: 99900,
  });

  it("accepts valid HMAC-SHA256 signature with fresh timestamp", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = computeWebhookSignature(body, secret, ts);
    const check = verifyWebhookSignature({
      rawBody: body,
      signatureHeader: sig,
      timestampHeader: ts,
      secret,
    });
    assert.equal(check.valid, true);
  });

  it("rejects tampered body, wrong secret, missing header, and stale timestamp", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const validSig = computeWebhookSignature(body, secret, ts);

    assert.equal(
      verifyWebhookSignature({
        rawBody: body + " ",
        signatureHeader: validSig,
        timestampHeader: ts,
        secret,
      }).valid,
      false
    );

    assert.equal(
      verifyWebhookSignature({
        rawBody: body,
        signatureHeader: validSig,
        timestampHeader: ts,
        secret: "completely-different-secret-value-999999",
      }).valid,
      false
    );

    assert.equal(
      verifyWebhookSignature({
        rawBody: body,
        signatureHeader: null,
        secret,
      }).valid,
      false
    );

    const staleTs = String(Math.floor(Date.now() / 1000) - 600);
    const staleSig = computeWebhookSignature(body, secret, staleTs);
    const staleCheck = verifyWebhookSignature({
      rawBody: body,
      signatureHeader: staleSig,
      timestampHeader: staleTs,
      secret,
    });
    assert.equal(staleCheck.valid, false);
    assert.match(staleCheck.reason ?? "", /replay window/i);
  });
});

describe("Protected Test Tools Auth", () => {
  it("verifies admin key and signs tamper-proof session tokens", () => {
    process.env.TEST_ADMIN_KEY = "super-secret-reviewer-key";
    process.env.SESSION_SECRET = "session-signing-secret-abcdef123456";

    assert.equal(verifyAdminKey("super-secret-reviewer-key"), true);
    assert.equal(verifyAdminKey("wrong-key"), false);

    const token = createAdminSessionToken();
    assert.equal(verifyAdminSessionToken(token), true);
    assert.equal(verifyAdminSessionToken(token + "x"), false);
    assert.equal(verifyAdminSessionToken(undefined), false);
  });
});
