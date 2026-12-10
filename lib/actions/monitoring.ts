"use server";
// WhatsApp ▸ Monitor — today's activity report per monitored sales line + the monitoring event history.
// Admins only (settings:admin): this is staff monitoring, not something every WhatsApp user should see.
import { getDb } from "@/lib/db";
import { assertCan } from "@/lib/security/requireAction";
import { todayReports, monitorContext } from "@/lib/monitoring/engine";
import { getWaLineNumbers } from "@/lib/actions/comms";
import { currentlyBlocked, blockTotals, type BlockedClient } from "@/lib/monitoring/blocks";

export interface MonitorLineView {
  line: number; number: string; state: string;
  inbound: number; replies: number; chats: number;
  avgResponseMin: number | null; medianResponseMin: number | null;
  firstActivity: string | null; lastActivity: string | null;
  waiting: { conversationId: string; label: string; since: string; waitingMin: number }[];
  events: Record<string, number>;
}
export interface MonitorEventView { id: string; kind: string; line: number | null; title: string; body: string; createdAt: string }
export type MonitorOverview = { allowed: false } | { allowed: true; lines: MonitorLineView[]; events: MonitorEventView[]; blocked: BlockedClient[]; blockTotals: { line: number; total: number; withNumber: number }[] };

export async function getMonitorOverview(token?: string): Promise<MonitorOverview> {
  if (!(await assertCan(token, "settings", "admin"))) return { allowed: false };
  try {
    const now = new Date();
    const [ctx, status] = await Promise.all([monitorContext(), getWaLineNumbers(token).catch(() => [])]);
    const numbers = new Map(status.map((l) => [l.line, l.number]));
    const days = ctx.lines.length ? await todayReports(now, { lines: ctx.lines, numbers }) : [];
    const db = getDb();
    const convIds = [...new Set(days.flatMap((d) => d.report.unanswered.map((u) => u.conversation_id)))];
    const { rows: convs } = convIds.length
      ? await db.sql<{ id: string; contact_name: string | null; contact_phone: string | null }>("select id, contact_name, contact_phone from conversations where id = any($1::uuid[])", [convIds])
      : { rows: [] };
    const label = new Map(convs.map((c) => [c.id, c.contact_name || c.contact_phone || "Customer"]));
    const [blocked, totals] = await Promise.all([currentlyBlocked(ctx.lines), blockTotals(ctx.lines)]);
    const { rows: ev } = await db.sql<{ id: string; kind: string; line: number | null; title: string; body: string; created_at: string }>(
      "select id::text, kind, line, title, body, created_at from wa_monitor_events order by created_at desc limit 60");
    return {
      allowed: true,
      lines: days.map((d) => ({
        line: d.line, number: d.number, state: status.find((l) => l.line === d.line)?.state ?? "unknown",
        inbound: d.report.inbound, replies: d.report.replies, chats: d.report.chats,
        avgResponseMin: d.report.avgResponseMin, medianResponseMin: d.report.medianResponseMin,
        firstActivity: d.report.firstActivity?.toISOString() ?? null, lastActivity: d.report.lastActivity?.toISOString() ?? null,
        waiting: d.report.unanswered.slice(0, 20).map((u) => ({ conversationId: u.conversation_id, label: label.get(u.conversation_id) ?? "Customer", since: u.since.toISOString(), waitingMin: u.waitingMin })),
        events: d.events,
      })),
      events: ev.map((e) => ({ id: e.id, kind: e.kind, line: e.line, title: e.title, body: e.body, createdAt: new Date(e.created_at).toISOString() })),
      blocked, blockTotals: totals,
    };
  } catch (err) {
    console.error("[monitor] overview failed:", err);
    return { allowed: true, lines: [], events: [], blocked: [], blockTotals: [] };
  }
}
