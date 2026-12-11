"use server";
// Communication Hub — server actions for components/crm/sections/CommsHub.tsx.
// Thin, RBAC-gated wrappers (resource "automation") over the engines in lib/{compliance,comms,followup,reminders,telephony,notify}.
// Soft-mode token handling matches the rest of the codebase (see lib/security/requireAction.ts).

import { getDb } from "@/lib/db";
import { assertCan, requirePermission } from "@/lib/security/requireAction";
import { addSuppression, removeSuppression } from "@/lib/compliance/dnc";
import { getCommsSettings, saveCommsSetting, type CommsSettings } from "@/lib/comms/settings";
import { sendWhatsApp, sendWhatsAppMedia, sendWhatsAppTemplate, sendSms, sendEmail } from "@/lib/messaging/send";
import { logOutboundMessage } from "@/lib/messaging/outbound";
import { handleHumanReply } from "@/lib/followup/engine";
import { DEFAULT_SEQUENCE, type SequenceStep } from "@/lib/followup/sequence";
import { createReminder } from "@/lib/reminders/engine";
import { startClickToCall, type StartCallResult } from "@/lib/telephony/dialer";
import { logCallOutcome } from "@/lib/telephony/outcomes";
import type { CallOutcome } from "@/lib/telephony/outcomeTypes";
import { normalizePhone } from "@/lib/identity/resolve";
import { waEnv } from "@/lib/whatsapp/config";
import { whatsappProvider, qrLines, isReceiveOnlyLine, receiveOnlyNumbers, manualOnlyNumbers, mediaKind } from "@/lib/messaging/whatsappProviders";
import { storedMediaId, mediaLabel } from "@/lib/whatsapp/media";
import { withPhoneActivity, type WaPresence } from "@/lib/whatsapp/presence";

type Row = Record<string, unknown>;
const ok = async (t: string | undefined, a: "read" | "create" | "update" | "delete") => assertCan(t, "automation", a);
const fail = (...args: unknown[]) => console.error("[comms]", ...args);

// ── Notifications (bell) ─────────────────────────────────────────────────────
export async function getNotifications(token?: string): Promise<{ items: Row[]; unread: number }> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return { items: [], unread: 0 };
  try {
    const { data } = await getDb().from("notifications").select("*").order("created_at", { ascending: false }).limit(40);
    const items = (data ?? []) as Row[];
    return { items, unread: items.filter((i) => !i.read).length };
  } catch (e) { fail(e); return { items: [], unread: 0 }; }
}
export async function markNotificationsRead(token?: string): Promise<void> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, "update"))) return;
  try { await getDb().from("notifications").update({ read: true }).eq("read", false); } catch (e) { fail(e); }
}

// ── Do-Not-Contact ───────────────────────────────────────────────────────────
export async function listSuppressions(token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("suppressions").select("*").order("created_at", { ascending: false }).limit(300); return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
export async function addDnc(contact: { phone?: string; email?: string }, reason: string, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return false;
  await addSuppression(contact, { reason, source: "manual" }); return true;
}
export async function removeDnc(contact: { phone?: string; email?: string }, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "delete", token);
  if (!(await ok(token, "delete"))) return false;
  await removeSuppression(contact); return true;
}

// ── Templates & quick replies ────────────────────────────────────────────────
export type TemplateInput = { id?: string; kind: "whatsapp" | "email" | "quick_reply"; name: string; subject?: string; body: string; meta_name?: string; language?: string; approved?: boolean };
export async function listTemplates(kind?: string, token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { let q = getDb().from("message_templates").select("*").order("name"); if (kind) q = q.eq("kind", kind); const { data } = await q; return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
export async function saveTemplate(t: TemplateInput, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, t.id ? "update" : "create"))) return false;
  try {
    const row = { kind: t.kind, name: t.name.trim(), subject: t.subject ?? "", body: t.body, meta_name: t.meta_name ?? "", language: t.language ?? "en", approved: Boolean(t.approved), updated_at: new Date().toISOString() };
    const db = getDb();
    const { error } = t.id ? await db.from("message_templates").update(row).eq("id", t.id) : await db.from("message_templates").insert(row);
    return !error;
  } catch (e) { fail(e); return false; }
}
export async function deleteTemplate(id: string, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "delete", token);
  if (!(await ok(token, "delete"))) return false;
  try { await getDb().from("message_templates").delete().eq("id", id); return true; } catch (e) { fail(e); return false; }
}

