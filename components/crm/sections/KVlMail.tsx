"use client";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Inbox, Star, Send, FileText, AlertTriangle, Trash2,
  Search, Paperclip, Reply, ReplyAll, Forward, Archive,
  ChevronDown, ChevronUp, X, Bold, Italic, Link2,
  Plus, Tag, HardDrive, Check, MailOpen,
} from "lucide-react";

/* ─── Types ─── */
interface Email {
  id: string;
  from: string;
  fromEmail: string;
  to: string;
  subject: string;
  preview: string;
  body: string;
  time: string;
  date: string;
  unread: boolean;
  starred: boolean;
  hasAttachment: boolean;
  folder: string;
  thread?: ThreadMessage[];
}

interface ThreadMessage {
  id: string;
  from: string;
  fromEmail: string;
  time: string;
  body: string;
  expanded: boolean;
}

/* ─── Demo Data ─── */
const DEMO_EMAILS : Email[] = [];

const FOLDERS = [
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "starred", label: "Starred", icon: Star },
  { id: "sent", label: "Sent", icon: Send },
  { id: "drafts", label: "Drafts", icon: FileText },
  { id: "spam", label: "Spam", icon: AlertTriangle },
  { id: "trash", label: "Trash", icon: Trash2 },
];

const LABELS = [
  { id: "work", label: "Work", color: "#D4AF37" },
  { id: "personal", label: "Personal", color: "#00A86B" },
  { id: "important", label: "Important", color: "#EF4444" },
  { id: "followup", label: "Follow-up", color: "#8B5CF6" },
];

type FilterType = "all" | "unread" | "starred" | "attachments";

/* ─── Avatar ─── */
function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials = name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase();
  const colors = ["#D4AF37", "#00A86B", "#3B82F6", "#8B5CF6", "#EF4444", "#F59E0B", "#06B6D4"];
  const idx = name.charCodeAt(0) % colors.length;
  return (
    <div
      className="flex-shrink-0 flex items-center justify-center rounded-full font-bold text-white"
      style={{ width: size, height: size, background: colors[idx], fontSize: size * 0.35 }}
    >
      {initials}
    </div>
  );
}

