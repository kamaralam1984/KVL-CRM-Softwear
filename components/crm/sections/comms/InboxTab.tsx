"use client";
// WhatsApp / SMS inbox. Phone: list OR chat full screen (back button). Tablet/desktop: list + chat side by side.
// Media: photos/stickers inline + full-screen viewer, videos inline (iOS-safe), voice notes, document cards with
// Open/Download, a per-chat media gallery; replies can attach files from the device.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, AlertTriangle, Trash2, Ban, History, ArrowLeft, Images, Phone, Copy, ChevronDown } from "lucide-react";
import { getInbox, getThread, assignConversationTo, listTeamNames, listTemplates, getWaLineNumbers, deletableForEveryone, deleteMessage, deleteConversation, requestChatHistory, type WaLineInfo } from "@/lib/actions/comms";
import { Btn, Badge, token, useLoad, s, type Row } from "./ui";
import WaPresenceLabel, { presenceText } from "./WaPresenceLabel";
import ConversationList from "./chat/ConversationList";
import Composer from "./chat/Composer";
import MediaViewer, { type ViewerItem } from "./chat/MediaViewer";
import MediaGallery, { type GalleryEntry } from "./chat/MediaGallery";
import { MessageMedia, mediaOf, viewKind, displayName } from "./chat/media";
import { Linkified, dayKey, dayLabel, initials, timeOf } from "./chat/format";

const Tick = ({ status }: { status: string }) =>
  status === "read" ? <CheckCheck size={13} className="text-sky-400" aria-label="Read" /> : status === "delivered" ? <CheckCheck size={13} className="text-slate-400" aria-label="Delivered" />
  : status === "failed" ? <AlertTriangle size={12} className="text-rose-400" aria-label="Failed" /> : status === "mock" ? <span className="text-[9px] text-amber-400">mock</span> : <Check size={13} className="text-slate-500" aria-label="Sent" />;

const NEAR_BOTTOM = 120;

// Older WhatsApp lines stored "[message]" for content they couldn't read. Most are the empty album container
// WhatsApp sends just before a batch of photos/videos (which arrive as their own messages) — those are hidden;
// any other one is shown as a plain notice instead of the raw placeholder.
const LEGACY_PLACEHOLDER = /^\[message\]( \(.*\))?$/;
const isLegacyPlaceholder = (m: Row) => !s(m.media_url) && LEGACY_PLACEHOLDER.test(s(m.body).trim());
const ALBUM_GAP_MS = 15_000;
function withoutAlbumContainers(thread: Row[]): Row[] {
  const at = (m: Row) => new Date(s(m.created_at)).getTime();
  return thread.filter((m, i) => {
    if (!isLegacyPlaceholder(m)) return true;
    for (let j = i + 1; j < thread.length && at(thread[j]) - at(m) <= ALBUM_GAP_MS; j++) {
      if (thread[j].direction === m.direction && mediaOf(thread[j])) return false;
    }
    return true;
  });
}

// The number tabs arrive after the chats (the server asks each WhatsApp line for its status, up to ~4 s).
// Remember whether this account has several lines — in memory for this visit, plus a yes/no flag in this
// browser for the next one (no chat data is stored) — and hold the row's space until they arrive, so the
// list doesn't jump down under the reader's finger.
const NO_LINES: WaLineInfo[] = [];
const MULTI_KEY = "maxness.wa-inbox.multi-line";
let knownMulti: boolean | null = null;
function expectMultiLine(): boolean {
  if (knownMulti != null) return knownMulti;
  try { return localStorage.getItem(MULTI_KEY) === "1"; } catch { return false; }
}

