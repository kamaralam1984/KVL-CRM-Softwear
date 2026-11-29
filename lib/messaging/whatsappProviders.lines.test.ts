import { describe, it, expect, vi, afterEach } from "vitest";
import { qrLines, isLineUnavailable, sendWhatsAppQr } from "./whatsappProviders";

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
    expect(r).toMatchObject({ ok: true, providerMessageId: "MSG2", detail: "sent from backup line 2" });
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
