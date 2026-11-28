// One-time OAuth `state` values bound to the browser that started the flow.
//
// The integration connect flows (Razorpay, Google Business) used a fixed state string,
// so anyone could complete a callback with their own authorization code and link *their*
// payment/business account into the workspace (OAuth CSRF). Now the state is random,
// stored in an httpOnly cookie when an authorized user starts the flow, and must match —
// once — when the provider redirects back.
//
// Server-only helper (no "use server": these must not be callable as server actions).

import { cookies } from "next/headers";
import { randomBytes, timingSafeEqual } from "crypto";

const TTL_SECONDS = 10 * 60;
const cookieName = (provider: string) => `oauth_state_${provider.replace(/[^a-z0-9_]/gi, "")}`;

export async function issueOAuthState(provider: string): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  const jar = await cookies();
  jar.set(cookieName(provider), state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // sent on the provider's top-level redirect back to us
    path: "/",
    maxAge: TTL_SECONDS,
  });
  return state;
}

/** True only if `state` matches the cookie issued for this provider; the cookie is cleared either way. */
export async function consumeOAuthState(provider: string, state: string | null | undefined): Promise<boolean> {
  const jar = await cookies();
  const expected = jar.get(cookieName(provider))?.value;
  jar.delete(cookieName(provider));
  if (!expected || !state) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(state);
  return a.length === b.length && timingSafeEqual(a, b);
}