export default function InboxTab() {
  const [convs, reloadConvs] = useLoad(() => getInbox(token()), [] as Row[], 6_000);
  const [team] = useLoad(() => listTeamNames(token()), [] as string[]);
  const [quick] = useLoad(() => listTemplates("quick_reply", token()), [] as Row[]);
  const [tpls] = useLoad(() => listTemplates("whatsapp", token()), [] as Row[]);
  const [loadedLines] = useLoad<WaLineInfo[] | null>(() => getWaLineNumbers(token()).catch(() => NO_LINES), null, 20_000); // 20 s: keeps "online" / "last seen" current
  const lines = loadedLines ?? NO_LINES;
  const [holdLineRow] = useState(expectMultiLine);
  useEffect(() => {
    if (!loadedLines) return;
    knownMulti = loadedLines.length > 1;
    try { localStorage.setItem(MULTI_KEY, knownMulti ? "1" : "0"); } catch { /* private mode — only the jump comes back */ }
  }, [loadedLines]);
  const [lineFilter, setLineFilter] = useState<number | "all">("all");
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // phone: message whose Copy/Delete are shown
  const [confirmChat, setConfirmChat] = useState(false);
  const [forEveryone, setForEveryone] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [active, setActive] = useState<Row | null>(null);
  const [thread, setThread] = useState<Row[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [note, setNote] = useState("");
  const [showMedia, setShowMedia] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const [unseen, setUnseen] = useState(0);
  const [away, setAway] = useState(false); // scrolled up from the newest message
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const jumpOnLoad = useRef(false);
  const seenLen = useRef(0);

  // Live thread: poll while a conversation is open and the tab is visible.
  const activeId = s(active?.id);
  useEffect(() => {
    if (!activeId) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      getThread(activeId, token()).then((rows) => setThread((prev) => (rows.length !== prev.length || s(rows.at(-1)?.status) !== s(prev.at(-1)?.status) ? rows : prev))).catch(() => {});
    }, 4000);
    return () => clearInterval(t);
  }, [activeId]);

  const toBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);
  // New messages: follow them when the reader is at the bottom; otherwise count them on the "jump" button.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const added = thread.length - seenLen.current;
      // A chat just opened: land on its newest message (once the messages are in).
      if (jumpOnLoad.current) { if (thread.length) { jumpOnLoad.current = false; toBottom(); setUnseen(0); } }
      else if (added > 0 && !atBottom.current) setUnseen((n) => n + added);
      else if (added > 0) toBottom(true);
      seenLen.current = thread.length;
    });
    return () => cancelAnimationFrame(raf);
  }, [thread, toBottom]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    if (away === atBottom.current) setAway(!atBottom.current);
    if (atBottom.current && unseen) setUnseen(0);
  };
  // A photo/video finishing loading grows the thread — keep the newest message in view.
  const onMediaLoad = useCallback(() => { if (atBottom.current) toBottom(); }, [toBottom]);

  const open = async (c: Row) => {
    setActive(c); setNote(""); setConfirmMsg(null); setPicked(null); setConfirmChat(false); setShowMedia(false); setViewer(null);
    setThread([]); setUnseen(0); setAway(false); seenLen.current = 0; atBottom.current = true; jumpOnLoad.current = true; setLoadingThread(true);
    try { setThread(await getThread(s(c.id), token())); } catch { setNote("Couldn't load this chat — check your connection."); }
    finally { setLoadingThread(false); }
    deletableForEveryone(s(c.id), token()).then(setForEveryone).catch(() => setForEveryone([]));
    reloadConvs();
  };
  const close = () => { setActive(null); setThread([]); setShowMedia(false); setNote(""); };
  const refreshThread = async () => { if (active) setThread(await getThread(s(active.id), token())); };

  const removeMessage = async (id: string, everyone: boolean) => {
    if (deleting || !active) return;
    setDeleting(true);
    try {
      const r = await deleteMessage(id, everyone, token());
      setNote(r.ok ? (everyone ? "Deleted for everyone." : "Removed from the CRM.") : (r.error ?? "Couldn't delete."));
      if (r.ok) { setConfirmMsg(null); await refreshThread(); setForEveryone((f) => f.filter((x) => x !== id)); }
    } finally { setDeleting(false); }
  };
  const [loadingHistory, setLoadingHistory] = useState(false);
  const loadHistory = async () => {
    if (loadingHistory || !active) return;
    setLoadingHistory(true);
    const id = s(active.id);
    try {
      const r = await requestChatHistory(id, token());
      if (!r.ok) { setNote(r.error ?? "Couldn't load the history."); return; }
      setNote("History requested from the phone — older messages (both sides) appear here within a minute.");
      for (const wait of [8_000, 20_000, 45_000]) setTimeout(() => { getThread(id, token()).then((rows) => setThread((prev) => (rows.length !== prev.length ? rows : prev))).catch(() => {}); }, wait);
    } finally { setLoadingHistory(false); }
  };
  const removeChat = async () => {
    if (deleting || !active) return;
    setDeleting(true);
    try {
      const r = await deleteConversation(s(active.id), token());
      if (r.ok) { close(); setConfirmChat(false); reloadConvs(); } else setNote(r.error ?? "Couldn't delete the chat.");
    } finally { setDeleting(false); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNote("Copied."); } catch { setNote("Couldn't copy — select the text instead."); }
  };

  const shownThread = useMemo(() => withoutAlbumContainers(thread), [thread]);

  // Every attachment in the open chat: photos/videos feed the full-screen viewer (in chat order).
  const { viewerItems, gallery, viewerIndexOf } = useMemo(() => {
    const viewerItems: ViewerItem[] = [], gallery: GalleryEntry[] = [], viewerIndexOf = new Map<string, number>();
    for (const m of thread) {
      if (s(m.status) === "deleted") continue;
      const info = mediaOf(m);
      if (!info || info.missing) continue;
      const kind = viewKind(info), id = s(m.id);
      let vi: number | null = null;
      if (kind === "image" || kind === "sticker" || kind === "video" || kind === "unknown") {
        vi = viewerItems.length;
        viewerIndexOf.set(id, vi);
        viewerItems.push({ id, info, video: kind === "video", name: displayName(info, kind), at: `${dayLabel(m.created_at)}, ${timeOf(m.created_at)}`, outbound: m.direction === "outbound" });
      }
      gallery.push({ id, info, kind, at: s(m.created_at), viewerIndex: vi });
    }
    return { viewerItems, gallery, viewerIndexOf };
  }, [thread]);

  // Multiple WhatsApp numbers: a chat belongs to the line it last came in on (null = main line 1).
  const multi = lines.length > 1;
  const lineOf = (c: Row) => (s(c.channel) === "whatsapp" ? Number(c.wa_line) || 1 : 0);
  const numberLabel = (line: number) => { const n = lines.find((l) => l.line === line)?.number; return n ? `+${n.replace(/^91(?=\d{10}$)/, "91 ")}` : `Line ${line}`; };
  const shown = multi && lineFilter !== "all" ? convs.filter((c) => lineOf(c) === lineFilter) : convs;
  const unreadOn = (line: number) => convs.filter((c) => lineOf(c) === line).reduce((n, c) => n + Number(c.unread_count ?? 0), 0);
  const activeLine = active ? lines.find((l) => l.line === lineOf(active)) : undefined;
  const activeName = active ? s(active.contact_name) || s(active.contact_phone) : "";

  return (
    <div className="flex flex-col gap-2 h-full min-h-0">
      {!loadedLines && holdLineRow && (
        <div className={`${active ? "hidden md:flex" : "flex"} gap-1.5 pb-0.5 shrink-0`} aria-hidden>
          {[88, 132, 64, 150].map((w) => <span key={w} className="h-9 rounded-lg border border-white/[0.06] bg-white/[0.03] animate-pulse motion-reduce:animate-none" style={{ width: w }} />)}
        </div>
      )}
      {multi && (
        <div className={`${active ? "hidden md:flex" : "flex"} gap-1.5 overflow-x-auto pb-0.5 shrink-0`} role="tablist" aria-label="WhatsApp number">
          {(["all", ...lines.map((l) => l.line)] as const).map((k) => {
            const on = lineFilter === k;
            const info = k === "all" ? null : lines.find((l) => l.line === k);
            const unread = k === "all" ? 0 : unreadOn(k);
            return (
              <button key={String(k)} role="tab" aria-selected={on} onClick={() => setLineFilter(k)}
                className={`shrink-0 min-h-[36px] px-3 rounded-lg border text-[11px] flex items-center gap-1.5 ${on ? "border-[#c9a84c]/60 bg-[#c9a84c]/10 text-[#e6c870]" : "border-white/[0.08] text-slate-400 hover:text-slate-200"}`}>
                {k === "all" ? "All numbers" : <>
                  <span className={`h-1.5 w-1.5 rounded-full ${info?.state === "open" ? "bg-emerald-400" : "bg-amber-400"}`} aria-hidden />
                  {numberLabel(k)}{info?.receiveOnly && <span className="text-[9px] text-amber-300/80">receive-only</span>}{info?.manualOnly && <span className="text-[9px] text-sky-300/80">manual only</span>}{info?.state !== "open" && <span className="sr-only"> (not connected)</span>}
                  <WaPresenceLabel presence={info?.presence} className="text-[9px]" />
                  {unread > 0 && <Badge tone="gold">{String(unread)}</Badge>}</>}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex-1 min-h-[420px] grid grid-rows-[minmax(0,1fr)] md:grid-cols-[300px_minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)] gap-3">
        <ConversationList convs={shown} total={convs.length} activeId={activeId} onOpen={open}
          lineBadge={multi ? (c) => (lineOf(c) > 0 ? numberLabel(lineOf(c)) : "") : undefined}
          className={active ? "hidden md:flex" : "flex"} />

        <section className={`${active ? "flex" : "hidden md:flex"} rounded-xl border border-white/[0.06] flex-col min-h-0 min-w-0 overflow-hidden`} aria-label={active ? `Chat with ${activeName}` : "Chat"}>
          {!active ? <p className="m-auto text-[11px] text-slate-500 px-6 text-center">Select a conversation to read and reply.</p> : (<>
            <header className="flex items-center gap-1.5 px-1.5 sm:px-3 py-1.5 border-b border-white/[0.06] shrink-0">
              <button type="button" onClick={close} aria-label="Back to conversations" className="md:hidden h-11 w-11 shrink-0 grid place-items-center rounded-lg text-slate-300 hover:bg-white/[0.06]"><ArrowLeft size={18} aria-hidden /></button>
              <span className="h-9 w-9 shrink-0 rounded-full grid place-items-center text-[12px] font-semibold bg-[#c9a84c]/15 text-[#e6c870]" aria-hidden>{initials(activeName)}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] sm:text-xs font-semibold text-slate-100 truncate">{activeName}</p>
                <p className="text-[10px] text-slate-500 truncate">
                  {s(active.contact_name) && s(active.contact_name) !== s(active.contact_phone) ? s(active.contact_phone) : s(active.channel).toUpperCase()}
                  {multi && lineOf(active) > 0 && (activeLine?.receiveOnly
                    ? <span className="text-amber-300/90" title="The CRM never sends from this number — replies go out from your sending number"> · on {numberLabel(lineOf(active))}{presenceText(activeLine.presence) ? <> · <WaPresenceLabel presence={activeLine.presence} /></> : null} · receive-only{(() => { const out = lines.find((l) => !l.receiveOnly && l.state === "open" && l.number); return out ? ` · replies from ${numberLabel(out.line)}` : ""; })()}</span>
                    : activeLine?.manualOnly
                    ? <span className="text-sky-300/90" title="Replies you type here go out from this number; nothing automatic is ever sent from it"> · via {numberLabel(lineOf(active))}{presenceText(activeLine.presence) ? <> · <WaPresenceLabel presence={activeLine.presence} /></> : null} · manual replies only</span>
                    : <span className="text-emerald-400/80" title="Replies go out from this number"> · via {numberLabel(lineOf(active))}</span>)}
                </p>
              </div>
              {s(active.contact_phone) && (
                <a href={`tel:${s(active.contact_phone).replace(/[^\d+]/g, "")}`} aria-label={`Call ${activeName}`} title="Call"
                  className="h-10 w-10 shrink-0 grid place-items-center rounded-lg text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10"><Phone size={16} aria-hidden /></a>
              )}
              <button type="button" onClick={() => setShowMedia((v) => !v)} aria-pressed={showMedia} aria-label={showMedia ? "Back to messages" : `Shared media (${gallery.length})`} title="Photos, videos & documents"
                className={`h-10 w-10 shrink-0 grid place-items-center rounded-lg ${showMedia ? "text-[#e6c870] bg-[#c9a84c]/10" : "text-slate-400 hover:text-slate-100 hover:bg-white/[0.06]"}`}><Images size={16} aria-hidden /></button>
              {(activeLine?.receiveOnly || activeLine?.manualOnly) && (
                <button type="button" onClick={loadHistory} disabled={loadingHistory} aria-label="Load full history from the phone" title="Fetch this chat's older messages (both sides) from the phone — nothing is sent to the customer"
                  className="h-10 min-w-10 px-2 shrink-0 rounded-lg border border-[#c9a84c]/40 text-[10px] text-[#e6c870] hover:bg-[#c9a84c]/10 disabled:opacity-50 flex items-center justify-center gap-1">
                  <History size={14} aria-hidden /><span className="hidden lg:inline">{loadingHistory ? "Requesting…" : "Full history"}</span></button>
              )}
              <label className="sr-only" htmlFor="assign-chat">Assign chat to</label>
              <select id="assign-chat" className="hidden sm:block h-9 max-w-[9rem] bg-[#0a1628] border border-white/[0.08] rounded-md text-[11px] text-slate-300 px-2" value={s(active.assigned_to)}
                onChange={async (e) => { await assignConversationTo(s(active.id), e.target.value, token()); setActive({ ...active, assigned_to: e.target.value }); reloadConvs(); }}>
                <option value="">Unassigned</option>{team.map((t) => <option key={t}>{t}</option>)}
              </select>
              <button type="button" onClick={() => setConfirmChat(!confirmChat)} aria-label="Delete chat" title="Delete chat"
                className="h-10 w-10 shrink-0 grid place-items-center rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"><Trash2 size={15} aria-hidden /></button>
            </header>
            {active.wa_blocked_at ? (
              <p role="status" className="shrink-0 px-3 py-1.5 text-[11px] border-b border-red-500/20 bg-red-500/10 text-red-300">
                🚫 This client is blocked on {lineOf(active) > 0 ? numberLabel(lineOf(active)) : "the phone"} since {new Date(s(active.wa_blocked_at)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} — they cannot message this number.
              </p>
            ) : null}
            {/* Assignment on phones (no room in the header) */}
            <div className="sm:hidden flex items-center gap-2 px-3 py-1.5 border-b border-white/[0.04] shrink-0">
              <label htmlFor="assign-chat-m" className="text-[10px] text-slate-500">Assigned to</label>
              <select id="assign-chat-m" className="flex-1 min-h-[36px] bg-[#0a1628] border border-white/[0.08] rounded-md text-[12px] text-slate-300 px-2" value={s(active.assigned_to)}
                onChange={async (e) => { await assignConversationTo(s(active.id), e.target.value, token()); setActive({ ...active, assigned_to: e.target.value }); reloadConvs(); }}>
                <option value="">Unassigned</option>{team.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            {confirmChat && (
              <div role="alert" className="mx-3 mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 flex flex-wrap items-center gap-2 shrink-0">
                Delete this whole chat from the CRM? All its messages will be removed here (they stay on the phones). This can&apos;t be undone.
                <Btn tone="danger" disabled={deleting} onClick={removeChat}>{deleting ? "Deleting…" : "Delete chat"}</Btn>
                <Btn disabled={deleting} onClick={() => setConfirmChat(false)}>Keep</Btn>
              </div>
            )}

            {showMedia ? <MediaGallery key={`media-${activeId}`} entries={gallery} onOpen={setViewer} /> : (
              <div className="relative flex-1 min-h-0">
                <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain px-2 sm:px-4 py-3" aria-busy={loadingThread}>
                  {loadingThread && thread.length === 0 && (
                    <div className="space-y-2" aria-label="Loading messages">
                      {[60, 40, 70, 35].map((w, i) => <div key={i} className={`h-9 rounded-xl bg-white/[0.05] animate-pulse motion-reduce:animate-none ${i % 2 ? "ml-auto" : ""}`} style={{ width: `${w}%` }} />)}
                    </div>
                  )}
                  {!loadingThread && thread.length === 0 && <p className="mt-10 text-center text-[11px] text-slate-500">No messages in this chat yet.</p>}
                  {shownThread.map((m, i) => {
                    const id = s(m.id), out = m.direction === "outbound", deleted = s(m.status) === "deleted";
                    const info = deleted ? null : mediaOf(m);
                    const legacy = isLegacyPlaceholder(m);
                    const text = info ? info.caption : legacy ? "" : s(m.body);
                    const newDay = i === 0 || dayKey(m.created_at) !== dayKey(shownThread[i - 1].created_at);
                    const vi = viewerIndexOf.get(id);
                    const actions = !deleted && (
                      // Phone: tap a message to show its Copy / Delete; desktop: on hover / keyboard focus.
                      <div className={`${picked === id || confirmMsg === id ? "flex" : "hidden sm:flex"} flex-col sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity`}>
                        {text && <button type="button" onClick={() => copy(text)} aria-label="Copy message" title="Copy" className="h-8 w-8 grid place-items-center rounded-lg text-slate-500 hover:text-slate-200"><Copy size={12} aria-hidden /></button>}
                        <button type="button" onClick={() => setConfirmMsg(confirmMsg === id ? null : id)} aria-label="Delete message" title="Delete message" className="h-8 w-8 grid place-items-center rounded-lg text-slate-500 hover:text-rose-400"><Trash2 size={12} aria-hidden /></button>
                      </div>
                    );
                    return (
                      <div key={id}>
                        {newDay && <div className="flex justify-center my-3"><span className="px-3 py-1 rounded-full bg-white/[0.06] text-[10px] font-medium text-slate-400">{dayLabel(m.created_at)}</span></div>}
                        <div className={`group flex items-start gap-1 mb-1.5 ${out ? "justify-end" : ""}`}>
                          {out && actions}
                          <div onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button,video,audio,select,input")) setPicked((p) => (p === id ? null : id)); }}
                            className={`min-w-0 max-w-[85%] sm:max-w-[70%] rounded-2xl ${info ? "p-1" : "px-3 py-1.5"} text-[13px] sm:text-xs leading-relaxed ${out ? "bg-[#c9a84c]/15 text-slate-100 rounded-tr-md" : "bg-white/[0.06] text-slate-200 rounded-tl-md"}`}>
                            {deleted ? <span className="italic text-slate-500 flex items-center gap-1 px-2 py-0.5"><Ban size={12} aria-hidden /> This message was deleted</span> : <>
                              {info && <MessageMedia info={info} onOpen={vi != null ? () => setViewer(vi) : undefined} onLoad={onMediaLoad} />}
                              {text && <p className={`whitespace-pre-wrap break-words ${info ? "px-2 pt-1" : ""}`}><Linkified text={text} /></p>}
                              {legacy && <span className="italic text-slate-500 text-[12px] sm:text-[11px]">This message type isn&apos;t shown here — see the phone</span>}
                            </>}
                            {confirmMsg === id && (
                              <div role="alert" className="mt-1.5 pt-1.5 border-t border-white/10 flex flex-wrap items-center gap-1.5 px-1">
                                <span className="text-[11px] text-slate-300 w-full">Delete this message?</span>
                                {forEveryone.includes(id) && <Btn tone="danger" disabled={deleting} onClick={() => removeMessage(id, true)}>Delete for everyone</Btn>}
                                <Btn disabled={deleting} onClick={() => removeMessage(id, false)}>Remove from CRM only</Btn>
                                <Btn disabled={deleting} onClick={() => setConfirmMsg(null)}>Cancel</Btn>
                              </div>
                            )}
                            <div className={`flex items-center justify-end gap-1 mt-0.5 text-[10px] text-slate-500 ${info ? "px-2 pb-0.5" : ""}`}>
                              {out && s(m.sent_by) && s(m.sent_by) !== "human" && <span className="uppercase text-[9px]">{s(m.sent_by) === "phone" ? "sent from phone" : s(m.sent_by)}</span>}
                              <time dateTime={s(m.created_at)}>{timeOf(m.created_at)}</time> {out && <Tick status={s(m.status)} />}
                            </div>
                            {s(m.error) && <div className="text-[10px] text-rose-400 px-1">{s(m.error)}</div>}
                          </div>
                          {!out && actions}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {unseen > 0 || away ? (
                  <button type="button" onClick={() => { toBottom(true); setUnseen(0); }} aria-label={unseen ? `${unseen} new messages — jump to latest` : "Jump to latest"}
                    className="absolute right-3 bottom-3 h-10 min-w-10 px-2 rounded-full bg-[#0d1424] border border-[#c9a84c]/40 text-[#e6c870] shadow-lg flex items-center justify-center gap-1 text-[11px] font-semibold">
                    {unseen > 0 && <span>{unseen}</span>}<ChevronDown size={16} aria-hidden /></button>
                ) : null}
              </div>
            )}
            {note && <p className="px-3 pt-1.5 text-[11px] text-slate-400 shrink-0" role="status">{note}</p>}
            <Composer key={`reply-${activeId}`} conversation={active} quick={quick} templates={tpls} onSent={refreshThread} onNote={setNote} />
          </>)}
        </section>
      </div>

      <MediaViewer items={viewerItems} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />
    </div>
  );
}
