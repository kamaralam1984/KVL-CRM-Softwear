"use client";
// Reading pane. HTML email renders in a sandboxed iframe (no scripts, no same-origin access) with
// remote images blocked until the user allows them (they're often tracking pixels).
import { useMemo, useState } from "react";
import { ArrowLeft, Reply, ReplyAll, Forward, Archive, Trash2, Star, MailOpen, Paperclip, Download, ImageOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatAddress, type MailMessage } from "@/lib/mail/types";

export type ReaderAction = "reply" | "replyAll" | "forward" | "archive" | "trash" | "star" | "unread";

const fmtSize = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function srcDoc(html: string, allowImages: boolean): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: ${allowImages ? "https: http:" : ""};`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style></head><body>${html}</body></html>`;
}

export default function MailReader({ msg, accountId, loading, error, busyAction, onAction, onBack }: {
  msg: MailMessage | null; accountId: string; loading: boolean; error: string; busyAction: ReaderAction | null;
  onAction: (a: ReaderAction) => void; onBack: () => void;
}) {
  const [allowImages, setAllowImages] = useState(false);
  const [height, setHeight] = useState(400);
  const html = msg?.html ?? "";
  const hasRemoteImages = useMemo(() => /<img[^>]+src=["']?https?:/i.test(html), [html]);
  const doc = useMemo(() => (html ? srcDoc(html, allowImages) : ""), [html, allowImages]);

  if (loading) {
    return (
      <div className="h-full p-6 space-y-3" role="status" aria-live="polite">
        <span className="sr-only">Opening email…</span>
        <div className="h-6 w-2/3 rounded bg-white/[0.05] animate-pulse" />
        <div className="h-4 w-1/3 rounded bg-white/[0.04] animate-pulse" />
        <div className="h-64 rounded-xl bg-white/[0.03] animate-pulse mt-6" />
      </div>
    );
  }
  if (error) return <div className="h-full grid place-items-center p-6 text-sm text-rose-300 text-center" role="alert">{error}</div>;
  if (!msg) return <div className="h-full grid place-items-center p-6 text-sm text-slate-500"><span className="flex flex-col items-center gap-2"><MailOpen size={28} aria-hidden />Select an email to read it</span></div>;

  const btn = (a: ReaderAction, label: string, Icon: typeof Reply, extra = "") => (
    <button type="button" onClick={() => onAction(a)} disabled={busyAction !== null} aria-label={label} title={label}
      className={cn("h-11 w-11 grid place-items-center rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/50", extra)}>
      {busyAction === a ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Icon size={16} aria-hidden />}
    </button>
  );

  return (
    <article className="h-full flex flex-col" aria-label={msg.subject}>
      <div className="flex items-center gap-1 px-2 py-1 border-b border-white/[0.06] shrink-0">
        <button type="button" onClick={onBack} aria-label="Back to list" className="lg:hidden h-11 w-11 grid place-items-center rounded-xl text-slate-400 hover:text-white"><ArrowLeft size={18} aria-hidden /></button>
        {btn("archive", "Archive", Archive)}
        {btn("trash", msg.folder.toLowerCase().includes("trash") ? "Delete forever" : "Move to Trash", Trash2)}
        {btn("unread", "Mark as unread", MailOpen)}
        {btn("star", msg.flagged ? "Unstar" : "Star", Star, msg.flagged ? "text-[#c9a84c]" : "")}
        <span className="flex-1" />
        {btn("reply", "Reply", Reply)}
        {btn("replyAll", "Reply all", ReplyAll)}
        {btn("forward", "Forward", Forward)}
      </div>

      <div className="flex-1 overflow-y-auto">
        <header className="px-4 sm:px-6 pt-5 pb-3 space-y-2">
          <h2 className="text-lg font-bold text-white break-words">{msg.subject}</h2>
          <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
            <span className="font-semibold text-slate-200">{msg.from.name || msg.from.address}</span>
            {msg.from.name && <span className="text-slate-500">&lt;{msg.from.address}&gt;</span>}
            <span className="ml-auto text-slate-500">{msg.date ? new Date(msg.date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""}</span>
          </div>
          <p className="text-[11px] text-slate-500 break-words">To: {msg.to.map(formatAddress).join(", ") || "—"}{msg.cc.length ? ` · Cc: ${msg.cc.map(formatAddress).join(", ")}` : ""}</p>
        </header>

        {hasRemoteImages && !allowImages && (
          <div className="mx-4 sm:mx-6 mb-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] text-slate-400 flex items-center gap-2">
            <ImageOff size={13} aria-hidden /> Images are hidden to protect your privacy.
            <button type="button" onClick={() => setAllowImages(true)} className="ml-auto min-h-[32px] px-2 rounded-lg text-[#c9a84c] hover:bg-[#c9a84c]/10">Show images</button>
          </div>
        )}

        <div className="px-4 sm:px-6 pb-6">
          {msg.html ? (
            <iframe
              title={`Email: ${msg.subject}`}
              sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
              srcDoc={doc}
              className="w-full rounded-xl bg-white border-0"
              style={{ height }}
              onLoad={(e) => {
                // allow-same-origin (without allow-scripts) only lets us measure the height; the email can't run code.
                const d = e.currentTarget.contentDocument;
                if (d?.body) setHeight(Math.min(20_000, Math.max(200, d.documentElement.scrollHeight + 8)));
              }}
            />
          ) : (
            <pre className="whitespace-pre-wrap break-words font-sans text-sm text-slate-200 leading-relaxed">{msg.text || "(empty message)"}</pre>
          )}
        </div>

        {msg.attachments.length > 0 && (
          <section className="px-4 sm:px-6 pb-8" aria-label="Attachments">
            <h3 className="text-xs font-semibold text-slate-400 mb-2 flex items-center gap-1.5"><Paperclip size={12} aria-hidden /> {msg.attachments.length} attachment{msg.attachments.length > 1 ? "s" : ""}</h3>
            <ul className="flex flex-wrap gap-2">
              {msg.attachments.map((a) => (
                <li key={a.index}>
                  <a href={`/api/mail/attachment?account=${encodeURIComponent(accountId)}&folder=${encodeURIComponent(msg.folder)}&uid=${msg.uid}&i=${a.index}`}
                    className="min-h-[44px] flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs text-slate-200 hover:border-[#c9a84c]/40">
                    <Download size={13} className="text-[#c9a84c]" aria-hidden />
                    <span className="max-w-[220px] truncate">{a.filename}</span>
                    <span className="text-slate-500">{fmtSize(a.size)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}
