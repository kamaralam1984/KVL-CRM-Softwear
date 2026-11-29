import { describe, it, expect, vi, afterEach } from "vitest";
import { qrLines, isLineUnavailable, sendWhatsAppQr, orderedLines, outboundNumbers } from "./whatsappProviders";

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
    expect(calls).toEqual(["http://main:4002/send", "http://b1:4003/send"]);
  });

  it("does not try backups when the recipient isn't on WhatsApp", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "Number is not on WhatsApp" }), { status: 502 }));
    vi.stubGlobal("fetch", f);
    const r = await sendWhatsAppQr("9812345678", "hi", env({ WHATSAPP_QR_BACKUP_URLS: "http://b1:4003" }));
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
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