// ── Settings ─────────────────────────────────────────────────────────────────
export async function loadCommsSettings(token?: string): Promise<CommsSettings | null> { return (await ok(token, "read")) ? getCommsSettings() : null; }
export async function saveCommsSettings(patch: Partial<CommsSettings>, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "update", token);
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "update"))) return false;
  let all = true;
  for (const [k, v] of Object.entries(patch)) all = (await saveCommsSetting(k as keyof CommsSettings, v as never)) && all;
  return all;
}

// ── Unified inbox (WhatsApp/SMS/webchat) ─────────────────────────────────────
export async function getInbox(token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("conversations").select("*").order("last_message_at", { ascending: false }).limit(100); return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
/** Total unread customer messages across all conversations (sidebar badge). */
export async function getUnreadTotal(token?: string): Promise<number> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return 0;
  try { const { data } = await getDb().from("conversations").select("unread_count").gt("unread_count", 0).limit(2000); return (data ?? []).reduce((n, r) => n + Number(r.unread_count ?? 0), 0); } catch { return 0; }
}
export async function getThread(conversationId: string, token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try {
    const db = getDb();
    await db.from("conversations").update({ unread_count: 0 }).eq("id", conversationId);
    const { data } = await db.from("messages").select("*").eq("conversation_id", conversationId).order("created_at");
    const rows = (data ?? []) as Row[];
    // Stored attachments: add their real type / name / size (media_mime, media_name, media_size; media_missing when the file is gone) so the chat
    // renders each one correctly (photo, video, voice note, document card) instead of guessing from the label.
    const ids = [...new Set(rows.map((m) => storedMediaId(String(m.media_url ?? ""))).filter((x): x is string => Boolean(x)))];
    if (ids.length) {
      const { data: meta } = await db.from("wa_media").select("id,mime,filename,size").in("id", ids);
      const byId = new Map(((meta ?? []) as Row[]).map((r) => [String(r.id), r]));
      for (const m of rows) {
        const mid = storedMediaId(String(m.media_url ?? ""));
        if (!mid) continue;
        const r = byId.get(mid);
        // No stored row: the file is gone (deleted, or saved in a database the CRM no longer uses) — say so in the chat.
        Object.assign(m, r ? { media_mime: r.mime, media_name: r.filename, media_size: r.size } : { media_missing: true });
      }
    }
    return rows;
  } catch (e) { fail(e); return []; }
}
export async function assignConversationTo(conversationId: string, assignee: string, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, "update"))) return false;
  try { await getDb().from("conversations").update({ assigned_to: assignee }).eq("id", conversationId); return true; } catch (e) { fail(e); return false; }
}
export async function listTeamNames(token?: string): Promise<string[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("team_members").select("name").order("name"); return (data ?? []).map((t) => t.name as string); } catch { return []; }
}

/** The WhatsApp line a conversation lives on, or undefined (then the contact's last line is used). Never throws. */
async function conversationWaLine(conversationId: string): Promise<number | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return undefined;
  try {
    const { data } = await getDb().from("conversations").select("wa_line").eq("id", conversationId).maybeSingle();
    const line = Number(data?.wa_line);
    return Number.isInteger(line) && line >= 1 ? line : undefined;
  } catch { return undefined; }
}

