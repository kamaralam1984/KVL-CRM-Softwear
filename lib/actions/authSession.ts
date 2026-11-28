"use server";
// Mirrors the client's session token into an httpOnly cookie (or clears it on sign-out).
// Only a token that validates is stored, so the cookie never grants more than the token did.

import { cookies } from "next/headers";
import { requireAuth } from "@/lib/security/session";
import { SESSION_COOKIE } from "@/lib/security/sessionCookie";
import { SESSION_TTL_SEC } from "@/lib/auth/jwt";

export async function syncSessionCookie(token: string | null): Promise<boolean> {
  const jar = await cookies();
  if (!token || typeof token !== "string" || token.length > 4096) {
    jar.delete(SESSION_COOKIE);
    return !token;
  }
  const session = await requireAuth(token);
  if (!session) {
    jar.delete(SESSION_COOKIE);
    return false;
  }
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
  return true;
}