/* ─── Compose Modal ─── */
interface ComposeData {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

function ComposeModal({
  onClose,
  onSend,
  onSaveDraft,
}: {
  onClose: () => void;
  onSend: (data: ComposeData) => void;
  onSaveDraft: (data: ComposeData) => void;
}) {
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [showCc, setShowCc] = useState(false);

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center"
        style={{ background: "rgba(8,12,20,0.8)", backdropFilter: "blur(4px)" }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-2xl rounded-2xl border flex flex-col"
          style={{ background: "#0d1424", borderColor: "rgba(255,255,255,0.08)", maxHeight: "90vh" }}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
            <span className="text-sm font-semibold text-slate-200">New Message</span>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 transition-colors text-slate-400 hover:text-white">
              <X size={16} />
            </button>
          </div>

          {/* Fields */}
          <div className="flex-1 overflow-y-auto">
            {[
              { label: "To", value: to, setter: setTo, placeholder: "recipient@example.com" },
            ].map((f) => (
              <div key={f.label} className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                <span className="text-xs text-slate-500 w-12">{f.label}</span>
                <input
                  value={f.value}
                  onChange={(e) => f.setter(e.target.value)}
                  placeholder={f.placeholder}
                  className="flex-1 bg-transparent text-sm text-slate-200 outline-none placeholder-slate-600"
                />
                <button onClick={() => setShowCc(!showCc)} className="text-xs text-slate-500 hover:text-slate-300 transition-colors">
                  CC BCC
                </button>
              </div>
            ))}

            <AnimatePresence>
              {showCc && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                  {[
                    { label: "CC", value: cc, setter: setCc },
                    { label: "BCC", value: bcc, setter: setBcc },
                  ].map((f) => (
                    <div key={f.label} className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                      <span className="text-xs text-slate-500 w-12">{f.label}</span>
                      <input
                        value={f.value}
                        onChange={(e) => f.setter(e.target.value)}
                        className="flex-1 bg-transparent text-sm text-slate-200 outline-none placeholder-slate-600"
                      />
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
              <span className="text-xs text-slate-500 w-12">Subject</span>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Email subject"
                className="flex-1 bg-transparent text-sm text-slate-200 outline-none placeholder-slate-600"
              />
            </div>

            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write your message..."
              className="w-full px-5 py-4 bg-transparent text-sm text-slate-300 outline-none placeholder-slate-600 resize-none"
              style={{ minHeight: 220 }}
            />

            {/* Formatting bar */}
            <div className="flex items-center gap-1 px-5 pb-3">
              {[
                { icon: Bold, label: "Bold" },
                { icon: Italic, label: "Italic" },
                { icon: Link2, label: "Link" },
                { icon: Paperclip, label: "Attach" },
              ].map(({ icon: Icon, label }) => (
                <button key={label} title={label} className="p-1.5 rounded text-slate-500 hover:text-slate-300 hover:bg-white/[0.06] transition-colors">
                  <Icon size={14} />
                </button>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between px-5 py-4 border-t" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (!to.trim()) return;
                  onSend({ to, cc, bcc, subject, body });
                }}
                disabled={!to.trim()}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-black transition-all hover:opacity-90 disabled:opacity-40"
                style={{ background: "linear-gradient(135deg,#D4AF37,#B8963E)" }}>
                <Send size={14} />
                Send
              </button>
              <button
                onClick={() => onSaveDraft({ to, cc, bcc, subject, body })}
                className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-slate-200 hover:bg-white/[0.06] transition-colors">
                Save Draft
              </button>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg text-slate-600 hover:text-rose-400 hover:bg-rose-500/10 transition-colors">
              <Trash2 size={15} />
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

/* ─── Email Row ─── */
function EmailRow({
  email,
  selected,
  onClick,
}: {
  email: Email;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <motion.button
      whileHover={{ backgroundColor: "rgba(255,255,255,0.04)" }}
      onClick={onClick}
      className="w-full text-left px-4 py-3 relative flex items-start gap-3 transition-colors border-b"
      style={{
        borderColor: "rgba(255,255,255,0.04)",
        borderLeft: selected ? "3px solid #D4AF37" : "3px solid transparent",
        background: selected ? "rgba(212,175,55,0.06)" : undefined,
      }}
    >
      <Avatar name={email.from} size={36} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between mb-0.5">
          <span className={`text-sm truncate ${email.unread ? "font-bold text-slate-100" : "font-medium text-slate-300"}`}>
            {email.from}
          </span>
          <div className="flex items-center gap-1.5 ml-2 flex-shrink-0">
            {email.hasAttachment && <Paperclip size={11} className="text-slate-500" />}
            {email.starred && <Star size={11} style={{ color: "#D4AF37" }} fill="#D4AF37" />}
            <span className="text-[11px] text-slate-500">{email.time}</span>
          </div>
        </div>
        <p className={`text-xs truncate mb-0.5 ${email.unread ? "font-semibold text-slate-200" : "text-slate-400"}`}>
          {email.subject}
        </p>
        <p className="text-[11px] text-slate-600 truncate">{email.preview}</p>
      </div>
      {email.unread && (
        <div className="absolute left-1.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full" style={{ background: "#D4AF37" }} />
      )}
    </motion.button>
  );
}

/* ─── Email Preview ─── */
function EmailPreview({
  email,
  onReply,
  onSendReply,
  onArchive,
  onDelete,
  onToggleStar,
}: {
  email: Email;
  onReply: () => void;
  onSendReply: (text: string) => void;
  onArchive: () => void;
  onDelete: () => void;
  onToggleStar: () => void;
}) {
  const [threadExpanded, setThreadExpanded] = useState<Record<string, boolean>>({});
  const [replyText, setReplyText] = useState("");

  const toggleThread = (id: string) =>
    setThreadExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleSendReply = () => {
    if (!replyText.trim()) return;
    onSendReply(replyText);
    setReplyText("");
  };

  const actions = [
    { icon: Reply, label: "Reply", onClick: onReply },
    { icon: ReplyAll, label: "Reply All", onClick: onReply },
    { icon: Forward, label: "Forward", onClick: onReply },
    { icon: Archive, label: "Archive", onClick: onArchive },
    { icon: Trash2, label: "Delete", onClick: onDelete },
    { icon: Star, label: "Star", onClick: onToggleStar },
  ];

  return (
    <div className="flex flex-col h-full">
      {/* Email Header */}
      <div className="px-6 pt-6 pb-4 border-b flex-shrink-0" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
        <h2 className="text-lg font-bold text-slate-100 mb-3 leading-snug">{email.subject}</h2>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Avatar name={email.from} size={40} />
            <div>
              <p className="text-sm font-semibold text-slate-200">{email.from}</p>
              <p className="text-xs text-slate-500">{email.fromEmail}</p>
              <p className="text-xs text-slate-600 mt-0.5">To: {email.to} · {email.date}, {email.time}</p>
            </div>
          </div>
          {/* Action buttons */}
          <div className="flex items-center gap-1 flex-shrink-0">
            {actions.map(({ icon: Icon, label, onClick }) => (
              <button
                key={label}
                title={label}
                onClick={onClick}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/[0.08] transition-colors"
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Email Body + Thread */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {/* Main body */}
        <div className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
          {email.body}
        </div>

        {/* Thread messages */}
        {email.thread && email.thread.length > 0 && (
          <div className="space-y-3 mt-6">
            <div className="flex items-center gap-2">
              <div className="h-px flex-1" style={{ background: "rgba(255,255,255,0.06)" }} />
              <span className="text-[11px] text-slate-600 px-2">{email.thread.length} earlier message{email.thread.length > 1 ? "s" : ""}</span>
              <div className="h-px flex-1" style={{ background: "rgba(255,255,255,0.06)" }} />
            </div>
            {email.thread.map((msg) => {
              const expanded = threadExpanded[msg.id] ?? false;
              return (
                <div
                  key={msg.id}
                  className="rounded-xl border"
                  style={{ background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.07)" }}
                >
                  <button
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors rounded-xl"
                    onClick={() => toggleThread(msg.id)}
                  >
                    <Avatar name={msg.from} size={28} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-300">{msg.from}</span>
                        <span className="text-[11px] text-slate-600">{msg.time}</span>
                      </div>
                      {!expanded && (
                        <p className="text-[11px] text-slate-500 truncate">{msg.body.slice(0, 80)}…</p>
                      )}
                    </div>
                    {expanded ? <ChevronUp size={13} className="text-slate-600 flex-shrink-0" /> : <ChevronDown size={13} className="text-slate-600 flex-shrink-0" />}
                  </button>
                  <AnimatePresence>
                    {expanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden"
                      >
                        <p className="px-4 pb-4 pt-1 text-sm text-slate-400 leading-relaxed">{msg.body}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Reply Box */}
      <div className="flex-shrink-0 px-6 py-4 border-t" style={{ borderColor: "rgba(255,255,255,0.07)" }}>
        <div className="rounded-xl border" style={{ background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.08)" }}>
          <textarea
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={`Reply to ${email.from}…`}
            className="w-full px-4 pt-3 pb-2 bg-transparent text-sm text-slate-300 outline-none placeholder-slate-600 resize-none rounded-t-xl"
            rows={3}
          />
          <div className="flex items-center justify-between px-3 pb-3 pt-1">
            <div className="flex items-center gap-1">
              {[Bold, Italic, Link2, Paperclip].map((Icon, i) => (
                <button key={i} className="p-1.5 rounded text-slate-600 hover:text-slate-400 transition-colors">
                  <Icon size={13} />
                </button>
              ))}
            </div>
            <button
              onClick={handleSendReply}
              disabled={!replyText.trim()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-black transition-all hover:opacity-90 disabled:opacity-40"
              style={{ background: "linear-gradient(135deg,#D4AF37,#B8963E)" }}
            >
              <Send size={12} />
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Component ─── */
export default function KVlMail() {
  const [emails, setEmails] = useState<Email[]>(DEMO_EMAILS);
  const [activeFolder, setActiveFolder] = useState("inbox");
  const [selectedEmailId, setSelectedEmailId] = useState<string>("1");
  const [filter, setFilter] = useState<FilterType>("all");
  const [search, setSearch] = useState("");
  const [composing, setComposing] = useState(false);

  const selectedEmail = emails.find((e) => e.id === selectedEmailId) ?? null;

  const inboxUnreadCount = emails.filter((e) => e.folder === "inbox" && e.unread).length;
  const draftsCount = emails.filter((e) => e.folder === "drafts").length;

  function handleComposeSend(data: ComposeData) {
    const newEmail: Email = {
      id: `sent-${Date.now()}`,
      from: "You",
      fromEmail: "me@kvlcrm.com",
      to: data.to,
      subject: data.subject || "(no subject)",
      preview: data.body.slice(0, 120),
      body: data.body,
      time: "Just now",
      date: "Today",
      unread: false,
      starred: false,
      hasAttachment: false,
      folder: "sent",
    };
    setEmails((prev) => [newEmail, ...prev]);
    setComposing(false);
  }

  function handleComposeSaveDraft(data: ComposeData) {
    const draftEmail: Email = {
      id: `draft-${Date.now()}`,
      from: "You",
      fromEmail: "me@kvlcrm.com",
      to: data.to,
      subject: data.subject || "(no subject)",
      preview: data.body.slice(0, 120),
      body: data.body,
      time: "Just now",
      date: "Today",
      unread: false,
      starred: false,
      hasAttachment: false,
      folder: "drafts",
    };
    setEmails((prev) => [draftEmail, ...prev]);
    setComposing(false);
  }

  function handleSendReply(id: string, text: string) {
    setEmails((prev) =>
      prev.map((e) =>
        e.id === id
          ? {
              ...e,
              thread: [
                ...(e.thread ?? []),
                { id: `reply-${Date.now()}`, from: "You", fromEmail: "me@kvlcrm.com", time: "Just now", body: text, expanded: true },
              ],
            }
          : e
      )
    );
  }

  function handleArchive(id: string) {
    setEmails((prev) => prev.filter((e) => e.id !== id));
  }

  function handleDelete(id: string) {
    setEmails((prev) => prev.filter((e) => e.id !== id));
  }

  function handleToggleStar(id: string) {
    setEmails((prev) => prev.map((e) => (e.id === id ? { ...e, starred: !e.starred } : e)));
  }

  const filteredEmails = emails.filter((e) => {
    if (activeFolder === "starred") return e.starred;
    if (activeFolder !== "inbox") return false;
    if (filter === "unread") return e.unread;
    if (filter === "starred") return e.starred;
    if (filter === "attachments") return e.hasAttachment;
    if (search) {
      const q = search.toLowerCase();
      return (
        e.from.toLowerCase().includes(q) ||
        e.subject.toLowerCase().includes(q) ||
        e.preview.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const FILTER_CHIPS: { id: FilterType; label: string }[] = [
    { id: "all", label: "All" },
    { id: "unread", label: "Unread" },
    { id: "starred", label: "Starred" },
    { id: "attachments", label: "Attachments" },
  ];

  const storagePercent = (4.2 / 15) * 100;

  return (
    <div className="flex h-full w-full overflow-hidden" style={{ background: "#080c14" }}>
      {/* ── Left Sidebar ── */}
      <div
        className="flex-shrink-0 flex flex-col border-r"
        style={{ width: 180, background: "rgba(13,20,36,0.95)", borderColor: "rgba(255,255,255,0.06)" }}
      >
        {/* Compose */}
        <div className="px-3 pt-4 pb-3">
          <button
            onClick={() => setComposing(true)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold text-black transition-all hover:opacity-90 hover:scale-[1.02]"
            style={{ background: "linear-gradient(135deg,#D4AF37,#B8963E)", boxShadow: "0 4px 16px rgba(212,175,55,0.3)" }}
          >
            <Plus size={15} />
            Compose
          </button>
        </div>

        {/* Folders */}
        <nav className="flex-1 px-2 overflow-y-auto">
          <p className="text-[9px] font-bold uppercase tracking-widest text-slate-600 px-2 mb-1.5">Folders</p>
          {FOLDERS.map(({ id, label, icon: Icon }) => {
            const active = activeFolder === id;
            const badgeCount = id === "inbox" ? inboxUnreadCount : id === "drafts" ? draftsCount : 0;
            return (
              <button
                key={id}
                onClick={() => setActiveFolder(id)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg mb-0.5 transition-colors text-left"
                style={{
                  background: active ? "rgba(212,175,55,0.1)" : undefined,
                  color: active ? "#D4AF37" : "#94a3b8",
                }}
              >
                <Icon size={14} className="flex-shrink-0" style={{ color: active ? "#D4AF37" : undefined }} />
                <span className="flex-1 text-xs font-medium truncate">{label}</span>
                {badgeCount > 0 && id === "inbox" && (
                  <span className="text-[10px] font-bold px-1.5 rounded-full" style={{ background: "rgba(212,175,55,0.15)", color: "#D4AF37" }}>
                    {badgeCount}
                  </span>
                )}
                {id === "drafts" && badgeCount > 0 && (
                  <span className="text-[10px] font-bold px-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.07)", color: "#64748b" }}>
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}

          {/* Labels */}
          <p className="text-[9px] font-bold uppercase tracking-widest text-slate-600 px-2 mt-4 mb-1.5">Labels</p>
          {LABELS.map(({ id, label, color }) => (
            <button
              key={id}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg mb-0.5 transition-colors hover:bg-white/[0.04]"
            >
              <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} />
              <span className="text-xs text-slate-400">{label}</span>
            </button>
          ))}
        </nav>

        {/* Storage bar */}
        <div className="px-3 pb-4">
          <div className="flex items-center gap-1.5 mb-1.5">
            <HardDrive size={11} className="text-slate-600" />
            <span className="text-[10px] text-slate-600">4.2 GB of 15 GB used</span>
          </div>
          <div className="h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${storagePercent}%` }}
              transition={{ duration: 0.8, ease: "easeOut", delay: 0.3 }}
              className="h-full rounded-full"
              style={{ background: "linear-gradient(90deg,#00A86B,#D4AF37)" }}
            />
          </div>
        </div>
      </div>

      {/* ── Middle Email List ── */}
      <div
        className="flex-shrink-0 flex flex-col border-r"
        style={{ width: 320, borderColor: "rgba(255,255,255,0.06)", background: "rgba(10,15,26,0.9)" }}
      >
        {/* Search */}
        <div className="px-3 pt-4 pb-2 flex-shrink-0">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl" style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <Search size={13} className="text-slate-500 flex-shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search mail…"
              className="flex-1 bg-transparent text-xs text-slate-300 outline-none placeholder-slate-600"
            />
            {search && (
              <button onClick={() => setSearch("")} className="text-slate-600 hover:text-slate-400">
                <X size={11} />
              </button>
            )}
          </div>
        </div>

        {/* Filter chips */}
        <div className="flex gap-1.5 px-3 pb-2 flex-shrink-0 overflow-x-auto">
          {FILTER_CHIPS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className="flex-shrink-0 text-[11px] px-2.5 py-1 rounded-full font-medium transition-all"
              style={{
                background: filter === id ? "rgba(212,175,55,0.15)" : "rgba(255,255,255,0.05)",
                color: filter === id ? "#D4AF37" : "#64748b",
                border: filter === id ? "1px solid rgba(212,175,55,0.3)" : "1px solid rgba(255,255,255,0.06)",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Email list */}
        <div className="flex-1 overflow-y-auto">
          <AnimatePresence>
            {filteredEmails.map((email, i) => (
              <motion.div
                key={email.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.15, delay: i * 0.03 }}
              >
                <EmailRow
                  email={email}
                  selected={selectedEmailId === email.id}
                  onClick={() => setSelectedEmailId(email.id)}
                />
              </motion.div>
            ))}
          </AnimatePresence>

          {filteredEmails.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center px-6">
              <MailOpen size={32} className="text-slate-700 mb-3" />
              <p className="text-sm text-slate-600">No emails found</p>
            </div>
          )}

          {/* Load more */}
          {filteredEmails.length > 0 && (
            <button className="w-full py-3 text-xs text-slate-600 hover:text-slate-400 transition-colors flex items-center justify-center gap-1.5">
              <ChevronDown size={13} />
              Load more
            </button>
          )}
        </div>
      </div>

      {/* ── Right Email Preview ── */}
      <div className="flex-1 min-w-0 flex flex-col" style={{ background: "#080c14" }}>
        {selectedEmail ? (
          <AnimatePresence mode="wait">
            <motion.div
              key={selectedEmail.id}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.18 }}
              className="h-full"
            >
              <EmailPreview
                email={selectedEmail}
                onReply={() => setComposing(true)}
                onSendReply={(text) => handleSendReply(selectedEmail.id, text)}
                onArchive={() => handleArchive(selectedEmail.id)}
                onDelete={() => handleDelete(selectedEmail.id)}
                onToggleStar={() => handleToggleStar(selectedEmail.id)}
              />
            </motion.div>
          </AnimatePresence>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
              style={{ background: "rgba(212,175,55,0.1)", border: "1px solid rgba(212,175,55,0.2)" }}
            >
              <Inbox size={28} style={{ color: "#D4AF37" }} />
            </div>
            <p className="text-slate-400 text-sm font-medium mb-1">Select an email to read</p>
            <p className="text-slate-600 text-xs">Choose from the list on the left</p>
          </div>
        )}
      </div>

      {/* ── Compose Modal ── */}
      {composing && (
        <ComposeModal
          onClose={() => setComposing(false)}
          onSend={handleComposeSend}
          onSaveDraft={handleComposeSaveDraft}
        />
      )}
    </div>
  );
}
