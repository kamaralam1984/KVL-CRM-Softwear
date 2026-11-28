import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Simulate a server action invoked from a browser: Next.js sets the `Next-Action` header.
const state: { headers: Record<string, string>; cookies: Record<string, string> } = { headers: {}, cookies: {} };
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => state.headers[k.toLowerCase()] ?? null }),
  cookies: async () => ({ get: (k: string) => (k in state.cookies ? { value: state.cookies[k] } : undefined) }),
}));

import { assertCan, requirePermission } from "./requireAction";
import { makeDemoToken } from "./demoToken";
import { SESSION_COOKIE } from "./sessionCookie";

describe("assertCan — server action called from a browser", () => {
  beforeEach(() => {
    state.headers = { "next-action": "abc123" };
    state.cookies = {};
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("denies an anonymous call when a database is configured (the old soft-mode hole)", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/x");
    expect(await assertCan(undefined, "leads", "read")).toBe(false);
    await expect(requirePermission("leads", "read")).rejects.toThrow("Unauthorized");
  });

  it("stays permissive in demo mode (no database, nothing stored)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(await assertCan(undefined, "leads", "read")).toBe(true);
  });

  it("authorizes from the session cookie when no token argument is passed", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AUTH_JWT_SECRET", "");
    state.cookies[SESSION_COOKIE] = makeDemoToken("u1", "Viewer");
    expect(await assertCan(undefined, "leads", "read")).toBe(true);
    expect(await assertCan(undefined, "developers", "create")).toBe(false);
  });

  it("rejects a self-made demo token once a database exists", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/x");
    vi.stubEnv("AUTH_JWT_SECRET", "");
    expect(await assertCan(makeDemoToken("attacker", "Super Admin"), "leads", "read")).toBe(false);
  });

  it("allows a direct server-side call (no Next-Action header) — the calling route authorizes", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/x");
    state.headers = {};
    expect(await assertCan(undefined, "leads", "read")).toBe(true);
  });
});
