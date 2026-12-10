// Blocked clients on monitored WhatsApp lines. The QR service reports block / unblock as they happen and the full
// block list on connect and every 30 min ("set"), so a block made while the CRM was down is still caught.
// wa_blocks keeps the history (one row per block, closed on unblock); conversations.wa_blocked_at marks the chat.
// The first full list of a line is stored quietly (already blocked before monitoring started). Server-only. Never throws.
import { getDb, dbConfigured } from "@/lib/db";
import { notifyTeam } from "@/lib/notify/team";
import { recordMonitorEvent } from "./engine";

const ist = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const clean = (nums: string[]) => [...new Set(nums.map((n) => String(n ?? "").replace(/\D/g, "")).filter((n) => n.length >= 8 && n.length <= 15))];
const ten = (col: string) => `right(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), 10)`;

async function chatInfo(phone: string): Promise<{ id: string | null; label: string; last: string }> {
  const db = getDb();
  const { rows } = await db.sql<{ id: string; contact_name: string | null }>(
    `select id, contact_name from conversations where channel = 'whatsapp' and ${ten("contact_phone")} = right($1, 10) order by last_message_at desc nulls last limit 1`, [phone]);
  const c = rows[0];
  const num = `+${phone}`;
  const label = c?.contact_name && c.contact_name.replace(/\D/g, "").slice(-10) !== phone.slice(-10) ? `${c.contact_name} (${num})` : num;
  if (!c) return { id: null, label, last: "" };
  const { rows: m } = await db.sql<{ body: string | null; direction: string; created_at: string }>(
    "select body, direction, created_at from messages where conversation_id = $1 order by created_at desc limit 1", [c.id]);
  const last = m[0] ? `Last message (${m[0].direction === "inbound" ? "client" : "salesperson"}, ${ist(new Date(m[0].created_at))}): "${String(m[0].body ?? "").replace(/\s+/g, " ").slice(0, 200)}"` : "";
  return { id: c.id, label, last };
}
async function markChats(phone: string, blockedAt: Date | null): Promise<void> {
  await getDb().sql(`update conversations set wa_blocked_at = $2 where channel = 'whatsapp' and ${ten("contact_phone")} = right($1, 10)`, [phone, blockedAt?.toISOString() ?? null]);
}

async function blocked(line: number, phone: string, now: Date, initial: boolean): Promise<boolean> {
  const { rows } = await getDb().sql<{ id: string }>(
    "insert into wa_blocks (line, phone, blocked_at, initial) values ($1, $2, $3, $4) on conflict (line, phone) where unblocked_at is null do nothing returning id",
    [line, phone, now.toISOString(), initial]);
  if (!rows.length) return false; // already blocked
  await markChats(phone, now);
  if (initial) return true;
  const who = await chatInfo(phone);
  const title = `🚫 WhatsApp line ${line}: salesperson blocked ${who.label} (${ist(now)})`;
  if (await recordMonitorEvent({ kind: "blocked", ref: `${line}:${phone}:${now.toISOString()}`, line, conversationId: who.id, title, body: who.last, data: { phone } })) {
    await notifyTeam({ kind: "whatsapp_monitor_blocked", priority: "high", title, body: who.last || undefined });
  }
  return true;
}
async function unblocked(line: number, phone: string, now: Date): Promise<boolean> {
  const { rows } = await getDb().sql<{ blocked_at: string }>(
    "update wa_blocks set unblocked_at = $3 where line = $1 and phone = $2 and unblocked_at is null returning blocked_at", [line, phone, now.toISOString()]);
  if (!rows.length) return false;
  const { rows: still } = await getDb().sql("select 1 from wa_blocks where phone = $1 and unblocked_at is null limit 1", [phone]);
  if (!still.length) await markChats(phone, null); // not blocked on any other monitored line
  const who = await chatInfo(phone);
  const title = `✅ WhatsApp line ${line}: salesperson unblocked ${who.label} (${ist(now)})`;
  const body = `Was blocked since ${ist(new Date(rows[0].blocked_at))}.`;
  if (await recordMonitorEvent({ kind: "unblocked", ref: `${line}:${phone}:${now.toISOString()}`, line, conversationId: who.id, title, body, data: { phone } })) {
    await notifyTeam({ kind: "whatsapp_monitor_blocked", priority: "high", title, body });
  }
  return true;
}