/** A HUMAN reply from the hub: text, media (image/PDF URL) or an approved WhatsApp template. Clears the 24h clock. */
export async function sendHumanMessage(p: {
  conversationId: string; channel: "whatsapp" | "sms"; phone: string; body: string; mediaUrl?: string;
  template?: { metaName: string; language: string; params: string[] };
}, token?: string): Promise<{ ok: boolean; detail?: string }> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return { ok: false, detail: "Forbidden" };
  const mediaUrl = p.channel === "sms" || p.template ? undefined : p.mediaUrl?.trim() || undefined;
  if (mediaUrl && !/^https?:\/\//i.test(mediaUrl)) return { ok: false, detail: "The attachment link must start with https://" };
  // Typed by a person: goes out from the chat's own WhatsApp line (a manual-only line accepts only this).
  const wa = p.channel === "whatsapp" ? { waLine: await conversationWaLine(p.conversationId), manual: true } : {};
  const r = p.channel === "sms" ? await sendSms(p.phone, p.body)
    : p.template ? await sendWhatsAppTemplate(p.phone, { ...p.template, fallbackBody: p.body }, wa)
    : mediaUrl ? await sendWhatsAppMedia(p.phone, mediaUrl, p.body, wa)
    : await sendWhatsApp(p.phone, p.body, wa);
  if (!r.ok) return { ok: false, detail: r.detail };
  // The chat shows the attachment from media_url: our own uploads as a same-origin path (works on every
  // domain the CRM is served from), other links as given. The text stays the caption, or "[image]" etc.
  const shownMedia = mediaUrl && storedMediaId(mediaUrl) ? mediaUrl.replace(/^https?:\/\/[^/]+/i, "") : mediaUrl;
  await logOutboundMessage({ channel: p.channel, phone: p.phone, body: mediaUrl ? p.body.trim() || mediaLabel(mediaKind(mediaUrl)) : p.body, mediaUrl: shownMedia, sentBy: "human", providerId: r.providerMessageId, mock: r.mock, waLine: r.waLine });
  await handleHumanReply({ phone: p.phone });
  return { ok: true, detail: r.mock ? "Logged (provider not configured)" : "Sent" };
}

