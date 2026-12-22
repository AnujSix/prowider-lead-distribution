import crypto from "crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";

export const ADMIN_SESSION_COOKIE = "prowider_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

function getAdminKey(): string | null {
  const key = process.env.TEST_ADMIN_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function getSessionSecret(): string | null {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  const key = getAdminKey();
  if (!key) return null;
  return crypto
    .createHash("sha256")
    .update(`prowider-session:${key}`)
    .digest("hex");
}

function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminKey(candidateKey: string): boolean {
  const expected = getAdminKey();
  if (!expected) return false;
  return timingSafeEqualsString(candidateKey.trim(), expected);
}

export function createAdminSessionToken(): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("TEST_ADMIN_KEY is not configured on the server.");
  }
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = crypto.randomBytes(12).toString("hex");
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const secret = getSessionSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresStr, nonce, providedSig] = parts;
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const payload = `${expiresStr}.${nonce}`;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
  return timingSafeEqualsString(providedSig, expectedSig);
}

export function isRequestAdminAuthorized(request: NextRequest): boolean {
  const headerKey = request.headers.get("x-admin-key");
  if (headerKey && verifyAdminKey(headerKey)) {
    return true;
  }
  const cookieToken = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  return verifyAdminSessionToken(cookieToken);
}

export async function isServerAdminAuthorized(): Promise<boolean> {
  const cookieStore = await cookies();
  const cookieToken = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  return verifyAdminSessionToken(cookieToken);
}

export function isAdminKeyConfigured(): boolean {
  return Boolean(getAdminKey());
}
