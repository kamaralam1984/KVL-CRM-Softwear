import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOutbox, isRetryable } from "./outbox.mjs";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "outbox-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const saved = () => readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
const rejected = () => readdirSync(join(dir, "rejected"));

describe("WhatsApp → CRM outbox", () => {
  it("sends straight through when the CRM is up — nothing saved", async () => {
    const got: object[] = [];
    const ob = createOutbox({ dir, log: quiet, gapMs: 0, post: async (p: object) => { got.push(p); return 200; } });
    expect(await ob.deliver({ id: "A" })).toBe("sent");
    expect(got).toEqual([{ id: "A" }]);
    expect(saved()).toEqual([]);
  });

  it("keeps every message while the CRM is down and delivers them in order once it is back", async () => {
    let up = false;
    const got: string[] = [];
    const ob = createOutbox({ dir, log: quiet, gapMs: 0, post: async (p: Record<string, unknown>) => { if (!up) return 0; got.push(String(p.id)); return 200; } });
    for (const id of ["A", "B", "C"]) expect(await ob.deliver({ id })).toBe("saved");
    expect(saved()).toHaveLength(3);
    expect(await ob.flush()).toBe(0); // still down: nothing lost, nothing removed
    expect(saved()).toHaveLength(3);
    up = true;
    expect(await ob.flush()).toBe(3);
    expect(got).toEqual(["A", "B", "C"]);
    expect(saved()).toEqual([]);
  });

  it("stops at the first event the CRM still can't take, keeping it and everything after it", async () => {
    const statuses = [200, 503];
    const ob = createOutbox({ dir, log: quiet, gapMs: 0, post: async () => 0 });
    for (const id of ["A", "B", "C"]) await ob.deliver({ id });
    const ob2 = createOutbox({ dir, log: quiet, gapMs: 0, post: async () => statuses.shift() ?? 503 });
    expect(await ob2.flush()).toBe(1);
    expect(saved().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")).id)).toEqual(["B", "C"]);
  });

  it("never deletes an event the CRM rejects as invalid — moves it to rejected/", async () => {
    const ob = createOutbox({ dir, log: quiet, gapMs: 0, post: async () => 400 });
    expect(await ob.deliver({ id: "BAD" })).toBe("rejected");
    expect(rejected()).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, "rejected", rejected()[0]), "utf8"))).toEqual({ id: "BAD" });
  });

  it("survives a restart: a new outbox on the same folder delivers what the old one saved", async () => {
    await createOutbox({ dir, log: quiet, gapMs: 0, post: async () => 502 }).deliver({ id: "X" });
    const got: string[] = [];
    expect(await createOutbox({ dir, log: quiet, gapMs: 0, post: async (p: Record<string, unknown>) => { got.push(String(p.id)); return 200; } }).flush()).toBe(1);
    expect(got).toEqual(["X"]);
  });

  it("ignores half-written files and parks unreadable ones in rejected/", async () => {
    writeFileSync(join(dir, "00000000000001-1-000000.json.tmp"), "{\"id\":");
    writeFileSync(join(dir, "00000000000002-1-000000.json"), "not json");
    const ob = createOutbox({ dir, log: quiet, gapMs: 0, post: async () => 200 });
    expect(await ob.flush()).toBe(0);
    expect(saved()).toEqual([]);
    expect(rejected()).toEqual(["00000000000002-1-000000.json.unreadable"]);
  });

  it("retries on network errors, auth/route trouble during deploys, rate limits and 5xx — not on bad payloads", () => {
    for (const s of [0, 401, 404, 408, 429, 500, 502, 503]) expect(isRetryable(s)).toBe(true);
    for (const s of [400, 403, 409, 413, 422]) expect(isRetryable(s)).toBe(false);
  });
});
