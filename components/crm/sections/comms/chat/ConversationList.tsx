"use client";
// Conversation list: search by name / number, All · Unread · Unassigned filters, avatars, unread counts.
import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { s, type Row } from "../ui";
import { initials, listTime } from "./format";

type Filter = "all" | "unread" | "unassigned";

export default function ConversationList({ convs, total, activeId, onOpen, lineBadge, className }: {
  convs: Row[]; total: number; activeId: string; onOpen: (c: Row) => void;
  /** Which WhatsApp number a chat is on (only when several are connected). */
  lineBadge?: (c: Row) => string; className?: string;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const unread = convs.filter((c) => Number(c.unread_count) > 0).length;
  const unassigned = convs.filter((c) => !s(c.assigned_to)).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase(), digits = q.replace(/\D/g, "");
    return convs.filter((c) => {
      if (filter === "unread" && !(Number(c.unread_count) > 0)) return false;
      if (filter === "unassigned" && s(c.assigned_to)) return false;
      if (!needle) return true;
      return s(c.contact_name).toLowerCase().includes(needle) || (digits.length >= 3 && s(c.contact_phone).replace(/\D/g, "").includes(digits));
    });
  }, [convs, q, filter]);

  const chip = (k: Filter, label: string, n?: number) => (
    <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
      className={cn("shrink-0 min-h-[32px] px-3 rounded-full text-[11px] border transition-colors",
        filter === k ? "border-[#c9a84c]/60 bg-[#c9a84c]/10 text-[#e6c870]" : "border-white/[0.08] text-slate-400 hover:text-slate-200")}>
      {label}{n ? <span className="ml-1 opacity-80">{n}</span> : null}
    </button>
  );

  return (
    <aside className={cn("rounded-xl border border-white/[0.06] flex-col min-h-0 overflow-hidden", className)} aria-label="Conversations">
      <div className="p-2 space-y-2 border-b border-white/[0.06]">
        <label className="relative block">
          <span className="sr-only">Search conversations</span>
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input type="search" inputMode="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number"
            className="w-full h-10 pl-8 pr-9 rounded-lg bg-white/[0.05] border border-white/[0.08] text-[13px] sm:text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-[#c9a84c]/50" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 grid place-items-center text-slate-500 hover:text-slate-200"><X size={13} aria-hidden /></button>}
        </label>
        <div className="flex gap-1.5 overflow-x-auto" role="tablist" aria-label="Filter conversations">
          {chip("all", "All")}{chip("unread", "Unread", unread)}{chip("unassigned", "Unassigned", unassigned)}
        </div>
      </div>
      <ul className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {shown.length === 0 && (
          <li className="p-4 text-[11px] text-slate-500 text-center">
            {q ? `No chat matches “${q}”.` : filter !== "all" ? "Nothing here — you're all caught up." : total ? "No conversations on this number yet." : "No conversations yet."}
          </li>
        )}
        {shown.map((c) => {
          const id = s(c.id), name = s(c.contact_name) || s(c.contact_phone), n = Number(c.unread_count) || 0, line = lineBadge?.(c);
          return (
            <li key={id}>
              <button type="button" onClick={() => onOpen(c)} aria-current={activeId === id ? "true" : undefined}
                className={cn("w-full text-left flex items-center gap-2.5 px-3 py-2.5 min-h-[60px] border-b border-white/[0.04] transition-colors hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#c9a84c]",
                  activeId === id && "bg-white/[0.06] shadow-[inset_2px_0_0_#c9a84c]")}>
                <span className="h-10 w-10 shrink-0 rounded-full grid place-items-center text-[12px] font-semibold bg-[#c9a84c]/15 text-[#e6c870]" aria-hidden>{initials(name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cn("text-[13px] sm:text-xs truncate flex-1", n ? "font-semibold text-slate-100" : "font-medium text-slate-200")}>{name}</span>
                    <span className={cn("text-[10px] shrink-0", n ? "text-[#e6c870]" : "text-slate-500")}>{listTime(c.last_message_at)}</span>
                  </span>
                  <span className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500">
                    <span className="truncate flex-1">
                      {s(c.channel) !== "whatsapp" && <span className="capitalize">{s(c.channel)} · </span>}
                      {s(c.contact_name) && s(c.contact_name) !== s(c.contact_phone) ? s(c.contact_phone) : ""}
                      {line && <span className="text-emerald-400/80"> · {line}</span>}
                      {s(c.assigned_to) && <span> · → {s(c.assigned_to)}</span>}
                    </span>
                    {c.wa_blocked_at ? <span className="shrink-0 h-5 px-1.5 rounded-md grid place-items-center border border-red-500/40 bg-red-500/15 text-red-300 text-[9px] font-semibold uppercase tracking-wide" title={`Blocked on the phone since ${new Date(s(c.wa_blocked_at)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}>Blocked</span> : null}
                    {n > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full grid place-items-center bg-[#c9a84c] text-black text-[10px] font-bold" aria-label={`${n} unread`}>{n > 99 ? "99+" : n}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