// ── Email inbox ──────────────────────────────────────────────────────────────
export async function getEmailThreads(token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try {
    const { data } = await getDb().from("email_log").select("id,thread_key,direction,subject,body,status,opens,clicks,lead_id,created_at").order("created_at", { ascending: false }).limit(400);
    const seen = new Map<string, Row & { count: number }>();
    for (const r of (data ?? []) as Row[]) { const k = String(r.thread_key); const cur = seen.get(k); if (cur) cur.count++; else seen.set(k, { ...r, count: 1 }); }
    return [...seen.values()];
  } catch (e) { fail(e); return []; }
}
export async function getEmailThread(threadKey: string, token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("email_log").select("*").eq("thread_key", threadKey).order("created_at"); return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
export async function sendEmailReply(to: string, subject: string, body: string, token?: string): Promise<{ ok: boolean; detail?: string }> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return { ok: false, detail: "Forbidden" };
  const r = await sendEmail(to, subject, body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>"), { sentBy: "human", transactional: true });
  if (r.ok) await handleHumanReply({ email: to });
  return { ok: r.ok, detail: r.suppressed ? "This contact opted out of email" : r.detail };
}

// ── Calls ────────────────────────────────────────────────────────────────────
export async function getRecentCalls(token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("call_logs").select("*, leads(name,company)").order("created_at", { ascending: false }).limit(60); return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
export async function searchLeadsForCall(q: string, token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("leads").select("id,name,company,phone,owner").or(`name.ilike.%${q.replace(/[%,]/g, "")}%,company.ilike.%${q.replace(/[%,]/g, "")}%`).limit(8); return (data ?? []) as Row[]; } catch { return []; }
}
export async function placeCall(leadId: number, agentPhone: string, agent: string, token?: string): Promise<StartCallResult> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return { ok: false, mode: "manual", detail: "Forbidden" };
  return startClickToCall({ leadId, agentPhone, agent });
}
export async function submitCallOutcome(p: { leadId: number; outcome: CallOutcome; notes?: string; callbackAtIso?: string; callLogId?: string; agent?: string }, token?: string): Promise<{ ok: boolean; action: string }> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return { ok: false, action: "Forbidden" };
  return logCallOutcome({ leadId: p.leadId, outcome: p.outcome, notes: p.notes, callbackAt: p.callbackAtIso ? new Date(p.callbackAtIso) : null, callLogId: p.callLogId, agent: p.agent });
}
/** Returns the recording as a data URL (Twilio recordings need auth, so the browser can't fetch them directly). */
export async function getCallRecording(callLogId: string, token?: string): Promise<{ ok: boolean; dataUrl?: string; detail?: string }> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return { ok: false, detail: "Forbidden" };
  try {
    const { data } = await getDb().from("call_logs").select("recording_url").eq("id", callLogId).maybeSingle();
    const url = String(data?.recording_url ?? "");
    if (!url) return { ok: false, detail: "No recording for this call" };
    const sid = process.env.TWILIO_ACCOUNT_SID, auth = process.env.TWILIO_AUTH_TOKEN;
    const res = await fetch(/\.(mp3|wav)$/.test(url) ? url : `${url}.mp3`, sid && auth && url.includes("twilio.com") ? { headers: { Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString("base64")}` } } : undefined);
    if (!res.ok) return { ok: false, detail: `Recording fetch failed (${res.status})` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8_000_000) return { ok: false, detail: "Recording too large to preview — open it in Twilio" };
    return { ok: true, dataUrl: `data:audio/mpeg;base64,${buf.toString("base64")}` };
  } catch (e) { fail(e); return { ok: false, detail: "Could not load recording" }; }
}

// ── Reminders ────────────────────────────────────────────────────────────────
export async function listReminders(token?: string): Promise<Row[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try { const { data } = await getDb().from("reminders").select("*").order("remind_at", { ascending: false }).limit(120); return (data ?? []) as Row[]; } catch (e) { fail(e); return []; }
}
export async function addReminder(p: { title: string; body?: string; atIso: string; audience: "team" | "client"; assignee?: string; phone?: string; email?: string }, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "create", token);
  if (!(await ok(token, "create"))) return false;
  return Boolean(await createReminder({ kind: "custom", audience: p.audience, assignee: p.assignee, toPhone: p.phone ? normalizePhone(p.phone) : "", toEmail: p.email, title: p.title, body: p.body, remindAt: new Date(p.atIso) }));
}
export async function cancelReminder(id: string, token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, "update"))) return false;
  try { await getDb().from("reminders").update({ status: "cancelled" }).eq("id", id).eq("status", "pending"); return true; } catch (e) { fail(e); return false; }
}

// ── Follow-up sequence editor ────────────────────────────────────────────────
export async function loadSequence(token?: string): Promise<{ name: string; steps: SequenceStep[]; durationDays: number; custom: boolean } | null> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return null;
  try {
    const { data } = await getDb().from("followup_sequences").select("*").eq("is_default", true).maybeSingle();
    if (data?.steps?.length) return { name: data.name as string, steps: data.steps as SequenceStep[], durationDays: data.duration_days as number, custom: true };
  } catch (e) { fail(e); }
  return { name: DEFAULT_SEQUENCE.name, steps: DEFAULT_SEQUENCE.steps, durationDays: DEFAULT_SEQUENCE.durationDays, custom: false };
}
/** Saves the default sequence. Applies to NEW enrollments only — in-flight leads keep their own snapshot. */
export async function saveSequence(steps: SequenceStep[], token?: string): Promise<{ ok: boolean; detail?: string }> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, "update"))) return { ok: false, detail: "Forbidden" };
  const clean = steps.filter((s) => s.body.trim()).map((s) => ({ ...s, atHours: Math.max(0, Math.round(Number(s.atHours) || 0)) })).sort((a, b) => a.atHours - b.atHours);
  if (!clean.length) return { ok: false, detail: "Add at least one step" };
  try {
    const durationDays = Math.max(1, Math.ceil(clean[clean.length - 1].atHours / 24));
    const { error } = await getDb().from("followup_sequences").upsert({ key: "custom-default", name: "Custom sequence", steps: clean, duration_days: durationDays, is_default: true, updated_at: new Date().toISOString() }, { onConflict: "key" });
    return { ok: !error, detail: error?.message };
  } catch (e) { fail(e); return { ok: false, detail: String(e) }; }
}
export async function resetSequence(token?: string): Promise<boolean> {
  await requirePermission("whatsapp", "update", token);
  if (!(await ok(token, "update"))) return false;
  try { await getDb().from("followup_sequences").delete().eq("key", "custom-default"); return true; } catch { return false; }
}

// ── Reports ──────────────────────────────────────────────────────────────────
export interface CommsReport {
  funnel: { enrolled: number; active: number; replied: number; paymentReady: number; won: number; stopped: number; completed: number; replyRate: number; conversionRate: number };
  steps: { step: number; channel: string; sent: number; replies: number; replyRate: number }[];
  messages: { total: number; delivered: number; read: number; failed: number; mock: number };
  email: { sent: number; delivered: number; opened: number; clicked: number; bounced: number; complained: number };
  calls: { total: number; byOutcome: Record<string, number> };
  dncCount: number;
}
export async function getCommsReport(token?: string): Promise<CommsReport | null> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return null;
  try {
    const db = getDb();
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const [{ data: enr }, { data: ev }, { data: msgs }, { data: mails }, { data: calls }, { count: dnc }] = await Promise.all([
      db.from("followup_enrollments").select("id,status").limit(5000),
      db.from("followup_events").select("enrollment_id,kind,channel,detail,created_at").in("kind", ["step_sent", "call_task", "inbound_reply"]).gte("created_at", since).order("created_at").limit(20000),
      db.from("messages").select("status").eq("direction", "outbound").gte("created_at", since).limit(20000),
      db.from("email_log").select("status,opens,clicks").eq("direction", "outbound").gte("created_at", since).limit(20000),
      db.from("call_logs").select("outcome").gte("created_at", since).limit(5000),
      db.from("suppressions").select("id", { count: "exact", head: true }),
    ]);
    const e = (enr ?? []) as Row[];
    const by = (s: string) => e.filter((x) => x.status === s).length;
    const replied = new Set((ev ?? []).filter((x) => x.kind === "inbound_reply").map((x) => x.enrollment_id)).size;
    const enrolled = e.length;

    // Per step: replies that arrived after the step was sent (and before the next one), attributed to the latest step.
    const stepStats = new Map<number, { channel: string; sent: number; replies: number }>();
    const lastStep = new Map<string, number>();
    for (const x of (ev ?? []) as Row[]) {
      if (x.kind === "inbound_reply") { const s = lastStep.get(x.enrollment_id as string); if (s) stepStats.get(s)!.replies++; continue; }
      const m = String(x.detail ?? "").match(/Step (\d+)\//); if (!m) continue;
      const n = Number(m[1]); const cur = stepStats.get(n) ?? { channel: String(x.channel), sent: 0, replies: 0 };
      cur.sent++; stepStats.set(n, cur); lastStep.set(x.enrollment_id as string, n);
    }
    const cnt = (arr: Row[] | null, f: (r: Row) => boolean) => (arr ?? []).filter(f).length;
    const byOutcome: Record<string, number> = {};
    for (const c of (calls ?? []) as Row[]) if (c.outcome) byOutcome[String(c.outcome)] = (byOutcome[String(c.outcome)] ?? 0) + 1;

    return {
      funnel: { enrolled, active: by("active"), replied, paymentReady: by("payment_ready"), won: by("won"), stopped: by("stopped"), completed: by("completed"), replyRate: enrolled ? Math.round((replied / enrolled) * 100) : 0, conversionRate: enrolled ? Math.round(((by("won") + by("payment_ready")) / enrolled) * 100) : 0 },
      steps: [...stepStats.entries()].sort((a, b) => a[0] - b[0]).map(([step, v]) => ({ step, channel: v.channel, sent: v.sent, replies: v.replies, replyRate: v.sent ? Math.round((v.replies / v.sent) * 100) : 0 })),
      messages: { total: (msgs ?? []).length, delivered: cnt(msgs as Row[], (m) => m.status === "delivered"), read: cnt(msgs as Row[], (m) => m.status === "read"), failed: cnt(msgs as Row[], (m) => m.status === "failed"), mock: cnt(msgs as Row[], (m) => m.status === "mock") },
      email: { sent: (mails ?? []).length, delivered: cnt(mails as Row[], (m) => m.status === "delivered"), opened: cnt(mails as Row[], (m) => Number(m.opens) > 0), clicked: cnt(mails as Row[], (m) => Number(m.clicks) > 0), bounced: cnt(mails as Row[], (m) => m.status === "bounced"), complained: cnt(mails as Row[], (m) => m.status === "complained") },
      calls: { total: (calls ?? []).length, byOutcome },
      dncCount: dnc ?? 0,
    };
  } catch (e) { fail(e); return null; }
}

// ── WhatsApp lines (connected numbers) for the inbox filter ──────────────────
export type WaLineInfo = { line: number; number: string; state: string; /** CRM never sends from this number. */ receiveOnly?: boolean; /** Sends only replies typed in the CRM, nothing automatic. */ manualOnly?: boolean; /** "online" / last seen, when another line watches this number. */ presence?: WaPresence };
const PRESENCE_STATUSES = new Set<WaPresence["status"]>(["online", "typing", "recording", "offline", "unknown"]);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Each WhatsApp QR line with the number linked on it (empty when not linked). */
export async function getWaLineNumbers(token?: string): Promise<WaLineInfo[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try {
    const env = await waEnv();
    if (whatsappProvider(env) !== "qr" || !env.WHATSAPP_QR_SECRET) return [];
    const ro = receiveOnlyNumbers(env), mo = manualOnlyNumbers(env);
    // A line can watch other numbers' presence (WHATSAPP_QR_WATCH_PRESENCE) — attach it to the line with that number.
    const seen = new Map<string, WaPresence>();
    const phoneActive = new Map<number, number>(); // line → last activity of its own phone, as that line reports it
    const lines: WaLineInfo[] = await Promise.all(qrLines(env).map(async (url, i) => {
      try {
        const r = await fetch(`${url}/status`, { headers: { Authorization: `Bearer ${env.WHATSAPP_QR_SECRET}` }, signal: AbortSignal.timeout(4_000) });
        const j = (await r.json().catch(() => ({}))) as { me?: string | null; state?: string; receiveOnly?: boolean; manualOnly?: boolean; phoneActiveAt?: unknown; watched?: Record<string, { presence?: string; lastSeen?: unknown; at?: unknown }> };
        const number = String(j.me ?? "").split(":")[0].split("@")[0].replace(/\D/g, "");
        const pa = num(j.phoneActiveAt);
        if (pa != null) phoneActive.set(i + 1, pa);
        if (j.state === "open" && j.watched && typeof j.watched === "object") {
          for (const [key, p] of Object.entries(j.watched)) {
            const n = key.replace(/\D/g, "");
            const status = PRESENCE_STATUSES.has(p?.presence as WaPresence["status"]) ? (p.presence as WaPresence["status"]) : "unknown";
            const next: WaPresence = { status, lastSeen: num(p?.lastSeen), at: num(p?.at) };
            const prev = seen.get(n);
            if (n && (!prev || (next.at ?? 0) > (prev.at ?? 0))) seen.set(n, next);
          }
        }
        return { line: i + 1, number, state: String(j.state ?? "unknown"), receiveOnly: Boolean(j.receiveOnly) || (number !== "" && ro.includes(number)), manualOnly: Boolean(j.manualOnly) || (number !== "" && mo.includes(number)) };
      } catch {
        return { line: i + 1, number: "", state: "unreachable" };
      }
    }));
    // A watched line's own phone activity (see withPhoneActivity): the last message typed on it, or the last chat it
    // opened as that line reports it — keeps "last seen" right when WhatsApp stops pushing presence.
    const db = getDb();
    return await Promise.all(lines.map(async (l) => {
      if (!l.number || !seen.has(l.number)) return l;
      const { data } = await db.from("messages").select("created_at").eq("wa_line", l.line).eq("direction", "outbound").eq("sent_by", "phone")
        .order("created_at", { ascending: false }).limit(1);
      const typed = data?.[0]?.created_at ? Date.parse(String(data[0].created_at)) : NaN;
      const at = Math.max(Number.isFinite(typed) ? typed : 0, phoneActive.get(l.line) ?? 0);
      return { ...l, presence: withPhoneActivity(seen.get(l.number), at > 0 ? at : null) };
    }));
  } catch (e) { fail(e); return []; }
}

// ── Chat history import (receive-only / monitoring numbers) ───────────────────
/**
 * Asks the phone behind a receive-only line for a chat's older messages (both directions). They arrive a few
 * seconds later through the QR service and are stored at their original time. Nothing is sent to the customer.
 */
export async function requestChatHistory(conversationId: string, token?: string): Promise<{ ok: boolean; error?: string }> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return { ok: false, error: "Your role can't load chat history." };
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { ok: false, error: "Unknown chat." };
  try {
    const env = await waEnv();
    if (whatsappProvider(env) !== "qr" || !env.WHATSAPP_QR_SECRET) return { ok: false, error: "History import needs a QR-linked WhatsApp number." };
    const db = getDb();
    const { data: conv } = await db.from("conversations").select("contact_phone,wa_line").eq("id", conversationId).maybeSingle();
    const line = Number(conv?.wa_line) || 1;
    const url = qrLines(env)[line - 1];
    const to = String(conv?.contact_phone ?? "").replace(/\D/g, "");
    if (!url || !to) return { ok: false, error: "This chat isn't on a linked WhatsApp number." };
    // Anchor = the newest message that exists on that phone (received on, or typed on, this line).
    const { data: rows } = await db.from("messages").select("provider_message_id,direction,created_at,wa_line,sent_by")
      .eq("conversation_id", conversationId).not("provider_message_id", "is", null).order("created_at", { ascending: false }).limit(50);
    const list = (rows ?? []) as Row[];
    const onPhone = (r: Row) => r.direction === "inbound" || r.sent_by === "phone";
    const anchor = list.find((r) => onPhone(r) && Number(r.wa_line) === line) ?? list.find(onPhone);
    if (!anchor) return { ok: false, error: "No message from this chat to start from yet — history loads once one message has come in." };
    const res = await fetch(`${url}/history`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.WHATSAPP_QR_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, id: String(anchor.provider_message_id), fromMe: anchor.direction === "outbound", ts: new Date(String(anchor.created_at)).getTime(), count: 200 }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const j = res ? ((await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }) : {};
    if (!res || !res.ok || j.ok === false) return { ok: false, error: `WhatsApp didn't return the history${j.error ? `: ${j.error}` : ""}.` };
    return { ok: true };
  } catch (e) { fail(e); return { ok: false, error: "Couldn't request the history." }; }
}

// ── Deleting chats / messages ────────────────────────────────────────────────
/** WhatsApp lets the sender delete a message for everyone for about two days; stay inside that. */
const DELETE_FOR_EVERYONE_MS = 48 * 60 * 60 * 1000;

/** Whether a stored message can still be deleted on the customer's phone too. */
function canDeleteForEveryone(m: Row, provider: string): boolean {
  return m.direction === "outbound" && provider === "qr" && Boolean(m.provider_message_id) && m.status !== "mock" && m.status !== "deleted"
    && Date.now() - new Date(String(m.created_at)).getTime() < DELETE_FOR_EVERYONE_MS;
}

/** For the inbox: which messages in a thread offer "Delete for everyone". */
export async function deletableForEveryone(conversationId: string, token?: string): Promise<string[]> {
  await requirePermission("whatsapp", "read", token);
  if (!(await ok(token, "read"))) return [];
  try {
    const provider = whatsappProvider(await waEnv());
    const { data } = await getDb().from("messages").select("id,direction,provider_message_id,status,created_at").eq("conversation_id", conversationId).eq("direction", "outbound").limit(500);
    return ((data ?? []) as Row[]).filter((m) => canDeleteForEveryone(m, provider)).map((m) => String(m.id));
  } catch (e) { fail(e); return []; }
}

/**
 * Deletes one message. `forEveryone` also removes it from the customer's WhatsApp (own messages, ≤ 48 h,
 * QR-linked numbers only) and leaves a "deleted" marker in the CRM; otherwise it's removed from the CRM only.
 */
export async function deleteMessage(messageId: string, forEveryone: boolean, token?: string): Promise<{ ok: boolean; error?: string }> {
  await requirePermission("whatsapp", "delete", token);
  if (!(await ok(token, "delete"))) return { ok: false, error: "Your role can't delete messages." };
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return { ok: false, error: "Unknown message." };
  try {
    const db = getDb();
    const { data: m } = await db.from("messages").select("id,conversation_id,direction,provider_message_id,status,created_at,wa_line").eq("id", messageId).maybeSingle();
    if (!m) return { ok: false, error: "Message not found." };
    if (!forEveryone) {
      const { error } = await db.from("messages").delete().eq("id", messageId);
      return error ? { ok: false, error: "Couldn't delete the message." } : { ok: true };
    }
    const env = await waEnv();
    if (!canDeleteForEveryone(m as Row, whatsappProvider(env))) return { ok: false, error: "This message can only be removed from the CRM (WhatsApp allows deleting your own messages for everyone for about 2 days)." };
    const { data: conv } = await db.from("conversations").select("contact_phone,wa_line").eq("id", String(m.conversation_id)).maybeSingle();
    const lines = qrLines(env);
    const line = Number(m.wa_line) || Number(conv?.wa_line) || 1;
    if (await isReceiveOnlyLine(env, line)) return { ok: false, error: "This number is receive-only — the CRM never sends anything from it. Delete it from the phone, or remove it from the CRM only." };
    const url = lines[line - 1] ?? lines[0];
    const to = String(conv?.contact_phone ?? "").replace(/\D/g, "");
    if (!url || !to) return { ok: false, error: "WhatsApp isn't connected." };
    const res = await fetch(`${url}/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.WHATSAPP_QR_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, id: String(m.provider_message_id) }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const j = res ? ((await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }) : {};
    if (!res || !res.ok || j.ok === false) return { ok: false, error: `WhatsApp didn't delete it${j.error ? `: ${j.error}` : ""}.` };
    await db.from("messages").update({ body: "", media_url: null, status: "deleted" }).eq("id", messageId);
    return { ok: true };
  } catch (e) { fail(e); return { ok: false, error: "Couldn't delete the message." }; }
}

/** Removes a whole chat (and its messages) from the CRM. Nothing is deleted on WhatsApp itself. */
export async function deleteConversation(conversationId: string, token?: string): Promise<{ ok: boolean; error?: string }> {
  await requirePermission("whatsapp", "delete", token);
  if (!(await ok(token, "delete"))) return { ok: false, error: "Your role can't delete chats." };
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return { ok: false, error: "This chat can't be deleted." };
  try {
    const { data, error } = await getDb().from("conversations").delete().eq("id", conversationId).select("id");
    if (error || !data?.length) return { ok: false, error: "Couldn't delete the chat." };
    return { ok: true };
  } catch (e) { fail(e); return { ok: false, error: "Couldn't delete the chat." }; }
}
