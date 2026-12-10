"use client";
// WhatsApp ▸ Monitor (admins): today's report for each monitored sales line and every monitoring alert
// (last seen hidden, unanswered customers, deleted / edited messages, possible lead leakage, disconnects).
import { Activity, Clock, EyeOff, MessageSquare, ShieldAlert, Trash2, Pencil, Unplug, FileBarChart, Ban, CircleCheck } from "lucide-react";
import { getMonitorOverview, type MonitorOverview } from "@/lib/actions/monitoring";
import { fmtMinutes } from "@/lib/monitoring/report";
import { Card, Badge, fmt, token, useLoad } from "./ui";

const KIND: Record<string, { label: string; icon: typeof Clock; tone: "red" | "amber" | "blue" | "gold" | "slate" }> = {
  unanswered: { label: "Waiting", icon: Clock, tone: "amber" },
  privacy: { label: "Last seen hidden", icon: EyeOff, tone: "red" },
  deleted: { label: "Deleted", icon: Trash2, tone: "red" },
  edited: { label: "Edited", icon: Pencil, tone: "amber" },
  leak: { label: "Leakage", icon: ShieldAlert, tone: "red" },
  logged_out: { label: "Logged out", icon: Unplug, tone: "red" },
  disconnected: { label: "Disconnected", icon: Unplug, tone: "amber" },
  daily_summary: { label: "Summary", icon: FileBarChart, tone: "gold" },
  blocked: { label: "Blocked", icon: Ban, tone: "red" },
  unblocked: { label: "Unblocked", icon: CircleCheck, tone: "blue" },
  blocklist_synced: { label: "Block list", icon: Ban, tone: "slate" },
};
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "—");

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 min-w-0">
      <p className="text-[10px] text-slate-500 truncate">{label}</p>
      <p className={`text-sm font-semibold truncate ${warn ? "text-amber-300" : "text-slate-100"}`}>{value}</p>
    </div>
  );
}

export default function MonitorTab() {
  const [data] = useLoad<MonitorOverview | null>(() => getMonitorOverview(token()), null, 30_000);
  if (!data) return <div className="h-40 rounded-xl border border-white/[0.06] bg-white/[0.02] animate-pulse motion-reduce:animate-none" aria-label="Loading" />;
  if (!data.allowed) return <p className="text-xs text-slate-400 p-4">Only admins can see sales-line monitoring.</p>;

  return (
    <div className="flex flex-col gap-3">
      {!data.lines.length && (
        <Card title="Sales-line monitoring"><p className="text-xs text-slate-400">No monitored WhatsApp line is connected. A line is monitored when its number is manual-only or receive-only (WhatsApp ▸ Setup).</p></Card>
      )}
      {data.lines.map((l) => (
        <Card key={l.line} title={`Line ${l.line}${l.number ? ` · +${l.number}` : ""} — today`}
          right={<Badge tone={l.state === "open" ? "green" : "red"}>{l.state === "open" ? "connected" : `not connected (${l.state})`}</Badge>}>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <Stat label="Customer messages" value={String(l.inbound)} />
            <Stat label="Replies (phone + CRM)" value={String(l.replies)} />
            <Stat label="Avg first reply" value={fmtMinutes(l.avgResponseMin)} warn={(l.avgResponseMin ?? 0) > 30} />
            <Stat label="Median first reply" value={fmtMinutes(l.medianResponseMin)} />
            <Stat label="Waiting now" value={String(l.waiting.length)} warn={l.waiting.length > 0} />
            <Stat label="Active (first – last reply)" value={`${time(l.firstActivity)} – ${time(l.lastActivity)}`} />
          </div>
          {l.waiting.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-amber-300 mb-1.5 flex items-center gap-1.5"><Clock size={12} aria-hidden /> Customers waiting for a reply</p>
              <ul className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06]">
                {l.waiting.map((w) => (
                  <li key={w.conversationId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <span className="text-slate-200 truncate">{w.label}</span>
                    <span className="text-slate-400 shrink-0">since {time(w.since)} · <span className="text-amber-300">{fmtMinutes(w.waitingMin)}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      ))}

      {data.lines.length > 0 && (
        <Card title={`Blocked clients (${data.blocked.length})`}>
          {data.blockTotals.filter((t) => t.total > t.withNumber).map((t) => (
            <p key={t.line} className="text-[11px] text-amber-300/90 mb-2">
              Line {t.line}: the phone has {t.total} contacts blocked — WhatsApp shows only {t.withNumber} with a number. The others are listed by a hidden id (people never saved and never messaged); they appear here as soon as WhatsApp reveals their number.
            </p>
          ))}
          {!data.blocked.length ? <p className="text-xs text-slate-400">No client is blocked on the monitored numbers.</p> : (
            <ul className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06]">
              {data.blocked.map((b) => (
                <li key={`${b.line}:${b.phone}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-xs">
                  <span className="min-w-0 flex items-center gap-1.5">
                    <Ban size={12} className="text-red-400 shrink-0" aria-hidden />
                    <span className="text-slate-200 truncate">{b.name && b.name.replace(/\D/g, "").slice(-10) !== b.phone.slice(-10) ? `${b.name} · +${b.phone}` : `+${b.phone}`}</span>
                  </span>
                  <span className="text-slate-400 shrink-0">line {b.line} · {b.initial ? "already blocked when monitoring started" : `since ${fmt(b.since)}`}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="Monitoring alerts" right={<span className="text-[10px] text-slate-500 flex items-center gap-1"><Activity size={11} aria-hidden /> updates every 30 s</span>}>
        {!data.events.length ? <p className="text-xs text-slate-400">No alerts yet.</p> : (
          <ul className="flex flex-col gap-2">
            {data.events.map((e) => {
              const k = KIND[e.kind] ?? { label: e.kind, icon: MessageSquare, tone: "slate" as const };
              const Icon = k.icon;
              return (
                <li key={e.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                  <div className="flex items-start gap-2">
                    <Icon size={14} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={k.tone}>{k.label}</Badge>
                        <span className="text-[10px] text-slate-500">{fmt(e.createdAt)}</span>
                      </div>
                      <p className="text-xs text-slate-100 mt-1 break-words">{e.title}</p>
                      {e.body && <p className="text-[11px] text-slate-400 mt-0.5 whitespace-pre-line break-words">{e.body}</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
