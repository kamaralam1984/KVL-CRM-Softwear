// Shared authorization for API routes that can be called by a cron job (shared secret)
// and/or by a signed-in user from the dashboard (session bearer token).
//
// Replaces the old per-route "only enforced if the secret env var is set" guards, which
// left routes (paid voice calls, campaigns, business metrics…) open to the internet on any
// deployment that hadn't set the variable, and — once it was set — locked the dashboard's
// own buttons out because a browser can't hold the secret.
//
// Rules, in order:
//   1. `Authorization: Bearer <secret>` matching any configured secret env var → allowed.
//   2. If `resource` is given: a valid session token whose role may perform `action` on it
//      → allowed (403 when the role lacks the permission).
//   3. No secret configured, NODE_ENV !== "production" and no database → allowed (local demo).
//   4. Otherwise → 401.

import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { requireAuth, type Session } from "./session";
import { can, type Action } from "./rbac";

export interface ApiGuardOptions {
  /** Env var names holding accepted shared secrets, in priority order (e.g. ["VOICE_API_SECRET", "CRON_SECRET"]). */
  secrets: string[];
  /** RBAC resource a signed-in user needs; omit for cron-only routes. */
  resource?: string;
  action?: Action;
}

export type ApiGuardResult =
  | { ok: true; via: "secret" | "session" | "dev"; session?: Session }
  | { ok: false; response: NextResponse };

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function guardApiRequest(
  req: { headers: { get(name: string): string | null } },
  opts: ApiGuardOptions,
): Promise<ApiGuardResult> {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const secrets = opts.secrets.map((n) => process.env[n]).filter((v): v is string => Boolean(v));

  if (token && secrets.some((s) => safeEqual(token, s))) return { ok: true, via: "secret" };

  if (opts.resource && token) {
    const session = await requireAuth(token);
    if (session) {
      if (can(session.role, opts.resource, opts.action ?? "read")) return { ok: true, via: "session", session };
      return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
    }
  }

  // Open only for local development without a database (nothing real to protect).
  if (secrets.length === 0 && process.env.NODE_ENV !== "production" && !process.env.DATABASE_URL) return { ok: true, via: "dev" };

  return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
}
