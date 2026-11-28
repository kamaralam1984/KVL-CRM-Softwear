import { describe, it, expect, vi, afterEach } from "vitest";
import { assertCan, assertCanStrict } from "./requireAction";
import { makeDemoToken } from "./demoToken";

describe("assertCan — direct server-side calls + demo tokens", () => {
  afterEach(() => vi.restoreAllMocks());

  it("allows a token-less call made directly by server code (outside a server-action request)", async () => {
    expect(await assertCan(undefined, "finance", "delete")).toBe(true);
  });

  it("grants a demo-mode token that matches the role matrix", async () => {
    const token = makeDemoToken("sa", "Super Admin");
    expect(await assertCan(token, "finance", "delete")).toBe(true);
  });

  it("denies a demo-mode token whose role lacks the grant", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const token = makeDemoToken("u_viewer", "Viewer");
    expect(await assertCan(token, "finance", "delete")).toBe(false);
    expect(error).toHaveBeenCalled();
  });

  it("denies a garbage token that isn't demo-prefixed and can't be validated (no database in this test run)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await assertCan("not-a-real-jwt", "finance", "read")).toBe(false);
    expect(error).toHaveBeenCalled();
  });
});

describe("assertCanStrict — gap-check fix, denies (not soft-allows) a missing token (Phase 40)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("denies when no token is supplied, unlike assertCan's soft mode", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await assertCanStrict(undefined, "developers", "create")).toBe(false);
    expect(error).toHaveBeenCalled();
  });

  it("still grants a valid demo-mode token that matches the role matrix", async () => {
    const token = makeDemoToken("sa", "Super Admin");
    expect(await assertCanStrict(token, "developers", "create")).toBe(true);
  });

  it("still denies a valid token whose role lacks the grant", async () => {
    const token = makeDemoToken("u_viewer", "Viewer");
    expect(await assertCanStrict(token, "developers", "create")).toBe(false);
  });
});
