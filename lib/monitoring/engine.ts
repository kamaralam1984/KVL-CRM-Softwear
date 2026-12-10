// Sales-line monitoring for the company WhatsApp numbers the CRM watches (manual-only / receive-only lines):
//   • unanswered customers   — cron: a customer's message has had no reply for MONITOR_UNANSWERED_MIN (30) min
//   • daily summary          — cron: once a day after MONITOR_SUMMARY_HOUR (20:00 IST)
//   • deleted / edited       — QR service event: a message in a monitored chat was deleted for everyone or edited
//   • lead leakage           — a message typed on the monitored phone carries another number / UPI / bank / pay link
// Every event is stored once in wa_monitor_events (unique kind+ref → retries never alert twice) and raised with
// notifyTeam (bell + the team alert WhatsApp/e-mail). Alerts only — nothing is ever sent to a customer.
// Server-only. Never throws.
import { getDb, dbConfigured } from "@/lib/db";
import { notifyTeam } from "@/lib/notify/team";
import { waEnv } from "@/lib/whatsapp/config";
import { monitoredLines, outboundNumbers, manualOnlyNumbers, receiveOnlyNumbers } from "@/lib/messaging/whatsappProviders";
import { detectLeakage, LEAK_LABELS } from "./leakage";
import { lineReport, fmtMinutes, istParts, istMidnight, type MonitorMsg } from "./report";

const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : d);
const UNANSWERED_MIN = () => num(process.env.MONITOR_UNANSWERED_MIN, 30);
const ALERT_FROM_H = () => num(process.env.MONITOR_ALERT_FROM_HOUR, 9);   // IST; no "waiting" alerts at night
const ALERT_TO_H = () => num(process.env.MONITOR_ALERT_TO_HOUR, 21);
const SUMMARY_H = () => num(process.env.MONITOR_SUMMARY_HOUR, 20);
const ist = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

export interface MonitorEvent { kind: string; ref: string; line?: number | null; conversationId?: string | null; title: string; body?: string; data?: Record<string, unknown> }

/** Stores the event; true only the FIRST time (kind, ref) is seen. */
export async function recordMonitorEvent(e: MonitorEvent): Promise<boolean> {
  if (!dbConfigured()) return false;
  const { rows, error } = await getDb().sql<{ id: string }>(
    `insert into wa_monitor_events (kind, ref, line, conversation_id, title, body, data) values ($1, $2, $3, $4, $5, $6, $7::jsonb)
     on conflict (kind, ref) do nothing returning id`,
    [e.kind, e.ref.slice(0, 300), e.line ?? null, e.conversationId ?? null, e.title.slice(0, 300), (e.body ?? "").slice(0, 2000), JSON.stringify(e.data ?? {})],
  );
  if (error) { console.error("[monitor] event insert failed:", error.message); return false; }
  return rows.length > 0;
}
async function raise(e: MonitorEvent): Promise<void> {
  if (await recordMonitorEvent(e)) await notifyTeam({ kind: `whatsapp_monitor_${e.kind}`, priority: "high", title: e.title, body: e.body });
}

/** Lines being monitored + every company number (never "leakage" when mentioned). */
export async function monitorContext(): Promise<{ lines: number[]; companyNumbers: string[] }> {
  try {
    const env = await waEnv();
    const { lines, numbers } = await monitoredLines(env);
    return { lines, companyNumbers: [...numbers.values(), ...outboundNumbers(env), ...manualOnlyNumbers(env), ...receiveOnlyNumbers(env)] };
  } catch { return { lines: [], companyNumbers: [] }; }
}

