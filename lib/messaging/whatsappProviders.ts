// WhatsApp sending via the user's OWN number. Three interchangeable providers,
// picked by WHATSAPP_PROVIDER (or auto-detected from which env vars exist):
//
//   cloud  — Meta WhatsApp Cloud API (official; own number registered in Meta Business)
//            WHATSAPP_CLOUD_TOKEN, WHATSAPP_CLOUD_PHONE_NUMBER_ID
//            optional: WHATSAPP_CLOUD_TEMPLATE_NAME / _LANG — approved template with ONE
//            body variable {{1}}, used automatically when the 24h customer window is closed.
//   qr     — WhatsApp-Web-style linked device via the standalone service in /whatsapp-qr
//            WHATSAPP_QR_URL, WHATSAPP_QR_SECRET   (unofficial — ban risk, see docs)
//            optional WHATSAPP_QR_BACKUP_URLS="http://localhost:4003,http://localhost:4004" — backup
//            numbers (same secret). A send falls over to the next line only when the current one is
//            not connected, has hit its daily cap, or can't be reached.
//            optional WHATSAPP_QR_OUTBOUND_NUMBERS="9942000413,8909571577" — only these numbers start new
//            conversations (alternating); other lines just receive chats and reply to their own contacts.
//   twilio — existing Twilio sender (TWILIO_*), unchanged.
//
// Same convention as the rest of lib/messaging: real when configured, logged mock
// otherwise, never throws.

import type { SendResult } from "./send";

export type WhatsAppProvider = "cloud" | "qr" | "twilio";

export function whatsappProvider(env: NodeJS.ProcessEnv = process.env): WhatsAppProvider {
  const forced = env.WHATSAPP_PROVIDER?.toLowerCase();
  if (forced === "cloud" || forced === "qr" || forced === "twilio") return forced;
  if (env.WHATSAPP_CLOUD_TOKEN && env.WHATSAPP_CLOUD_PHONE_NUMBER_ID) return "cloud";
  if (env.WHATSAPP_QR_URL && env.WHATSAPP_QR_SECRET) return "qr";
  return "twilio";
}

export function isCloudConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.WHATSAPP_CLOUD_TOKEN && env.WHATSAPP_CLOUD_PHONE_NUMBER_ID);
}
export function isQrConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  // Main line + secret; backups (WHATSAPP_QR_BACKUP_URLS) are optional.
  return Boolean(env.WHATSAPP_QR_URL && env.WHATSAPP_QR_SECRET);
}

/** "+91 98123-45678" / "whatsapp:+9198…" → "919812345678" (digits only, as both APIs expect). */
export function waDigits(to: string): string {
  return to.replace(/^whatsapp:/, "").replace(/\D/g, "");
}

// Meta error codes meaning "customer-service window closed — a template is required".
const WINDOW_CLOSED_CODES = new Set([131047, 131051, 131026]);

async function cloudPost(phoneNumberId: string, token: string, payload: Record<string, unknown>) {
  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
  return { res, json };
}

export async function sendWhatsAppCloud(to: string, body: string, env: NodeJS.ProcessEnv = process.env): Promise<SendResult> {
  const token = env.WHATSAPP_CLOUD_TOKEN;
  const phoneNumberId = env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  const digits = waDigits(to);
  if (!token || !phoneNumberId) {
    console.log(`[messaging:whatsapp-cloud:mock] → ${digits} | ${body}`);
    return { ok: true, mock: true, detail: "logged (mock) — WhatsApp Cloud API not configured" };
  }
  try {
    const text = await cloudPost(phoneNumberId, token, { to: digits, type: "text", text: { body, preview_url: true } });
    if (text.res.ok) return { ok: true, mock: false, providerMessageId: text.json.messages?.[0]?.id };

    const code = text.json.error?.code;
    const template = env.WHATSAPP_CLOUD_TEMPLATE_NAME;
    if (code && WINDOW_CLOSED_CODES.has(code) && template) {
      // Outside the 24h window only approved templates may be sent. Meta forbids newlines/tabs in variables.
      const param = body.replace(/[\r\n\t]+/g, " ").replace(/ {5,}/g, "    ").slice(0, 1000);
      const t = await cloudPost(phoneNumberId, token, {
        to: digits, type: "template",
        template: { name: template, language: { code: env.WHATSAPP_CLOUD_TEMPLATE_LANG ?? "en" }, components: [{ type: "body", parameters: [{ type: "text", text: param }] }] },
      });
      if (t.res.ok) return { ok: true, mock: false, providerMessageId: t.json.messages?.[0]?.id, detail: "sent via template (24h window closed)" };
      console.error("[messaging:whatsapp-cloud] template send failed", t.json.error);
      return { ok: false, mock: false, detail: `cloud template ${t.res.status}: ${t.json.error?.message ?? ""}` };
    }
    console.error("[messaging:whatsapp-cloud] send failed", text.json.error);
    const hint = code && WINDOW_CLOSED_CODES.has(code) ? " — 24h window closed; set WHATSAPP_CLOUD_TEMPLATE_NAME" : "";
    return { ok: false, mock: false, detail: `cloud ${text.res.status}: ${text.json.error?.message ?? ""}${hint}` };
  } catch (err) {
    console.error("[messaging:whatsapp-cloud] send error:", err);
    return { ok: false, mock: false, detail: String(err) };
  }
}

