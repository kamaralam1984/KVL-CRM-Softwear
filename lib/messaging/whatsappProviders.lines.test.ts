import { describe, it, expect, vi, afterEach } from "vitest";
import { qrLines, isLineUnavailable, sendWhatsAppQr, orderedLines, outboundNumbers, receiveOnlyNumbers, blockedLines, manualOnlyNumbers, manualOnlyLines, sendBlockedLines } from "./whatsappProviders";

const env = (extra: Record<string, string> = {}) => ({ WHATSAPP_QR_URL: "http://main:4002/", WHATSAPP_QR_SECRET: "s".repeat(20), ...extra }) as unknown as NodeJS.ProcessEnv;

afterEach(() => vi.unstubAllGlobals());

describe("qrLines", () => {
  it("puts the main line first, then backups, without duplicates or trailing slashes", () => {
    expect(qrLines(env({ WHATSAPP_QR_BACKUP_URLS: " http://b1:4003 , http://main:4002, http://b2:4004/" }))).toEqual(["http://main:4002", "http://b1:4003", "http://b2:4004"]);
    expect(qrLines(env())).toEqual(["http://main:4002"]);
  });
});

describe("isLineUnavailable", () => {
  it("fails over on disconnects, caps and unreachable lines only", () => {
    expect(isLineUnavailable(502, "WhatsApp not connected (close)")).toBe(true);
    expect(isLineUnavailable(502, "Daily cap of 200 reached")).toBe(true);
    expect(isLineUnavailable(0, "fetch failed")).toBe(true);
    expect(isLineUnavailable(502, "Number is not on WhatsApp")).toBe(false);
    expect(isLineUnavailable(400, "need digits-only 'to'")).toBe(false);
    expect(isLineUnavailable(403, "receive-only line")).toBe(true);
  });
});

describe("sendWhatsAppQr failover", () => {
  it("uses the backup when the main line is disconnected", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.startsWith("http://main")) return new Response(JSON.stringify({ ok: false, error: "WhatsApp not connected (close)" }), { status: 502 });
      return new Response(JSON.stringify({ ok: true, id: "MSG2" }), { status: 200 });
    }));
    const r = await sendWhatsAppQr("+91 98123 45678", "hi", env({ WHATSAPP_QR_BACKUP_URLS: "http://b1:4003" }));
    expect(r).toMatchObject({ ok: true, providerMessageId: "MSG2", waLine: 2, detail: "sent from line 2 (line 1 unavailable)" });
    expect(calls.filter((u) => u.endsWith("/send"))).toEqual(["http://main:4002/send", "http://b1:4003/send"]);
  });

  it("does not try backups when the recipient isn't on WhatsApp", async () => {
    const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ ok: false, error: "Number is not on WhatsApp" }), { status: 502 }));
    vi.stubGlobal("fetch", f);
    const r = await sendWhatsAppQr("9812345678", "hi", env({ WHATSAPP_QR_BACKUP_URLS: "http://b1:4003" }));
    expect(r.ok).toBe(false);
    expect(f.mock.calls.filter(([u]) => String(u).endsWith("/send"))).toHaveLength(1);
  });

  it("reports failure when every line is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("fetch failed"); }));
    const r = await sendWhatsAppQr("9812345678", "hi", env({ WHATSAPP_QR_BACKUP_URLS: "http://b1:4003" }));
    expect(r).toMatchObject({ ok: false, mock: false });
  });
});

describe("orderedLines", () => {
  const L = ["http://a", "http://b", "http://c"];
  it("alternates new outreach between the outbound lines only", () => {
    expect(orderedLines(L, undefined, [1, 3], 0).map((l) => l.line)).toEqual([1, 3]);
    expect(orderedLines(L, undefined, [1, 3], 1).map((l) => l.line)).toEqual([3, 1]);
  });
  it("replies from the contact's own line first, then outbound lines", () => {
    expect(orderedLines(L, 2, [1, 3], 0).map((l) => l.line)).toEqual([2, 1, 3]);
  });
  it("uses every line when no outbound list is set", () => {
    expect(orderedLines(L, undefined, [], 0).map((l) => l.line)).toEqual([1, 2, 3]);
  });
  it("parses the outbound numbers env", () => {
    expect(outboundNumbers({ WHATSAPP_QR_OUTBOUND_NUMBERS: "9942000413, +91 89095 71577,x" } as unknown as NodeJS.ProcessEnv)).toEqual(["919942000413", "918909571577"]);
  });
});