async function contactLabel(conversationId: string | null, phone?: string): Promise<{ id: string | null; label: string }> {
  if (conversationId) {
    const { rows } = await getDb().sql<{ contact_name: string | null; contact_phone: string | null }>("select contact_name, contact_phone from conversations where id = $1", [conversationId]);
    const c = rows[0];
    if (c) return { id: conversationId, label: [c.contact_name, c.contact_phone].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ") || "a customer" };
  }
  return { id: conversationId, label: phone ? `+${phone.replace(/\D/g, "")}` : "a customer" };
}
const quote = (s: string, n = 300) => `"${s.replace(/\s+/g, " ").trim().slice(0, n)}${s.length > n ? "…" : ""}"`;

// ── Lead leakage (a message typed on the monitored phone) ─────────────────────────────────────────────────────────
export async function checkPhoneMessageLeakage(p: { line: number; contactPhone: string; text: string; messageId?: string }): Promise<void> {
  try {
    if (!p.text || !dbConfigured()) return;
    const ctx = await monitorContext();
    if (!ctx.lines.includes(p.line)) return;
    const hits = detectLeakage(p.text, [...ctx.companyNumbers, p.contactPhone]);
    if (!hits.length) return;
    const digits = p.contactPhone.replace(/\D/g, "");
    const { rows } = await getDb().sql<{ id: string }>("select id from conversations where channel = 'whatsapp' and contact_phone like $1 order by last_message_at desc nulls last limit 1", [`%${digits.slice(-10)}`]);
    const who = await contactLabel(rows[0]?.id ?? null, digits);
    await raise({
      kind: "leak", ref: p.messageId || `${digits}:${p.text.slice(0, 80)}`, line: p.line, conversationId: who.id,
      title: `🚩 WhatsApp line ${p.line}: possible lead leakage to ${who.label}`,
      body: `Sent from the phone at ${ist(new Date())} — contains ${[...new Set(hits.map((h) => LEAK_LABELS[h.kind]))].join(", ")}: ${hits.map((h) => h.match).join(", ")}\nMessage: ${quote(p.text)}`,
      data: { hits, text: p.text.slice(0, 2000) },
    });
  } catch (err) { console.error("[monitor] leakage check failed:", err); }
}

// ── Deleted / edited messages (event from the QR service) ────────────────────────────────────────────────────────
export async function onMessageDeletedOrEdited(p: { line: number; event: "deleted" | "edited"; chat: string; id: string; fromMe: boolean; text?: string }): Promise<void> {
  try {
    if (!dbConfigured() || !/^[A-Za-z0-9]{6,64}$/.test(p.id)) return;
    const { rows } = await getDb().sql<{ body: string | null; conversation_id: string | null; created_at: string }>(
      "select body, conversation_id, created_at from messages where provider_message_id = $1 order by created_at limit 1", [p.id]);
    const orig = rows[0];
    const who = await contactLabel(orig?.conversation_id ?? null, p.chat);
    const by = p.fromMe ? "The salesperson" : "The customer";
    const original = orig?.body ? `Original (${ist(new Date(orig.created_at))}): ${quote(orig.body)}` : "Original: not in the CRM.";
    await raise({
      kind: p.event, ref: p.event === "edited" ? `${p.id}:${(p.text ?? "").slice(0, 100)}` : p.id, line: p.line, conversationId: who.id,
      title: p.event === "deleted"
        ? `🗑 WhatsApp line ${p.line}: ${by.toLowerCase()} deleted a message (chat with ${who.label})`
        : `✏️ WhatsApp line ${p.line}: ${by.toLowerCase()} edited a message (chat with ${who.label})`,
      body: `${by} ${p.event === "deleted" ? "deleted it for everyone" : "edited it"} at ${ist(new Date())}. ${original}${p.event === "edited" && p.text ? `\nNew text: ${quote(p.text)}` : ""}\nThe CRM keeps the original message.`,
      data: { messageId: p.id, fromMe: p.fromMe, original: orig?.body ?? null, newText: p.text ?? null },
    });
  } catch (err) { console.error("[monitor] delete/edit event failed:", err); }
}

// ── Cron: unanswered customers + daily summary ───────────────────────────────────────────────────────────────────
async function lineMessages(lines: number[], since: Date): Promise<(MonitorMsg & { wa_line: number })[]> {
  const { rows } = await getDb().sql<MonitorMsg & { wa_line: number }>(
    `select m.conversation_id, m.direction, m.sent_by, m.created_at, c.wa_line
       from messages m join conversations c on c.id = m.conversation_id
      where c.channel = 'whatsapp' and c.wa_line = any($1::int[]) and m.created_at >= $2
      order by m.created_at`, [lines, since.toISOString()]);
  return rows;
}

export async function checkUnanswered(now: Date, lines: number[]): Promise<number> {
  const { hour } = istParts(now);
  if (hour < ALERT_FROM_H() || hour >= ALERT_TO_H()) return 0;
  const msgs = await lineMessages(lines, new Date(now.getTime() - 24 * 3_600_000));
  const fresh: { line: number; label: string; waitingMin: number; since: Date }[] = [];
  for (const line of lines) {
    const r = lineReport(msgs.filter((m) => m.wa_line === line), { now, unansweredAfterMin: UNANSWERED_MIN() });
    for (const u of r.unanswered) {
      const who = await contactLabel(u.conversation_id);
      const isNew = await recordMonitorEvent({
        kind: "unanswered", ref: `${u.conversation_id}:${u.since.toISOString()}`, line, conversationId: u.conversation_id,
        title: `⏰ WhatsApp line ${line}: ${who.label} waiting ${fmtMinutes(u.waitingMin)}`,
        body: `Customer's message at ${ist(u.since)} has no reply yet.`,
      });
      if (isNew) fresh.push({ line, label: who.label, waitingMin: u.waitingMin, since: u.since });
    }
  }
  if (fresh.length) {
    const lineList = [...new Set(fresh.map((f) => f.line))].join(", ");
    await notifyTeam({
      kind: "whatsapp_monitor_unanswered", priority: "high",
      title: `⏰ WhatsApp line ${lineList}: ${fresh.length} customer${fresh.length > 1 ? "s" : ""} waiting > ${UNANSWERED_MIN()} min for a reply`,
      body: fresh.slice(0, 10).map((f) => `• ${f.label} — since ${ist(f.since)} (${fmtMinutes(f.waitingMin)})`).join("\n") + (fresh.length > 10 ? `\n…and ${fresh.length - 10} more (WhatsApp ▸ Monitor)` : ""),
    });
  }
  return fresh.length;
}

export interface LineDay { line: number; number: string; report: ReturnType<typeof lineReport>; events: Record<string, number> }
/** Today's (IST) report per monitored line, plus today's monitor event counts. */
export async function todayReports(now: Date, ctx?: { lines: number[]; numbers?: Map<number, string> }): Promise<LineDay[]> {
  const env = await waEnv();
  const { lines, numbers } = ctx?.numbers ? { lines: ctx.lines, numbers: ctx.numbers } : await monitoredLines(env);
  if (!lines.length) return [];
  const from = istMidnight(now);
  const msgs = await lineMessages(lines, from);
  const { rows: ev } = await getDb().sql<{ line: number | null; kind: string; n: number }>(
    "select line, kind, count(*)::int n from wa_monitor_events where created_at >= $1 group by 1, 2", [from.toISOString()]);
  return lines.map((line) => ({
    line, number: numbers.get(line) ?? "",
    report: lineReport(msgs.filter((m) => m.wa_line === line), { now, unansweredAfterMin: UNANSWERED_MIN() }),
    events: Object.fromEntries(ev.filter((e) => e.line === line || e.line == null).map((e) => [e.kind, e.n])),
  }));
}

export function summaryText(d: LineDay): string {
  const r = d.report, e = d.events;
  const t = (x: Date | null) => (x ? ist(x) : "—");
  return [
    `📊 Line ${d.line}${d.number ? ` (+${d.number})` : ""} — today`,
    `• Customer messages: ${r.inbound} · replies: ${r.replies} · chats: ${r.chats}`,
    `• First reply time: avg ${fmtMinutes(r.avgResponseMin)}, median ${fmtMinutes(r.medianResponseMin)}`,
    `• Still waiting > ${UNANSWERED_MIN()} min: ${r.unanswered.length}`,
    `• Active: first reply ${t(r.firstActivity)}, last reply ${t(r.lastActivity)}`,
    `• Alerts today: last seen hidden ${e.privacy ?? 0} · deleted ${e.deleted ?? 0} · edited ${e.edited ?? 0} · leakage ${e.leak ?? 0} · waiting ${e.unanswered ?? 0}`,
    `• Clients blocked today: ${e.blocked ?? 0} · unblocked: ${e.unblocked ?? 0}`,
  ].join("\n");
}

export async function dailySummary(now: Date, lines: number[]): Promise<boolean> {
  if (istParts(now).hour < SUMMARY_H()) return false;
  const date = istParts(now).date;
  const days = await todayReports(now, { lines });
  if (!days.length) return false;
  const body = days.map(summaryText).join("\n\n");
  const isNew = await recordMonitorEvent({ kind: "daily_summary", ref: date, title: `📊 WhatsApp sales lines — summary ${date}`, body });
  if (isNew) await notifyTeam({ kind: "whatsapp_monitor_summary", priority: "high", title: `📊 WhatsApp sales lines — daily summary (${date})`, body });
  return isNew;
}

/** Called by the 5-minute cron. */
export async function runMonitor(now = new Date()): Promise<{ lines: number[]; unanswered: number; summary: boolean }> {
  try {
    if (!dbConfigured()) return { lines: [], unanswered: 0, summary: false };
    const { lines } = await monitorContext();
    if (!lines.length) return { lines, unanswered: 0, summary: false };
    const unanswered = await checkUnanswered(now, lines);
    const summary = await dailySummary(now, lines);
    return { lines, unanswered, summary };
  } catch (err) {
    console.error("[monitor] run failed:", err);
    return { lines: [], unanswered: 0, summary: false };
  }
}
