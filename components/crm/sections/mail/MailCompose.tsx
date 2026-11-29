"use client";
// Compose / reply / forward. Full-screen sheet on phones, a dialog on larger screens.
import { useEffect, useRef, useState } from "react";
import { X, Paperclip, Send, Loader2, AlertTriangle } from "lucide-react";
import { getAccessToken } from "@/lib/security/clientSession";
import { MAX_ATTACHMENTS_BYTES, parseAddressList } from "@/lib/mail/types";

export interface ComposeDraft {
  to: string; cc: string; bcc: string; subject: string; text: string;
  inReplyTo?: string; references?: string[]; replyFolder?: string; replyUid?: number;
}

const input = "w-full min-h-[44px] bg-transparent px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none";

export default function MailCompose({ accountId, fromLabel, initial, onClose, onSent }: {
  accountId: string; fromLabel: string; initial: ComposeDraft; onClose: () => void; onSent: (savedToSent: boolean) => void;
}) {
  const [d, setD] = useState<ComposeDraft>(initial);
  const [files, setFiles] = useState<File[]>([]);
  const [showCc, setShowCc] = useState(Boolean(initial.cc || initial.bcc));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const total = files.reduce((n, f) => n + f.size, 0);
  const dirty = d.text !== initial.text || d.to !== initial.to || d.subject !== initial.subject || files.length > 0;

  useEffect(() => {
    (initial.to ? bodyRef.current : firstField.current)?.focus();
    if (initial.to && bodyRef.current) bodyRef.current.setSelectionRange(0, 0);
  }, [initial.to]);

  function close() {
    if (dirty && !sending) { setConfirmDiscard(true); return; }
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const lists = [parseAddressList(d.to), parseAddressList(d.cc), parseAddressList(d.bcc)];
    if (lists.some((l) => l === null)) { setError("One of the email addresses isn't valid."); return; }
    if (lists.every((l) => l!.length === 0)) { setError("Add at least one recipient."); return; }
    if (total > MAX_ATTACHMENTS_BYTES) { setError("Attachments can be up to 15 MB in total."); return; }
    setSending(true); setError("");
    try {
      const fd = new FormData();
      fd.set("accountId", accountId);
      fd.set("to", d.to); fd.set("cc", d.cc); fd.set("bcc", d.bcc);
      fd.set("subject", d.subject); fd.set("text", d.text);
      if (d.inReplyTo) fd.set("inReplyTo", d.inReplyTo);
      if (d.references?.length) fd.set("references", JSON.stringify(d.references));
      if (d.replyFolder && d.replyUid) { fd.set("replyFolder", d.replyFolder); fd.set("replyUid", String(d.replyUid)); }
      files.forEach((f) => fd.append("files", f));
      const token = getAccessToken();
      const res = await fetch("/api/mail/send", { method: "POST", body: fd, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; savedToSent?: boolean };
      if (!res.ok || !j.ok) throw new Error(j.error || `Sending failed (${res.status}).`);
      onSent(Boolean(j.savedToSent));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sending failed.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] bg-black/50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="compose-title">
      <form onSubmit={send} className="w-full sm:max-w-2xl h-[100dvh] sm:h-auto sm:max-h-[90vh] flex flex-col bg-[#0d1420] sm:rounded-2xl border border-white/[0.08] shadow-2xl pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between px-4 py-2 border-b border-white/[0.06]">
          <h2 id="compose-title" className="text-sm font-bold text-white">{initial.inReplyTo ? "Reply" : initial.subject.startsWith("Fwd:") ? "Forward" : "New email"}</h2>
          <button type="button" onClick={close} aria-label="Close" className="h-11 w-11 grid place-items-center rounded-xl text-slate-400 hover:text-white"><X size={18} aria-hidden /></button>
        </div>

        <div className="divide-y divide-white/[0.06] border-b border-white/[0.06]">
          <p className="px-3 py-2 text-[11px] text-slate-500">From: {fromLabel}</p>
          <div className="flex items-center">
            <label htmlFor="mc-to" className="pl-3 text-xs text-slate-500 w-12">To</label>
            <input id="mc-to" ref={firstField} type="text" inputMode="email" autoComplete="email" className={input} value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} placeholder="name@company.com, …" />
            {!showCc && <button type="button" onClick={() => setShowCc(true)} className="px-3 min-h-[44px] text-xs text-slate-500 hover:text-slate-300">Cc/Bcc</button>}
          </div>
          {showCc && (
            <>
              <div className="flex items-center"><label htmlFor="mc-cc" className="pl-3 text-xs text-slate-500 w-12">Cc</label><input id="mc-cc" type="text" inputMode="email" className={input} value={d.cc} onChange={(e) => setD({ ...d, cc: e.target.value })} /></div>
              <div className="flex items-center"><label htmlFor="mc-bcc" className="pl-3 text-xs text-slate-500 w-12">Bcc</label><input id="mc-bcc" type="text" inputMode="email" className={input} value={d.bcc} onChange={(e) => setD({ ...d, bcc: e.target.value })} /></div>
            </>
          )}
          <div className="flex items-center"><label htmlFor="mc-subject" className="pl-3 text-xs text-slate-500 w-12">Subject</label><input id="mc-subject" type="text" className={input} value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} /></div>
        </div>

        <label htmlFor="mc-body" className="sr-only">Message</label>
        <textarea id="mc-body" ref={bodyRef} className="flex-1 min-h-[220px] sm:min-h-[300px] w-full resize-none bg-transparent px-4 py-3 text-sm text-slate-200 leading-relaxed focus:outline-none" value={d.text} onChange={(e) => setD({ ...d, text: e.target.value })} />

        {files.length > 0 && (
          <ul className="px-3 pb-2 flex flex-wrap gap-2" aria-label="Attachments">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-lg border border-white/[0.08] pl-2 text-[11px] text-slate-300">
                <span className="max-w-[180px] truncate">{f.name}</span>
                <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="h-8 w-8 grid place-items-center text-slate-500 hover:text-white"><X size={12} aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}

        {error && <p role="alert" className="mx-3 mb-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex gap-2"><AlertTriangle size={13} className="shrink-0 mt-px" aria-hidden />{error}</p>}
        {confirmDiscard && (
          <div role="alert" className="mx-3 mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center gap-2">
            Discard this email? What you wrote will be lost.
            <button type="button" onClick={onClose} className="min-h-[36px] px-3 rounded-lg bg-amber-500/20 font-semibold">Discard</button>
            <button type="button" onClick={() => setConfirmDiscard(false)} className="min-h-[36px] px-3 rounded-lg border border-white/10">Keep writing</button>
          </div>
        )}

        <div className="flex items-center gap-2 px-3 py-2 border-t border-white/[0.06]">
          <button type="submit" disabled={sending} className="min-h-[44px] px-5 rounded-xl bg-[#c9a84c] text-[#0b0f17] text-sm font-bold flex items-center gap-2 hover:bg-[#d6b75c] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/60">
            {sending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />} {sending ? "Sending…" : "Send"}
          </button>
          <label className="h-11 w-11 grid place-items-center rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer focus-within:ring-2 focus-within:ring-[#c9a84c]/50" title="Attach files">
            <Paperclip size={16} aria-hidden /><span className="sr-only">Attach files</span>
            <input type="file" multiple className="sr-only" onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])]); e.target.value = ""; }} />
          </label>
          <span className={total > MAX_ATTACHMENTS_BYTES ? "text-[11px] text-rose-400" : "text-[11px] text-slate-500"}>{files.length ? `${(total / 1_048_576).toFixed(1)} / 15 MB` : ""}</span>
        </div>
      </form>
    </div>
  );
}