describe("receive-only numbers", () => {
  const L = ["http://a", "http://b", "http://c"];
  it("never returns a blocked line — not as the contact's line, not as a fallback", () => {
    expect(orderedLines(L, 3, [1], 0, [3]).map((l) => l.line)).toEqual([1]);
    expect(orderedLines(L, undefined, [], 0, [3]).map((l) => l.line)).toEqual([1, 2]);
    expect(orderedLines(L, undefined, [3], 0, [3]).map((l) => l.line)).toEqual([1]);
    expect(orderedLines(["http://a"], 1, [], 0, [1])).toEqual([]);
  });
  it("blocks lines by linked number or by the QR service's own flag", () => {
    expect(receiveOnlyNumbers({ WHATSAPP_QR_RECEIVE_ONLY_NUMBERS: "7488937465" } as unknown as NodeJS.ProcessEnv)).toEqual(["917488937465"]);
    const info = { map: new Map([[1, "919942000413"], [3, "917488937465"]]), receiveOnly: new Set([2]) };
    expect(blockedLines(info, ["917488937465"]).sort()).toEqual([2, 3]);
  });
  it("replies to a contact of the receive-only number go out from the outbound number", async () => {
    const sends: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/status")) return new Response(JSON.stringify({ me: url.startsWith("http://ro1") ? "919942000413:4@s.whatsapp.net" : "917488937465:2@s.whatsapp.net" }));
      sends.push(url);
      return new Response(JSON.stringify({ ok: true, id: "M" }));
    }));
    const r = await sendWhatsAppQr("9812345678", "hi", env({ WHATSAPP_QR_URL: "http://ro1:4002", WHATSAPP_QR_BACKUP_URLS: "http://ro2:4003", WHATSAPP_QR_RECEIVE_ONLY_NUMBERS: "7488937465" }), 2);
    expect(r).toMatchObject({ ok: true, waLine: 1 });
    expect(sends).toEqual(["http://ro1:4002/send"]);
  });
  it("refuses to send at all when the only line is receive-only", async () => {
    const sends: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/status")) return new Response(JSON.stringify({ me: "917488937465:2@s.whatsapp.net", receiveOnly: true }));
      sends.push(url);
      return new Response(JSON.stringify({ ok: true }));
    }));
    const r = await sendWhatsAppQr("9812345678", "hi", env({ WHATSAPP_QR_URL: "http://solo:4004" }));
    expect(r.ok).toBe(false);
    expect(sends).toEqual([]);
  });
});

describe("manual-only numbers (send only what a person types in the CRM)", () => {
  // Two lines: 1 = outbound 9942000413, 2 = manual-only 7488937465 (each test uses its own hosts — the status cache is per line set).
  const twoLines = (a: string, b: string, extra: Record<string, string> = {}) => env({ WHATSAPP_QR_URL: `http://${a}:4002`, WHATSAPP_QR_BACKUP_URLS: `http://${b}:4004`, ...extra });
  const stub = (a: string, sends: { url: string; body: Record<string, unknown> }[], manualFlag = false) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/status")) return new Response(JSON.stringify(url.startsWith(`http://${a}`) ? { me: "919942000413:4@s.whatsapp.net" } : { me: "917488937465:2@s.whatsapp.net", ...(manualFlag ? { manualOnly: true } : {}) }));
      sends.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ ok: true, id: "M" }));
    }));

  it("parses the env and finds the lines by number or by the QR service's own flag", () => {
    expect(manualOnlyNumbers({ WHATSAPP_QR_MANUAL_ONLY_NUMBERS: "7488937465" } as unknown as NodeJS.ProcessEnv)).toEqual(["917488937465"]);
    const info = { map: new Map([[1, "919942000413"], [3, "917488937465"]]), receiveOnly: new Set<number>(), manualOnly: new Set([2]) };
    expect(manualOnlyLines(info, ["917488937465"]).sort()).toEqual([2, 3]);
  });
  it("blocks a manual-only line for everything except a manual reply on that very line", () => {
    expect(sendBlockedLines([], [3], false, 3)).toEqual([3]);   // automatic follow-up to a line-3 contact
    expect(sendBlockedLines([], [3], true, undefined)).toEqual([3]); // manual, but not that chat's line
    expect(sendBlockedLines([], [3], true, 1)).toEqual([3]);
    expect(sendBlockedLines([2], [3], true, 3)).toEqual([2]);  // manual reply in a line-3 chat
  });
  it("a manual CRM reply in a chat on the manual-only line goes out from that line, marked manual", async () => {
    const sends: { url: string; body: Record<string, unknown> }[] = [];
    stub("mo1", sends);
    const r = await sendWhatsAppQr("9812345678", "hi", twoLines("mo1", "mo2", { WHATSAPP_QR_MANUAL_ONLY_NUMBERS: "7488937465" }), 2, true);
    expect(r).toMatchObject({ ok: true, waLine: 2 });
    expect(sends).toEqual([{ url: "http://mo2:4004/send", body: { to: "9812345678", body: "hi", manual: true } }]);
  });
  it("anything automatic to that contact goes out from the other line, never the manual-only one", async () => {
    const sends: { url: string; body: Record<string, unknown> }[] = [];
    stub("ma1", sends, true); // flagged by the QR service itself, no env list
    const r = await sendWhatsAppQr("9812345678", "auto follow-up", twoLines("ma1", "ma2"), 2);
    expect(r).toMatchObject({ ok: true, waLine: 1 });
    expect(sends.map((s) => s.url)).toEqual(["http://ma1:4002/send"]);
    expect(sends[0].body.manual).toBeUndefined();
  });
  it("new outreach never picks the manual-only line, even when sent manually", async () => {
    const sends: { url: string; body: Record<string, unknown> }[] = [];
    stub("mn1", sends);
    for (let i = 0; i < 3; i++) await sendWhatsAppQr("9812345678", "hello", twoLines("mn1", "mn2", { WHATSAPP_QR_MANUAL_ONLY_NUMBERS: "7488937465" }), undefined, i === 0);
    expect(sends.map((s) => s.url)).toEqual(["http://mn1:4002/send", "http://mn1:4002/send", "http://mn1:4002/send"]);
  });
  it("treats the QR service's manual-only refusal as 'try the next line'", () => {
    expect(isLineUnavailable(403, "manual-only line — only replies typed in the CRM are sent from this number")).toBe(true);
  });
});
