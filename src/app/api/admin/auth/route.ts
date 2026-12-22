import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  isAdminKeyConfigured,
  isRequestAdminAuthorized,
  verifyAdminKey,
} from "@/lib/auth";
import { adminLoginSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return NextResponse.json({
    authorized: isRequestAdminAuthorized(request),
    configured: isAdminKeyConfigured(),
  });
}

export async function POST(request: NextRequest) {
  if (!isAdminKeyConfigured()) {
    return NextResponse.json(
      {
        error:
          "TEST_ADMIN_KEY is not configured in server environment variables.",
      },
      { status: 500 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = adminLoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter the reviewer admin key." },
      { status: 400 }
    );
  }

  if (!verifyAdminKey(parsed.data.adminKey)) {
    return NextResponse.json(
      { error: "Invalid admin key. Access denied." },
      { status: 401 }
    );
  }

  const token = createAdminSessionToken();
  const response = NextResponse.json({
    authorized: true,
    message: "Test Tools unlocked for this session.",
  });

  response.cookies.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });

  return response;
}

export async function DELETE() {
  const response = NextResponse.json({
    authorized: false,
    message: "Signed out of Test Tools.",
  });
  response.cookies.set(ADMIN_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
