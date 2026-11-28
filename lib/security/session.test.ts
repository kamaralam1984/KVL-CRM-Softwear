import { afterEach, describe, expect, it, vi } from "vitest";
import { requireAuth } from "./session";
import { makeDemoToken } from "./demoToken";

describe("requireAuth — demo tokens", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("accepts a demo token only in demo mode (no database/auth configured)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AUTH_JWT_SECRET", "");
    const s = await requireAuth(makeDemoToken("u1", "Admin"));
    expect(s).toEqual({ userId: "u1", role: "Admin", demo: true });
  });

  it("rejects a self-asserted demo token once real auth is configured", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:pass@localhost:5432/none");
    vi.stubEnv("AUTH_JWT_SECRET", "x".repeat(32));
    expect(await requireAuth(makeDemoToken("attacker", "Super Admin"))).toBeNull();
  });

  it("returns null without a token", async () => {
    expect(await requireAuth(undefined)).toBeNull();
  });
});
