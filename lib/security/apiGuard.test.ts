import { afterEach, describe, expect, it, vi } from "vitest";
import { guardApiRequest } from "./apiGuard";
import { makeDemoToken } from "./demoToken";

const req = (authorization?: string) => ({
  headers: { get: (n: string) => (n.toLowerCase() === "authorization" ? authorization ?? null : null) },
});

describe("guardApiRequest", () => {
  it("is closed in local development once a real database is connected", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/x");
    vi.stubEnv("TEST_ROUTE_SECRET", "");
    const g = await guardApiRequest(req(), { secrets: ["TEST_ROUTE_SECRET"] });
    expect(g.ok).toBe(false);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("accepts the configured shared secret", async () => {
    vi.stubEnv("TEST_ROUTE_SECRET", "s3cret-value");
    const g = await guardApiRequest(req("Bearer s3cret-value"), { secrets: ["TEST_ROUTE_SECRET"] });
    expect(g.ok && g.via).toBe("secret");
  });

  it("rejects a wrong secret", async () => {
    vi.stubEnv("TEST_ROUTE_SECRET", "s3cret-value");
    const g = await guardApiRequest(req("Bearer nope"), { secrets: ["TEST_ROUTE_SECRET"] });
    expect(g.ok).toBe(false);
  });

  it("is closed in production when no secret is configured (no more open-by-default)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TEST_ROUTE_SECRET", "");
    const g = await guardApiRequest(req(), { secrets: ["TEST_ROUTE_SECRET"] });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.response.status).toBe(401);
  });

  it("stays open for local development when no secret and no database are configured", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("TEST_ROUTE_SECRET", "");
    const g = await guardApiRequest(req(), { secrets: ["TEST_ROUTE_SECRET"] });
    expect(g.ok && g.via).toBe("dev");
  });

  it("lets a signed-in user with the right role through, and forbids one without it", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", ""); // demo mode → demo session tokens are honoured
    vi.stubEnv("AUTH_JWT_SECRET", "");
    const admin = await guardApiRequest(req(`Bearer ${makeDemoToken("u1", "Admin")}`), { secrets: [], resource: "leads", action: "read" });
    expect(admin.ok && admin.via).toBe("session");
    const viewer = await guardApiRequest(req(`Bearer ${makeDemoToken("u2", "Viewer")}`), { secrets: [], resource: "developers", action: "read" });
    expect(viewer.ok).toBe(false);
    if (!viewer.ok) expect(viewer.response.status).toBe(403);
  });
});
