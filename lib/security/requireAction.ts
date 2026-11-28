// Server-side authorization for server actions and routes: requireAuth() + rbac.can().
//
// Every exported server action is a public HTTP endpoint. Next.js only executes one from
// outside when the request carries a `Next-Action` header, so:
//   • a call WITH that header came from a browser → it must present a valid session
//     (explicit `accessToken` argument, or the httpOnly session cookie);
//   • a call WITHOUT it is server code invoking the function directly (cron route, webhook,
//     page render) → the calling route/page performs its own authorization.
// Demo mode (no DATABASE_URL) has no stored data to protect, so it stays permissive.
//
// This replaces the old "soft mode", where any call without a token — including anonymous
// calls from the internet — was allowed.

import { headers, cookies } from "next/headers";
import { can, type Action, type Resource } from "./rbac";
import { requireAuth } from "./session";
import { SESSION_COOKIE } from "./sessionCookie";

async function requestContext(): Promise<{ browserAction: boolean; cookieToken?: string } | null> {
  try {
    const h = await headers();
    const c = await cookies();
    return { browserAction: Boolean(h.get("next-action")), cookieToken: c.get(SESSION_COOKIE)?.value };
  } catch {
    return null; // outside a request (scripts, unit tests)
  }
}

export async function assertCan(
  accessToken: string | undefined,
  resource: Resource | string,
  action: Action,
): Promise<boolean> {
  const ctx = await requestContext();
  const token = accessToken || ctx?.cookieToken;

  if (!token) {
    if (!ctx?.browserAction) return true; // direct server-side call; the caller authorizes
    if (!process.env.DATABASE_URL) return true; // demo mode: nothing stored to protect
    console.error(`[security] rbac: unauthenticated ${resource}:${action} call, denying`);
    return false;
  }

  const session = await requireAuth(token);
  if (!session) {
    console.error(`[security] rbac: token failed validation for ${resource}:${action}, denying`);
    return false;
  }

  const allowed = can(session.role, resource, action);
  if (!allowed) {
    console.error(`[security] rbac: role "${session.role}" denied ${action} on ${resource} (user ${session.userId})`);
  }
  return allowed;
}

/** The calling user's session (explicit token or session cookie), or null. */
export async function currentSession(accessToken?: string) {
  const token = accessToken || (await requestContext())?.cookieToken;
  return token ? requireAuth(token) : null;
}

/** Throws "Unauthorized" unless the caller may perform `action` on `resource` (see assertCan). */
export async function requirePermission(resource: Resource | string, action: Action, accessToken?: string): Promise<void> {
  if (!(await assertCan(accessToken, resource, action))) throw new Error("Unauthorized");
}

// Phase 40 gap-check — assertCan's soft-mode (missing token ⇒ allow) is a
// deliberate Phase 18 incremental-rollout choice for ordinary CRUD, but it's
// the wrong default for a resource whose actions mint or read standing
// credentials (API keys, webhook signing secrets) rather than just editing a
// CRM record — those grant durable programmatic access, a materially higher
// consequence than one row. assertCanStrict denies outright when no token is
// presented instead of soft-allowing, and otherwise defers to the exact same
// requireAuth()+can() check as assertCan. Used only by lib/actions/{apiKeys,
// webhooks}.ts — every other action keeps assertCan's existing soft mode.
export async function assertCanStrict(
  accessToken: string | undefined,
  resource: Resource | string,
  action: Action,
): Promise<boolean> {
  const token = accessToken || (await requestContext())?.cookieToken;
  if (!token) {
    console.error(`[security] rbac: no token supplied for high-sensitivity ${resource}:${action}, denying`);
    return false;
  }
  return assertCan(token, resource, action);
}
