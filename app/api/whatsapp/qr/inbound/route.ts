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
import { recordMonitorEvent, onMessageDeletedOrEdited, checkPhoneMessageLeakage } from "@/lib/monitoring/engine";
import { onBlocklist } from "@/lib/monitoring/blocks";
import { upsertContactNames, applyContactNames, type ContactNameItem } from "@/lib/whatsapp/contactSync";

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
    const j = (await req.json()) as { changes?: PrivacyChange[]; items?: { phone?: string; name?: string; notify?: string }[]; mode?: string; numbers?: string[]; total?: number; pushName?: string; monitored?: boolean; event?: string; chat?: string; text?: string; fromMe?: boolean; history?: boolean; ts?: number; line?: string; type?: string; state?: string; reason?: string; from?: string; body?: string; id?: string; status?: string; media?: { kind?: string; mime?: string; filename?: string; b64?: string } };
    if (j.type === "state") { // QR service connection health → in-app alert (bell) + team contacts
      const st = String(j.state ?? "");
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      // A monitored sales number going offline is how monitoring would be escaped (unlinking the CRM on the phone),
      // so it is as urgent as the main number.
      const monitored = j.monitored === true;
      const which = monitored ? `Sales WhatsApp number (line ${line}, monitored)` : line > 1 ? `Backup WhatsApp number (line ${line})` : "WhatsApp number";
      const at = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      if (st === "open") await notifyTeam({ kind: "whatsapp_status", priority: monitored ? "high" : "normal", title: `✅ ${which} reconnected (${at})`, body: monitored ? "Monitoring is running again." : line > 1 ? "It's ready to take over if the main number is unavailable." : "Broadcasts and replies are flowing again." });
      else if (st === "closed" || st === "logged_out") {
        const title = st === "logged_out" ? `🚨 ${which} logged out / unlinked (${at}) — re-scan the QR` : `⚠ ${which} disconnected (${at})`;
        const body = `${String(j.reason ?? "").slice(0, 200)} Open CRM ▸ WhatsApp ▸ Setup to reconnect.${monitored ? " Until then its chats are NOT being recorded." : line > 1 ? "" : " Messages fall over to a backup number if one is linked."}`.trim();
        if (monitored) await recordMonitorEvent({ kind: st === "logged_out" ? "logged_out" : "disconnected", ref: `${line}:${Date.now()}`, line, title, body });
        await notifyTeam({ kind: "whatsapp_status", priority: line === 1 || monitored ? "high" : "normal", title, body });
      }
      return NextResponse.json({ ok: true });
    }
    if (j.type === "privacy") { // monitoring line: someone hid Last seen / Online on the phone; the QR service set it back
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const changes = (Array.isArray(j.changes) ? j.changes : []).slice(0, 4).filter((c) => c && (c.setting === "last" || c.setting === "online"));
      if (!changes.length) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
      const at = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      const allRestored = changes.every((c) => c.restored === true);
      const lines = changes.map((c) => `${c.setting === "last" ? "Last seen" : "Online"}: changed to "${privacyLabel(c.from)}" on the phone — ${c.restored ? `CRM set it back to "${privacyLabel(c.to)}"` : "could NOT be set back, change it on the phone"}.`);
      const title = `🚨 WhatsApp line ${line}: last seen / online was hidden (${at})${allRestored ? " — turned back on" : ""}`;
      await recordMonitorEvent({ kind: "privacy", ref: `${line}:${Date.now()}`, line, title, body: lines.join("\n"), data: { changes } });
      await notifyTeam({ kind: "whatsapp_privacy", priority: "high", title, body: lines.join("\n") });
      return NextResponse.json({ ok: true });
    }
    if (j.type === "monitor") { // monitored line: a message was deleted for everyone or edited (the CRM keeps the original)
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const event = j.event === "deleted" || j.event === "edited" ? j.event : null;
      const chat = String(j.chat ?? "").replace(/\D/g, "");
      if (!event || !chat || !j.id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
      await onMessageDeletedOrEdited({ line, event, chat, id: String(j.id), fromMe: j.fromMe === true, text: typeof j.text === "string" ? j.text.slice(0, 4000) : undefined });
      return NextResponse.json({ ok: true });
    }
    if (j.type === "contacts") { // names the linked phone knows: saved contact name + WhatsApp profile name
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const items: ContactNameItem[] = (Array.isArray(j.items) ? j.items : []).slice(0, 1000)
        .map((i) => ({ phone: String(i?.phone ?? ""), savedName: typeof i?.name === "string" ? i.name : null, profileName: typeof i?.notify === "string" ? i.notify : null }));
      if (!items.length) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
      await runAfterResponse(async () => { if (await upsertContactNames(line, items)) await applyContactNames(items.map((i) => i.phone)); });
      return NextResponse.json({ ok: true });
    }
    if (j.type === "blocklist") { // monitored line: client blocked / unblocked on the phone, or its full block list
      const line = /^\d{1,2}$/.test(String(j.line ?? "")) ? Number(j.line) : 1;
      const mode = j.mode === "set" || j.mode === "add" || j.mode === "remove" ? j.mode : null;
      if (!mode || !Array.isArray(j.numbers) || j.numbers.length > 5000) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
      await onBlocklist(line, mode, j.numbers.map(String), new Date(), Number.isInteger(j.total) ? Number(j.total) : undefined);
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
      // The customer's own WhatsApp profile name arrives with their messages → name the chat if nothing better is known.
      const nameFromProfile = async () => {
        if (j.fromMe || typeof j.pushName !== "string" || !j.pushName.trim()) return;
        if (await upsertContactNames(waLine, [{ phone: from, profileName: j.pushName }])) await applyContactNames([from]);
      };
      if (j.history) { // older message from the phone's chat history — fill the chat in, trigger nothing
        const phone = normalizePhone(from);
        if (phone && id) await recordHistoryMessage({ phone, body: text.slice(0, 4000), providerMessageId: id, mediaUrl, waLine, fromMe: Boolean(j.fromMe), at: typeof j.ts === "number" ? new Date(j.ts) : undefined });
        await nameFromProfile();
        return;
      }
      if (j.fromMe) { // typed on the linked phone — show it in the chat, never treat it as a customer message
        const to = normalizePhone(from);
        if (to) {
          await recordPhoneSentMessage(to, text.slice(0, 4000), id, mediaUrl, waLine);
          await checkPhoneMessageLeakage({ line: waLine, contactPhone: to, text: String(j.body ?? ""), messageId: id }); // monitored lines only
        }
        return;
      }
      await processInboundWhatsapp(from, text, id, mediaUrl, waLine);
      await nameFromProfile();
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[messaging] whatsapp qr inbound error:", err);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}