/**
 * mode "add" / "remove" = live change; "set" = the line's current block list. `total` = how many contacts the phone
 * has blocked: when some of them have no known number yet (WhatsApp lists them only by LID) the list is incomplete,
 * so it may add blocks but never closes one (a missing number must not look like an unblock).
 */
export async function onBlocklist(line: number, mode: "set" | "add" | "remove", numbers: string[], now = new Date(), total?: number): Promise<{ blocked: number; unblocked: number }> {
  const out = { blocked: 0, unblocked: 0 };
  try {
    if (!dbConfigured()) return out;
    const nums = clean(numbers);
    if (mode === "add") { for (const n of nums) if (await blocked(line, n, now, false)) out.blocked++; return out; }
    if (mode === "remove") { for (const n of nums) if (await unblocked(line, n, now)) out.unblocked++; return out; }
    // set: reconcile with what is stored
    const { rows: synced } = await getDb().sql("select 1 from wa_monitor_events where kind = 'blocklist_synced' and ref = $1", [String(line)]);
    const first = !synced.length;
    const { rows: open } = await getDb().sql<{ phone: string }>("select phone from wa_blocks where line = $1 and unblocked_at is null", [line]);
    const openSet = new Set(open.map((r) => r.phone)), now_ = new Set(nums);
    for (const n of nums) if (!openSet.has(n) && (await blocked(line, n, now, first))) out.blocked++;
    const complete = total == null || nums.length >= total;
    if (complete) for (const n of openSet) if (!now_.has(n) && (await unblocked(line, n, now))) out.unblocked++;
    if (total != null) { // remember how many the phone has blocked, incl. those WhatsApp lists without a number
      await getDb().sql("update wa_monitor_events set data = data || jsonb_build_object('total', $2::int, 'withNumber', $3::int, 'at', now()) where kind = 'blocklist_synced' and ref = $1", [String(line), total, nums.length]);
    }
    if (first) {
      await recordMonitorEvent({
        kind: "blocklist_synced", ref: String(line), line,
        title: `🚫 WhatsApp line ${line}: ${nums.length} contact${nums.length === 1 ? " was" : "s were"} already blocked when monitoring started`,
        body: nums.length ? "Listed in WhatsApp ▸ Monitor ▸ Blocked clients. New blocks and unblocks raise an alert from now on." : "",
        data: total != null ? { total, withNumber: nums.length } : {},
      });
    }
    return out;
  } catch (err) {
    console.error("[monitor] blocklist failed:", err);
    return out;
  }
}

export interface BlockedClient { line: number; phone: string; name: string | null; since: string; initial: boolean }

/** Per line: how many contacts the phone has blocked in total (some WhatsApp lists only by LID, without a number). */
export async function blockTotals(lines: number[]): Promise<{ line: number; total: number; withNumber: number }[]> {
  if (!dbConfigured() || !lines.length) return [];
  const { rows } = await getDb().sql<{ ref: string; total: number | null; with_number: number | null }>(
    "select ref, (data->>'total')::int total, (data->>'withNumber')::int with_number from wa_monitor_events where kind = 'blocklist_synced' and ref = any($1)", [lines.map(String)]);
  return rows.filter((r) => r.total != null).map((r) => ({ line: Number(r.ref), total: Number(r.total), withNumber: Number(r.with_number ?? 0) }));
}
export async function currentlyBlocked(lines: number[]): Promise<BlockedClient[]> {
  if (!dbConfigured() || !lines.length) return [];
  const { rows } = await getDb().sql<{ line: number; phone: string; blocked_at: string; initial: boolean; contact_name: string | null }>(
    `select b.line, b.phone, b.blocked_at, b.initial,
            (select c.contact_name from conversations c where c.channel = 'whatsapp' and ${ten("c.contact_phone")} = right(b.phone, 10) order by c.last_message_at desc nulls last limit 1) contact_name
       from wa_blocks b where b.line = any($1::int[]) and b.unblocked_at is null order by b.blocked_at desc limit 200`, [lines]);
  return rows.map((r) => ({ line: r.line, phone: r.phone, name: r.contact_name, since: new Date(r.blocked_at).toISOString(), initial: r.initial }));
}
