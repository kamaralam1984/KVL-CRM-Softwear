// Activity report for one monitored WhatsApp line: how many customer messages came in, how many replies went out,
// how fast the first reply came, which customers are still waiting, and when the salesperson was active.
// Pure, no I/O — lib/monitoring/engine.ts feeds it the messages.

export interface MonitorMsg {
  conversation_id: string;
  direction: string; // "inbound" | "outbound"
  sent_by?: string | null; // outbound: "phone" (typed on the phone) | "human" (typed in the CRM) | "automation" | "ai" …
  created_at: string | Date;
}
export interface LineReport {
  inbound: number;
  /** Replies by a person (phone or CRM) — automated messages don't count. */
  replies: number;
  chats: number;
  /** First-reply times (minutes) for every customer message run that got a reply. */
  responseMinutes: number[];
  avgResponseMin: number | null;
  medianResponseMin: number | null;
  /** Customers whose latest message has no reply yet, waiting at least `unansweredAfterMin`. */
  unanswered: { conversation_id: string; since: Date; waitingMin: number }[];
  firstActivity: Date | null;
  lastActivity: Date | null;
}

const PERSON = new Set(["phone", "human"]);
export const isPersonReply = (m: MonitorMsg) => m.direction === "outbound" && PERSON.has(String(m.sent_by ?? ""));
const t = (d: string | Date) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

export function lineReport(msgs: MonitorMsg[], opts: { now: Date; unansweredAfterMin: number }): LineReport {
  const byConv = new Map<string, MonitorMsg[]>();
  let inbound = 0, replies = 0, first = Infinity, last = -Infinity;
  for (const m of msgs) {
    if (!m.conversation_id) continue;
    (byConv.get(m.conversation_id) ?? byConv.set(m.conversation_id, []).get(m.conversation_id)!).push(m);
    if (m.direction === "inbound") inbound++;
    if (isPersonReply(m)) { replies++; first = Math.min(first, t(m.created_at)); last = Math.max(last, t(m.created_at)); }
  }
  const responseMinutes: number[] = [];
  const unanswered: LineReport["unanswered"] = [];
  for (const [conversation_id, list] of byConv) {
    list.sort((a, b) => t(a.created_at) - t(b.created_at));
    let waitingSince: number | null = null;
    for (const m of list) {
      if (m.direction === "inbound") { if (waitingSince == null) waitingSince = t(m.created_at); }
      else if (isPersonReply(m) && waitingSince != null) { responseMinutes.push((t(m.created_at) - waitingSince) / 60_000); waitingSince = null; }
    }
    if (waitingSince != null) {
      const waitingMin = (opts.now.getTime() - waitingSince) / 60_000;
      if (waitingMin >= opts.unansweredAfterMin) unanswered.push({ conversation_id, since: new Date(waitingSince), waitingMin });
    }
  }
  unanswered.sort((a, b) => b.waitingMin - a.waitingMin);
  const sorted = [...responseMinutes].sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null;
  return {
    inbound, replies, chats: byConv.size, responseMinutes,
    avgResponseMin: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null,
    medianResponseMin: median,
    unanswered,
    firstActivity: Number.isFinite(first) ? new Date(first) : null,
    lastActivity: Number.isFinite(last) ? new Date(last) : null,
  };
}

/** "45 min", "2 h 5 min", "1 d 3 h". */
export function fmtMinutes(min: number | null): string {
  if (min == null || !Number.isFinite(min)) return "—";
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return `${Math.floor(m / 1440)} d${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)} h` : ""}`;
}

/** IST wall clock helpers (the company works in India). */
export const IST_OFFSET_MIN = 330;
export function istParts(d: Date): { date: string; hour: number; minute: number } {
  const x = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return { date: x.toISOString().slice(0, 10), hour: x.getUTCHours(), minute: x.getUTCMinutes() };
}
/** UTC instant of 00:00 IST on the IST day containing `d`. */
export function istMidnight(d: Date): Date {
  return new Date(Date.parse(`${istParts(d).date}T00:00:00Z`) - IST_OFFSET_MIN * 60_000);
}
