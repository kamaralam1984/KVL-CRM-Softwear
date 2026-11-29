"use client";
// Mail — a Gmail-style inbox for the signed-in user's own connected mailbox(es) (IMAP/SMTP).
// Folders · list (search, pages, star) · reading pane · compose/reply/forward. Messages are read
// live from the mail server through lib/actions/mail.ts; nothing is stored in the CRM.
// Layout: three panes on desktop; one pane at a time with back navigation on phones.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Inbox, Star, Send, FileText, AlertTriangle, Trash2, Archive, Folder, Search, RefreshCw, PenSquare,
  Settings2, Paperclip, ChevronLeft, ChevronRight, Menu, X, Plus, Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getAccessToken } from "@/lib/security/clientSession";
import {
  getMailAccounts, getMailFolders, getMailList, getMail, flagMail, moveMail,
} from "@/lib/actions/mail";
import {
  formatAddress, prefixSubject,
  type FolderRole, type MailAccountView, type MailFolder, type MailListPage, type MailMessage,
} from "@/lib/mail/types";
import MailAccountForm from "./mail/MailAccountForm";
import MailReader, { type ReaderAction } from "./mail/MailReader";
import MailCompose, { type ComposeDraft } from "./mail/MailCompose";

const ROLE_ICON: Record<FolderRole, typeof Inbox> = {
  inbox: Inbox, starred: Star, sent: Send, drafts: FileText, junk: AlertTriangle, trash: Trash2, archive: Archive, other: Folder,
};
const LAST_ACCOUNT_KEY = "mail:lastAccount";

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function quote(m: MailMessage): string {
  const when = m.date ? new Date(m.date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";
  const body = (m.text || "").split("\n").map((l) => `> ${l}`).join("\n");
  return `\n\nOn ${when}, ${formatAddress(m.from)} wrote:\n${body}`;
}

export default function KVlMail() {
  const [accounts, setAccounts] = useState<MailAccountView[] | null>(null);
  const [accountId, setAccountId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<"mail" | "settings" | "add">("mail");

  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [folder, setFolder] = useState("INBOX");
  const [foldersError, setFoldersError] = useState("");

  const [list, setList] = useState<MailListPage | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  const [openUid, setOpenUid] = useState<number | null>(null);
  const [msg, setMsg] = useState<MailMessage | null>(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [msgError, setMsgError] = useState("");
  const [busyAction, setBusyAction] = useState<ReaderAction | null>(null);

  const [compose, setCompose] = useState<ComposeDraft | null>(null);
  const [toast, setToast] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const listReq = useRef(0);
  const msgReq = useRef(0);

  const account = accounts?.find((a) => a.id === accountId);

  // ── accounts ──
  const loadAccounts = useCallback(async (select?: string) => {
    const r = await getMailAccounts(getAccessToken()).catch(() => null);
    if (!r || !r.ok) { setLoadError(r?.error ?? "Couldn't load your mailboxes."); setAccounts([]); return; }
    setLoadError("");
    setAccounts(r.data);
    let saved = "";
    try { saved = localStorage.getItem(LAST_ACCOUNT_KEY) ?? ""; } catch { /* ignore */ }
    const pick = select ?? (r.data.some((a) => a.id === saved) ? saved : r.data[0]?.id ?? "");
    setAccountId(pick);
    if (r.data.length === 0) setView("add");
  }, []);
  useEffect(() => { const t = setTimeout(() => loadAccounts(), 0); return () => clearTimeout(t); }, [loadAccounts]);
  useEffect(() => { if (accountId) { try { localStorage.setItem(LAST_ACCOUNT_KEY, accountId); } catch { /* ignore */ } } }, [accountId]);

  // ── folders ──
  const loadFolders = useCallback(async () => {
    if (!accountId) return;
    const r = await getMailFolders(accountId, getAccessToken()).catch(() => null);
    if (!r || !r.ok) { setFoldersError(r?.error ?? "Couldn't load folders."); return; }
    setFoldersError("");
    setFolders(r.data);
  }, [accountId]);
  useEffect(() => {
    if (!accountId) return;
    const t = setTimeout(() => { setFolder("INBOX"); setPage(0); setOpenUid(null); setMsg(null); loadFolders(); }, 0);
    return () => clearTimeout(t);
  }, [accountId, loadFolders]);

  // ── list (stale responses are ignored) ──
  const loadList = useCallback(async (quiet = false) => {
    if (!accountId) return;
    const id = ++listReq.current;
    if (!quiet) { setListLoading(true); setListError(""); }
    const r = await getMailList(accountId, folder, page, search || undefined, getAccessToken()).catch(() => null);
    if (id !== listReq.current) return;
    setListLoading(false);
    if (!r || !r.ok) { if (!quiet) setListError(r?.error ?? "Couldn't load emails."); return; }
    setList(r.data);
  }, [accountId, folder, page, search]);
  useEffect(() => { const t = setTimeout(() => loadList(), 0); return () => clearTimeout(t); }, [loadList]);

  // Debounced search.
  useEffect(() => {
    const t = setTimeout(() => { if (query.trim() !== search) { setSearch(query.trim()); setPage(0); } }, 450);
    return () => clearTimeout(t);
  }, [query, search]);

  // Quiet refresh every minute while the tab is visible.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") { loadList(true); loadFolders(); } }, 60_000);
    return () => clearInterval(t);
  }, [loadList, loadFolders]);

  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(""), 3500); };

  // ── open message ──
  async function open(uid: number) {
    const id = ++msgReq.current;
    setOpenUid(uid); setMsg(null); setMsgError(""); setMsgLoading(true);
    const r = await getMail(accountId, folder, uid, getAccessToken()).catch(() => null);
    if (id !== msgReq.current) return;
    setMsgLoading(false);
    if (!r || !r.ok) { setMsgError(r?.error ?? "Couldn't open this email."); return; }
    setMsg(r.data);
    setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === uid ? { ...x, seen: true } : x)) });
    setFolders((fs) => fs.map((f) => (f.path === folder && f.unseen > 0 && list?.items.find((x) => x.uid === uid && !x.seen) ? { ...f, unseen: f.unseen - 1 } : f)));
  }

  async function toggleStar(uid: number, on: boolean) {
    setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === uid ? { ...x, flagged: on } : x)) });
    if (msg?.uid === uid) setMsg({ ...msg, flagged: on });
    const r = await flagMail(accountId, folder, [uid], "flagged", on, getAccessToken()).catch(() => null);
    if (!r || !r.ok) {
      setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === uid ? { ...x, flagged: !on } : x)) });
      if (msg?.uid === uid) setMsg({ ...msg, flagged: !on });
      flash(r?.error ?? "Couldn't update the star.");
    }
  }

  async function action(a: ReaderAction) {
    if (!msg) return;
    const me = account?.email.toLowerCase() ?? "";
    if (a === "reply" || a === "replyAll") {
      const replyTo = msg.replyTo.length ? msg.replyTo : [msg.from];
      const cc = a === "replyAll" ? [...msg.to, ...msg.cc].filter((x) => x.address.toLowerCase() !== me && !replyTo.some((r) => r.address === x.address)) : [];
      setCompose({
        to: replyTo.map(formatAddress).join(", "), cc: cc.map(formatAddress).join(", "), bcc: "",
        subject: prefixSubject("Re", msg.subject), text: quote(msg),
        inReplyTo: msg.messageId, references: [...msg.references, msg.messageId].filter(Boolean), replyFolder: msg.folder, replyUid: msg.uid,
      });
      return;
    }
    if (a === "forward") {
      const head = `\n\n---------- Forwarded message ----------\nFrom: ${formatAddress(msg.from)}\nDate: ${msg.date ? new Date(msg.date).toLocaleString("en-IN") : ""}\nSubject: ${msg.subject}\nTo: ${msg.to.map(formatAddress).join(", ")}\n\n`;
      setCompose({ to: "", cc: "", bcc: "", subject: prefixSubject("Fwd", msg.subject), text: head + (msg.text || "") });
      return;
    }
    if (a === "star") { toggleStar(msg.uid, !msg.flagged); return; }
    setBusyAction(a);
    try {
      if (a === "unread") {
        const r = await flagMail(accountId, folder, [msg.uid], "seen", false, getAccessToken());
        if (!r.ok) throw new Error(r.error);
        setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === msg.uid ? { ...x, seen: false } : x)) });
        setOpenUid(null); setMsg(null);
        return;
      }
      const r = await moveMail(accountId, folder, [msg.uid], { role: a === "archive" ? "archive" : "trash" }, getAccessToken());
      if (!r.ok) throw new Error(r.error);
      setList((l) => l && { ...l, items: l.items.filter((x) => x.uid !== msg.uid), total: Math.max(0, l.total - 1) });
      flash(r.data === "deleted" ? "Deleted forever." : a === "archive" ? "Archived." : "Moved to Trash.");
      setOpenUid(null); setMsg(null);
      loadFolders();
    } catch (err) {
      flash(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusyAction(null);
    }
  }

  // ── render ──
  if (accounts === null) {
    return <div className="h-full grid place-items-center text-slate-500" role="status"><Loader2 className="animate-spin" size={22} aria-hidden /><span className="sr-only">Loading mail…</span></div>;
  }
  if (view === "add" || view === "settings" || !account) {
    return (
      <div className="h-full overflow-y-auto">
        {loadError && <p role="alert" className="m-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{loadError}</p>}
        <MailAccountForm
          key={view === "settings" ? account?.id : "new"}
          account={view === "settings" ? account : undefined}
          onSaved={(id) => { setView("mail"); loadAccounts(id); }}
          onRemoved={() => { setView("mail"); loadAccounts(); }}
          onCancel={accounts.length ? () => setView("mail") : undefined}
        />
      </div>
    );
  }

  const folderList = (
    <nav aria-label="Mail folders" className="flex flex-col gap-1 p-3">
      <button type="button" onClick={() => { setCompose({ to: "", cc: "", bcc: "", subject: "", text: "" }); setNavOpen(false); }}
        className="min-h-[48px] mb-2 rounded-2xl bg-[#c9a84c] text-[#0b0f17] text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#d6b75c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/60">
        <PenSquare size={16} aria-hidden /> Compose
      </button>
      {accounts.length > 1 && (
        <label className="block mb-2">
          <span className="sr-only">Mailbox</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-full min-h-[44px] rounded-xl bg-white/[0.03] border border-white/[0.08] px-2 text-xs text-slate-200">
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label || a.email}</option>)}
          </select>
        </label>
      )}
      {foldersError && <p className="text-[11px] text-rose-300 px-2">{foldersError}</p>}
      {(folders.length ? folders : [{ path: "INBOX", name: "Inbox", role: "inbox" as FolderRole, unseen: 0, total: 0 }]).map((f) => {
        const Icon = ROLE_ICON[f.role];
        const active = f.path === folder;
        return (
          <button key={f.path} type="button" aria-current={active ? "page" : undefined}
            onClick={() => { setFolder(f.path); setPage(0); setOpenUid(null); setMsg(null); setQuery(""); setSearch(""); setNavOpen(false); }}
            className={cn("min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm text-left transition-colors",
              active ? "bg-[#c9a84c]/15 text-[#e6c870] font-semibold" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200")}>
            <Icon size={16} aria-hidden />
            <span className="flex-1 truncate">{f.name}</span>
            {f.unseen > 0 && <span className="text-[11px] font-bold">{f.unseen}</span>}
          </button>
        );
      })}
      <div className="mt-3 pt-3 border-t border-white/[0.06] flex flex-col gap-1">
        <button type="button" onClick={() => { setView("settings"); setNavOpen(false); }} className="min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm text-slate-500 hover:bg-white/[0.04] hover:text-slate-300"><Settings2 size={16} aria-hidden /> Mailbox settings</button>
        <button type="button" onClick={() => { setView("add"); setNavOpen(false); }} className="min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm text-slate-500 hover:bg-white/[0.04] hover:text-slate-300"><Plus size={16} aria-hidden /> Add mailbox</button>
      </div>
    </nav>
  );

  const currentFolder = folders.find((f) => f.path === folder);
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  const showReaderOnMobile = openUid !== null;

  return (
    <div className="h-full flex bg-[#080c14] text-slate-200 relative">
      {/* folders: column on desktop, drawer on phones */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-white/[0.06] overflow-y-auto">{folderList}</aside>
      {navOpen && (
        <div className="lg:hidden fixed inset-0 z-[110] flex" role="dialog" aria-modal="true" aria-label="Mail folders">
          <div className="w-72 max-w-[85vw] h-full bg-[#0d1420] overflow-y-auto border-r border-white/[0.08] pt-[env(safe-area-inset-top)]">
            <div className="flex justify-end p-1"><button type="button" onClick={() => setNavOpen(false)} aria-label="Close folders" className="h-11 w-11 grid place-items-center text-slate-400"><X size={18} aria-hidden /></button></div>
            {folderList}
          </div>
          <button type="button" aria-label="Close folders" className="flex-1 bg-black/50" onClick={() => setNavOpen(false)} />
        </div>
      )}

      {/* list */}
      <section aria-label={currentFolder?.name ?? "Inbox"} className={cn("flex-1 lg:flex-none lg:w-[380px] xl:w-[440px] min-w-0 flex flex-col border-r border-white/[0.06]", showReaderOnMobile && "hidden lg:flex")}>
        <div className="flex items-center gap-1 p-2 border-b border-white/[0.06]">
          <button type="button" onClick={() => setNavOpen(true)} aria-label="Folders" className="lg:hidden h-11 w-11 grid place-items-center rounded-xl text-slate-400"><Menu size={18} aria-hidden /></button>
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
            <label htmlFor="mail-search" className="sr-only">Search mail</label>
            <input id="mail-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${currentFolder?.name ?? "mail"}`}
              className="w-full min-h-[44px] rounded-xl bg-white/[0.04] border border-white/[0.06] pl-9 pr-3 text-sm placeholder:text-slate-600 focus:outline-none focus-visible:border-[#c9a84c]/50" />
          </div>
          <button type="button" onClick={() => { loadList(); loadFolders(); }} aria-label="Refresh" className="h-11 w-11 grid place-items-center rounded-xl text-slate-400 hover:text-white">
            <RefreshCw size={16} className={listLoading ? "animate-spin" : ""} aria-hidden />
          </button>
        </div>

        <div className="flex items-center justify-between px-3 py-1.5 text-[11px] text-slate-500 border-b border-white/[0.04]">
          <span className="truncate">{account.email}{search ? ` · results for “${search}”` : ""}</span>
          {list && list.total > 0 && (
            <span className="flex items-center gap-1 shrink-0">
              {list.page * list.pageSize + 1}–{Math.min(list.total, (list.page + 1) * list.pageSize)} of {list.total}
              <button type="button" disabled={page === 0 || listLoading} onClick={() => setPage(page - 1)} aria-label="Newer" className="h-9 w-9 grid place-items-center rounded-lg disabled:opacity-30 hover:bg-white/[0.05]"><ChevronLeft size={14} aria-hidden /></button>
              <button type="button" disabled={page + 1 >= pages || listLoading} onClick={() => setPage(page + 1)} aria-label="Older" className="h-9 w-9 grid place-items-center rounded-lg disabled:opacity-30 hover:bg-white/[0.05]"><ChevronRight size={14} aria-hidden /></button>
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto" aria-busy={listLoading}>
          {listError ? (
            <div className="p-6 text-center space-y-3" role="alert">
              <p className="text-sm text-rose-300">{listError}</p>
              <button type="button" onClick={() => loadList()} className="min-h-[44px] px-4 rounded-xl border border-white/10 text-xs text-slate-300">Try again</button>
            </div>
          ) : !list && listLoading ? (
            <ul aria-hidden className="divide-y divide-white/[0.04]">{Array.from({ length: 8 }, (_, i) => <li key={i} className="h-[68px] px-4 py-3"><div className="h-3 w-1/3 bg-white/[0.05] rounded animate-pulse" /><div className="h-3 w-2/3 bg-white/[0.04] rounded animate-pulse mt-2" /></li>)}</ul>
          ) : list && list.items.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">{search ? "No emails match your search." : "Nothing here."}</p>
          ) : (
            <ul className="divide-y divide-white/[0.04]">
              {list?.items.map((m) => {
                const who = /sent/i.test(currentFolder?.role ?? "") ? `To: ${m.to.map((t) => t.name || t.address).join(", ")}` : m.from.name || m.from.address || "(unknown)";
                return (
                  <li key={m.uid} className={cn("flex items-stretch", openUid === m.uid && "bg-[#c9a84c]/[0.07]")}>
                    <button type="button" onClick={() => toggleStar(m.uid, !m.flagged)} aria-label={m.flagged ? "Unstar" : "Star"} aria-pressed={m.flagged}
                      className={cn("w-11 shrink-0 grid place-items-center", m.flagged ? "text-[#c9a84c]" : "text-slate-600 hover:text-slate-400")}>
                      <Star size={15} fill={m.flagged ? "currentColor" : "none"} aria-hidden />
                    </button>
                    <button type="button" onClick={() => open(m.uid)} className="flex-1 min-w-0 text-left py-3 pr-3 hover:bg-white/[0.02] focus-visible:outline-none focus-visible:bg-white/[0.04]">
                      <span className="flex items-baseline gap-2">
                        {!m.seen && <span className="h-2 w-2 rounded-full bg-[#c9a84c] shrink-0 self-center" aria-label="Unread" />}
                        <span className={cn("truncate text-sm", m.seen ? "text-slate-400" : "text-white font-bold")}>{who}</span>
                        {m.hasAttachments && <Paperclip size={12} className="text-slate-500 shrink-0" aria-label="Has attachments" />}
                        <span className={cn("ml-auto text-[11px] shrink-0", m.seen ? "text-slate-500" : "text-[#e6c870] font-semibold")}>{shortDate(m.date)}</span>
                      </span>
                      <span className={cn("block truncate text-[13px] mt-0.5", m.seen ? "text-slate-500" : "text-slate-200 font-semibold")}>{m.subject}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* reader */}
      <section aria-label="Email" className={cn("flex-1 min-w-0 bg-[#0b1019]", !showReaderOnMobile && "hidden lg:block")}>
        <MailReader key={`${folder}:${openUid ?? "none"}`} msg={msg} accountId={accountId} loading={msgLoading} error={msgError} busyAction={busyAction}
          onAction={action} onBack={() => { setOpenUid(null); setMsg(null); }} />
      </section>

      {compose && (
        <MailCompose
          accountId={accountId}
          fromLabel={account.fromName ? `${account.fromName} <${account.email}>` : account.email}
          initial={compose}
          onClose={() => setCompose(null)}
          onSent={(saved) => { setCompose(null); flash(saved ? "Sent." : "Sent (couldn't save a copy in Sent)."); if (/sent/i.test(currentFolder?.role ?? "")) loadList(true); if (msg) setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === msg.uid ? { ...x, answered: true } : x)) }); }}
        />
      )}

      {toast && (
        <div role="status" aria-live="polite" className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[130] rounded-xl bg-[#1a2232] border border-white/10 px-4 py-2.5 text-sm text-slate-100 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
