// Receives inbound messages from the standalone /whatsapp-qr service.
// POST { from: "919812345678", body: "hi", id?: "..." } with Authorization: Bearer <WHATSAPP_QR_SECRET>.

import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { rateLimit } from "@/lib/security/rateLimit";
import { clientIp } from "../../../analytics/shared";
import { processInboundWhatsapp } from "@/lib/messaging/inboundWhatsapp";
import { recordPhoneSentMessage, recordHistoryMessage } from "@/lib/actions/conversations";
import { normalizePhone } from "@/lib/identity/resolve";
import { waEnv } from "@/lib/whatsapp/config";
import { runAfterResponse } from "@/lib/messaging/background";
import { applyDeliveryStatus, type DeliveryStatus } from "@/lib/messaging/status";
import { mediaLabel, saveInboundMedia } from "@/lib/whatsapp/media";
import { notifyTeam } from "@/lib/notify/team";

/** One privacy setting the QR service found hidden on a monitoring line and tried to restore. */
interface PrivacyChange { setting?: string; from?: string; to?: string; restored?: boolean }
const PRIVACY_LABELS: Record<string, string> = { all: "Everyone", contacts: "My contacts", contact_blacklist: "My contacts except…", none: "Nobody", match_last_seen: "Same as last seen" };
const privacyLabel = (v?: string) => PRIVACY_LABELS[String(v)] ?? "unknown";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = (await waEnv()).WHATSAPP_QR_SECRET;
    if (!secret) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 501 });
    if (!rateLimit(`whatsapp:qr:${clientIp(req)}`, 120, 60_000).allowed) {
      return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
    }
    const got = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const j = (await req.json()) as { changes?: PrivacyChange[]; fromMe?: boolean; history?: boolean; ts?: number; line?: string; type?: string; state?: string; reason?: string; from?: string; body?: string; id?: string; status?: string; media?: { kind?: string; mime?: string; filename?: string; b64?: string } };
    if (j.type === "state") { // QR service connection health → in-app alert (bell) + team contacts
      const st = String(j.state ?? "");
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const which = line > 1 ? `Backup WhatsApp number (line ${line})` : "WhatsApp number";
      if (st === "open") await notifyTeam({ kind: "whatsapp_status", priority: "normal", title: `✅ ${which} reconnected`, body: line > 1 ? "It's ready to take over if the main number is unavailable." : "Broadcasts and replies are flowing again." });
      else if (st === "closed" || st === "logged_out") await notifyTeam({ kind: "whatsapp_status", priority: line > 1 ? "normal" : "high", title: st === "logged_out" ? `⚠ ${which} logged out — re-scan the QR` : `⚠ ${which} disconnected`, body: `${String(j.reason ?? "").slice(0, 200)} Open CRM ▸ WhatsApp ▸ Setup to reconnect.${line > 1 ? "" : " Messages fall over to a backup number if one is linked."}`.trim() });
      return NextResponse.json({ ok: true });
    }
    if (j.type === "privacy") { // monitoring line: someone hid Last seen / Online on the phone; the QR service set it back
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const changes = (Array.isArray(j.changes) ? j.changes : []).slice(0, 4).filter((c) => c && (c.setting === "last" || c.setting === "online"));
      if (!changes.length) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
      const at = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      const allRestored = changes.every((c) => c.restored === true);
      const lines = changes.map((c) => `${c.setting === "last" ? "Last seen" : "Online"}: changed to "${privacyLabel(c.from)}" on the phone — ${c.restored ? `CRM set it back to "${privacyLabel(c.to)}"` : "could NOT be set back, change it on the phone"}.`);
      await notifyTeam({
        kind: "whatsapp_privacy", priority: "high",
        title: `🚨 WhatsApp line ${line}: last seen / online was hidden (${at})${allRestored ? " — turned back on" : ""}`,
        body: lines.join("\n"),
      });
      return NextResponse.json({ ok: true });
    }
    if (j.type === "status") { // delivery / read receipt for a message we sent (QR service forwards Baileys receipts)
      if (j.id && (j.status === "delivered" || j.status === "read" || j.status === "failed")) await runAfterResponse(() => applyDeliveryStatus(j.id!, j.status as DeliveryStatus, "Not delivered"));
      return NextResponse.json({ ok: true });
    }
    if (!j.from || typeof j.body !== "string") return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
    const from = `+${j.from.replace(/\D/g, "")}`, id = j.id, media = j.media;
    const waLine = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
    let text = j.body;
    await runAfterResponse(async () => {
      let mediaUrl: string | undefined;
      if (media?.b64) {
        text = mediaLabel(media.kind ?? "document", text.startsWith("[") ? "" : text);
        mediaUrl = (await saveInboundMedia({ data: Buffer.from(media.b64, "base64"), mime: media.mime ?? "", filename: media.filename })) ?? undefined;
      }
      if (j.history) { // older message from the phone's chat history — fill the chat in, trigger nothing
        const phone = normalizePhone(from);
        if (phone && id) await recordHistoryMessage({ phone, body: text.slice(0, 4000), providerMessageId: id, mediaUrl, waLine, fromMe: Boolean(j.fromMe), at: typeof j.ts === "number" ? new Date(j.ts) : undefined });
        return;
      }
      if (j.fromMe) { // typed on the linked phone — show it in the chat, never treat it as a customer message
        const to = normalizePhone(from);
        if (to) await recordPhoneSentMessage(to, text.slice(0, 4000), id, mediaUrl, waLine);
        return;
      }
      await processInboundWhatsapp(from, text, id, mediaUrl, waLine);
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[messaging] whatsapp qr inbound error:", err);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}
