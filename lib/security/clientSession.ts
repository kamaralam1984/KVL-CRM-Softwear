"use client";
// Phase 18 — Server-Side Auth & RBAC Enforcement.
// Section components are rendered with no props (see app/page.tsx's
// `<Section />`), so there's no `user` passed down to thread an access token
// through. Instead, read the token components/crm/Auth.tsx already persists
// onto `crm_user` in localStorage (same key app/page.tsx's session-restore
// effect already reads) — one shared helper any section can call before
// invoking a server action that accepts an optional trailing `accessToken`.

export function getAccessToken(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem("crm_user");
    if (!raw) return undefined;
    const user = JSON.parse(raw) as { accessToken?: unknown };
    return typeof user?.accessToken === "string" ? user.accessToken : undefined;
  } catch {
    return undefined;
  }
}

export function getCurrentUserName(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem("crm_user");
    if (!raw) return undefined;
    const user = JSON.parse(raw) as { name?: unknown };
    return typeof user?.name === "string" ? user.name : undefined;
  } catch {
    return undefined;
  }
}

/** Name / email / role of the signed-in user, from the persisted `crm_user` session. */
export function getCurrentUserProfile(): { name: string; email: string; role: string } {
  const empty = { name: "", email: "", role: "" };
  if (typeof window === "undefined") return empty;
  try {
    const raw = localStorage.getItem("crm_user");
    if (!raw) return empty;
    const u = JSON.parse(raw) as { name?: unknown; email?: unknown; role?: unknown };
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    return { name: str(u?.name), email: str(u?.email), role: str(u?.role) };
  } catch {
    return empty;
  }
}

/** `Authorization` header carrying the signed-in user's session token, for dashboard → API calls. */
export function authHeaders(): Record<string, string> {
  const token = getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