/** QR service lines in priority order: main first, then backups. */
export function qrLines(env: NodeJS.ProcessEnv = process.env): string[] {
  const main = env.WHATSAPP_QR_URL?.trim();
  const backups = (env.WHATSAPP_QR_BACKUP_URLS ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  return [...new Set([main, ...backups].filter((u): u is string => Boolean(u)).map((u) => u.replace(/\/+$/, "")))];
}

/** Errors that mean "this line can't send right now" (try the next one), not "this recipient is bad". */
export function isLineUnavailable(status: number, error: string): boolean {
  if (status === 0 || status === 401 || status === 404) return true; // unreachable / misconfigured line
  return status >= 500 && /not connected|daily cap|warm-up|internal_error/i.test(error);
}

/** Digits of the numbers allowed to START conversations (WHATSAPP_QR_OUTBOUND_NUMBERS), or [] = all lines. */
export function outboundNumbers(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.WHATSAPP_QR_OUTBOUND_NUMBERS ?? "").split(",").map((n) => n.replace(/\D/g, "")).filter((n) => n.length >= 8)
    .map((n) => (n.length === 10 ? `91${n}` : n));
}

/**
 * Lines to try for one send.
 * - Reply to a contact (preferred line known): that line first, then the outbound lines.
 * - New outreach: only the outbound lines, starting at `rotate` so sends alternate between them.
 * `outbound` = line numbers allowed to start conversations (all lines when empty).
 */
export function orderedLines(lines: string[], preferred: number | undefined, outbound: number[], rotate = 0): { url: string; line: number }[] {
  const all = lines.map((url, i) => ({ url, line: i + 1 }));
  const allowed = outbound.length ? all.filter((l) => outbound.includes(l.line)) : all;
  const start = allowed.length ? ((rotate % allowed.length) + allowed.length) % allowed.length : 0;
  const rotated = [...allowed.slice(start), ...allowed.slice(0, start)];
  const pref = preferred ? all.find((l) => l.line === preferred) : undefined;
  if (pref) return [pref, ...rotated.filter((l) => l.line !== pref.line)];
  return rotated.length ? rotated : all.slice(0, 1);
}

// Which number is linked on each line (from the QR service), cached briefly.
let lineNumbers: { at: number; key: string; map: Map<number, string> } | null = null;
async function linkedNumbers(lines: string[], secret: string): Promise<Map<number, string>> {
  const key = lines.join("|");
  if (lineNumbers && lineNumbers.key === key && Date.now() - lineNumbers.at < 60_000) return lineNumbers.map;
  const map = new Map<number, string>();
  await Promise.all(lines.map(async (url, i) => {
    try {
      const r = await fetch(`${url}/status`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(3_000) });
      const j = (await r.json().catch(() => ({}))) as { me?: string | null };
      const digits = String(j.me ?? "").split(":")[0].split("@")[0].replace(/\D/g, "");
      if (digits) map.set(i + 1, digits);
    } catch { /* unreachable line: no number */ }
  }));
  lineNumbers = { at: Date.now(), key, map };
  return map;
}
let rotateCounter = 0;

