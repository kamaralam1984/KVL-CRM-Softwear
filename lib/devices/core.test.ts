import { describe, expect, it } from "vitest";
import { normalizeEvent, normalizeState, alertTitle, URGENT_ALERTS, newEnrollCode, newDeviceToken, phoneKey } from "./core";

const NOW = Date.UTC(2026, 11, 11, 12, 0);

describe("normalizeEvent", () => {
  it("rejects non-objects, unknown kinds, and implausible times", () => {
    expect(normalizeEvent(null, NOW)).toBeNull();
    expect(normalizeEvent({ kind: "spy", at: NOW }, NOW)).toBeNull();
    expect(normalizeEvent({ kind: "health", at: NOW - 60 * 86_400_000 }, NOW)).toBeNull(); // too old
    expect(normalizeEvent({ kind: "health", at: NOW + 3_600_000 }, NOW)).toBeNull(); // too far ahead
  });
  it("keeps only known notification fields and caps lengths", () => {
    const e = normalizeEvent({ kind: "notification", at: NOW, key: "k1", data: { app: "com.whatsapp", title: "A", text: "x".repeat(5000), junk: "drop" } }, NOW)!;
    expect(e.kind).toBe("notification");
    expect(e.dedupe).toBe("k1");
    expect((e.data.text as string).length).toBe(2000);
    expect(e.data).not.toHaveProperty("junk");
  });
  it("normalizes a call type and clamps duration", () => {
    const e = normalizeEvent({ kind: "call", at: NOW, data: { number: "+91 98765 43210", type: "weird", durationSec: -5 } }, NOW)!;
    expect(e.data.type).toBe("other");
    expect(e.data.durationSec).toBe(0);
  });
  it("rejects out-of-range coordinates and synthesises a dedupe key", () => {
    expect(normalizeEvent({ kind: "location", at: NOW, data: { lat: 200, lng: 0 } }, NOW)).toBeNull();
    const e = normalizeEvent({ kind: "location", at: NOW, data: { lat: 26.9, lng: 75.8 } }, NOW)!;
    expect(e.dedupe).toBe(`location:${NOW}`);
  });
});

describe("normalizeState", () => {
  it("coerces types and fills every known permission", () => {
    const s = normalizeState({ battery: 80, charging: "yes", deviceOwner: true, perms: { location: true } });
    expect(s.battery).toBe(80);
    expect(s.charging).toBe(false); // only boolean true counts
    expect(s.deviceOwner).toBe(true);
    expect(s.perms.location).toBe(true);
    expect(s.perms.notifications).toBe(false);
  });
});

describe("alerts", () => {
  it("renders a readable title and marks the dangerous ones urgent", () => {
    expect(alertTitle("Ravi phone", "sim_changed")).toContain("SIM card changed");
    expect(URGENT_ALERTS.has("sim_changed")).toBe(true);
    expect(URGENT_ALERTS.has("boot")).toBe(false);
  });
});

describe("secrets & keys", () => {
  it("enrol code is 8 digits, token is prefixed, phoneKey keeps last 10 digits", () => {
    expect(newEnrollCode()).toMatch(/^\d{8}$/);
    expect(newDeviceToken()).toMatch(/^kvd_[\w-]+$/);
    expect(phoneKey("+91 98765 43210")).toBe("9876543210");
  });
});
