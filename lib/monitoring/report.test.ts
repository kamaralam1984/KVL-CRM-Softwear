import { describe, it, expect } from "vitest";
import { lineReport, fmtMinutes, istParts, istMidnight, type MonitorMsg } from "./report";

const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00+05:30`);
const m = (conv: string, direction: string, hhmm: string, sent_by = ""): MonitorMsg => ({ conversation_id: conv, direction, sent_by, created_at: at(hhmm) });

describe("lineReport", () => {
  const msgs = [
    m("A", "inbound", "10:00"), m("A", "inbound", "10:05"), m("A", "outbound", "10:20", "phone"), // 20 min (from the FIRST waiting message)
    m("A", "inbound", "11:00"), m("A", "outbound", "11:10", "human"),                              // 10 min, CRM reply counts
    m("B", "inbound", "12:00"), m("B", "outbound", "12:01", "automation"),                         // auto reply is NOT a reply
    m("C", "inbound", "12:50"),                                                                     // waiting 10 min only
    m("D", "outbound", "09:30", "phone"),                                                           // outreach, nothing waiting
  ];
  const r = lineReport(msgs, { now: at("13:00"), unansweredAfterMin: 30 });

  it("counts customer messages, person replies and chats", () => {
    expect(r).toMatchObject({ inbound: 5, replies: 3, chats: 4 });
  });
  it("measures first-reply time from the first unanswered customer message", () => {
    expect(r.responseMinutes).toEqual([20, 10]);
    expect(r.avgResponseMin).toBe(15);
    expect(r.medianResponseMin).toBe(15);
  });
  it("lists customers still waiting past the threshold, longest first; automation doesn't clear it", () => {
    expect(r.unanswered.map((u) => [u.conversation_id, Math.round(u.waitingMin)])).toEqual([["B", 60]]);
  });
  it("reports the salesperson's first and last activity", () => {
    expect(r.firstActivity).toEqual(at("09:30"));
    expect(r.lastActivity).toEqual(at("11:10"));
  });
  it("handles an empty day", () => {
    expect(lineReport([], { now: at("13:00"), unansweredAfterMin: 30 })).toMatchObject({ inbound: 0, replies: 0, avgResponseMin: null, medianResponseMin: null, unanswered: [], firstActivity: null });
  });
});

describe("helpers", () => {
  it("formats minutes", () => {
    expect([fmtMinutes(null), fmtMinutes(45.4), fmtMinutes(125), fmtMinutes(60), fmtMinutes(1500)]).toEqual(["—", "45 min", "2 h 5 min", "1 h", "1 d 1 h"]);
  });
  it("works in IST days", () => {
    expect(istParts(new Date("2026-12-10T18:45:00Z"))).toEqual({ date: "2026-12-11", hour: 0, minute: 15 });
    expect(istMidnight(new Date("2026-12-10T18:45:00Z")).toISOString()).toBe("2026-12-10T18:30:00.000Z");
  });
});
