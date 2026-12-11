import { describe, expect, it } from "vitest";
import { lastSeenText, presenceText, withPhoneActivity, PRESENCE_STALE_MS } from "./presence";

// 2026-12-10 15:00 IST
const NOW = Date.UTC(2026, 11, 10, 9, 30);

describe("presenceText", () => {
  it("shows nothing when no presence is known", () => {
    expect(presenceText(undefined, NOW)).toBeNull();
    expect(presenceText({ status: "unknown", lastSeen: null, at: NOW }, NOW)).toBeNull();
  });
  it("shows a fresh online / typing as live", () => {
    expect(presenceText({ status: "online", lastSeen: null, at: NOW - 30_000 }, NOW)).toEqual({ text: "online", live: true });
    expect(presenceText({ status: "typing", lastSeen: null, at: NOW }, NOW)).toEqual({ text: "typing…", live: true });
  });
  it("never claims a stale online — falls back to last seen, or nothing", () => {
    const at = NOW - PRESENCE_STALE_MS - 1;
    expect(presenceText({ status: "online", lastSeen: null, at }, NOW)).toBeNull();
    expect(presenceText({ status: "online", lastSeen: NOW - 3_600_000, at }, NOW)).toEqual({ text: "last seen today at 2:00 pm", live: false });
  });
  it("shows last seen when offline", () => {
    expect(presenceText({ status: "offline", lastSeen: Date.UTC(2026, 11, 10, 5, 11), at: NOW }, NOW)?.text).toBe("last seen today at 10:41 am");
  });
});

describe("lastSeenText (IST days)", () => {
  it("today / yesterday / older", () => {
    expect(lastSeenText(Date.UTC(2026, 11, 9, 18, 45), NOW)).toBe("last seen today at 12:15 am"); // 00:15 IST on the 10th
    expect(lastSeenText(Date.UTC(2026, 11, 9, 14, 0), NOW)).toBe("last seen yesterday at 7:30 pm");
    expect(lastSeenText(Date.UTC(2026, 11, 7, 6, 0), NOW)).toBe("last seen 7 Dec at 11:30 am");
  });
});

describe("withPhoneActivity", () => {
  const phoneAt = NOW - 600_000; // 2:50 pm IST
  it("a newer message typed on the phone moves last seen forward", () => {
    const p = withPhoneActivity({ status: "offline", lastSeen: NOW - 86_400_000, at: NOW - 3_600_000 }, phoneAt);
    expect(presenceText(p, NOW)?.text).toBe("last seen today at 2:50 pm");
  });
  it("keeps a later reported last seen, and a fresh online", () => {
    const later = { status: "offline" as const, lastSeen: NOW - 60_000, at: NOW };
    expect(withPhoneActivity(later, phoneAt)).toBe(later);
    expect(presenceText(withPhoneActivity({ status: "online", lastSeen: null, at: NOW }, phoneAt), NOW)).toEqual({ text: "online", live: true });
  });
  it("works without any presence, and without phone activity", () => {
    expect(presenceText(withPhoneActivity(undefined, phoneAt), NOW)?.text).toBe("last seen today at 2:50 pm");
    expect(withPhoneActivity(undefined, null)).toBeUndefined();
  });
});