async function qrSend(env: NodeJS.ProcessEnv, payload: Record<string, unknown>, timeoutMs: number, mockLabel: string, preferredLine?: number): Promise<SendResult> {
  const lines = qrLines(env);
  const secret = env.WHATSAPP_QR_SECRET;
  if (!lines.length || !secret) {
    console.log(`[messaging:whatsapp-qr:mock] → ${String(payload.to)} | ${mockLabel}`);
    return { ok: true, mock: true, detail: "logged (mock) — WhatsApp QR service not configured" };
  }
  let last = "";
  // New outreach alternates between the numbers allowed to start chats; replies stick to the contact's line.
  const allowNums = outboundNumbers(env);
  let outbound: number[] = [];
  if (allowNums.length && lines.length > 1) {
    const linked = await linkedNumbers(lines, secret);
    outbound = [...linked.entries()].filter(([, n]) => allowNums.includes(n)).map(([l]) => l);
  }
  const order = orderedLines(lines, preferredLine, outbound, preferredLine ? 0 : rotateCounter++);
  for (const [i, { url: base, line }] of order.entries()) {
    let status = 0;
    let error = "";
    try {
      const res = await fetch(`${base}/send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string };
      if (res.ok && json.ok !== false) {
        return { ok: true, mock: false, providerMessageId: json.id, waLine: line, ...(i > 0 ? { detail: `sent from line ${line} (line ${order[0].line} unavailable)` } : {}) };
      }
      error = json.error ?? "send failed";
    } catch (err) {
      error = String((err as Error)?.message ?? err);
    }
    last = `qr ${status || "network"}: ${error}`;
    if (!isLineUnavailable(status, error)) break; // the recipient is the problem — another line won't help
    if (i < order.length - 1) console.warn(`[messaging:whatsapp-qr] line ${line} unavailable (${error}) — trying line ${order[i + 1].line}`);
  }
  console.error("[messaging:whatsapp-qr] send failed", last);
  return { ok: false, mock: false, detail: last };
}

export async function sendWhatsAppQr(to: string, body: string, env: NodeJS.ProcessEnv = process.env, line?: number): Promise<SendResult> {
  return qrSend(env, { to: waDigits(to), body }, 30_000, body, line);
}

// ── Media + templates ────────────────────────────────────────────────────────

export function mediaKind(url: string): "image" | "video" | "document" {
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase() ?? "";
  if (["jpg", "jpeg", "png", "webp"].includes(ext)) return "image";
  if (["mp4", "3gp"].includes(ext)) return "video";
  return "document";
}

export async function sendWhatsAppCloudMedia(to: string, mediaUrl: string, caption = "", env: NodeJS.ProcessEnv = process.env): Promise<SendResult> {
  const token = env.WHATSAPP_CLOUD_TOKEN, phoneNumberId = env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  const digits = waDigits(to);
  if (!token || !phoneNumberId) {
    console.log(`[messaging:whatsapp-cloud:mock] → ${digits} | media ${mediaUrl} | ${caption}`);
    return { ok: true, mock: true, detail: "logged (mock) — WhatsApp Cloud API not configured" };
  }
  try {
    const kind = mediaKind(mediaUrl);
    const filename = decodeURIComponent(mediaUrl.split("?")[0].split("/").pop() ?? "file");
    const media = kind === "document" ? { link: mediaUrl, caption, filename } : { link: mediaUrl, caption };
    const r = await cloudPost(phoneNumberId, token, { to: digits, type: kind, [kind]: media });
    if (r.res.ok) return { ok: true, mock: false, providerMessageId: r.json.messages?.[0]?.id };
    return { ok: false, mock: false, detail: `cloud ${r.res.status}: ${r.json.error?.message ?? ""}` };
  } catch (err) { return { ok: false, mock: false, detail: String(err) }; }
}

export async function sendWhatsAppQrMedia(to: string, mediaUrl: string, caption = "", env: NodeJS.ProcessEnv = process.env, line?: number): Promise<SendResult> {
  return qrSend(env, { to: waDigits(to), body: caption, mediaUrl, mediaKind: mediaKind(mediaUrl) }, 60_000, `media ${mediaUrl}`, line);
}

export async function sendWhatsAppCloudTemplate(to: string, name: string, language: string, params: string[], env: NodeJS.ProcessEnv = process.env): Promise<SendResult> {
  const token = env.WHATSAPP_CLOUD_TOKEN, phoneNumberId = env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  const digits = waDigits(to);
  if (!token || !phoneNumberId) {
    console.log(`[messaging:whatsapp-cloud:mock] → ${digits} | template ${name} ${JSON.stringify(params)}`);
    return { ok: true, mock: true, detail: "logged (mock) — WhatsApp Cloud API not configured" };
  }
  try {
    const clean = params.map((p) => ({ type: "text", text: p.replace(/[\r\n\t]+/g, " ").slice(0, 1000) }));
    const r = await cloudPost(phoneNumberId, token, {
      to: digits, type: "template",
      template: { name, language: { code: language }, ...(clean.length ? { components: [{ type: "body", parameters: clean }] } : {}) },
    });
    if (r.res.ok) return { ok: true, mock: false, providerMessageId: r.json.messages?.[0]?.id };
    return { ok: false, mock: false, detail: `cloud template ${r.res.status}: ${r.json.error?.message ?? ""}` };
  } catch (err) { return { ok: false, mock: false, detail: String(err) }; }
}
