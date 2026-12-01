"use client";
// Reply box: text (Enter sends on desktop, Shift+Enter = new line), attach a photo / video / document from the
// device (uploaded, then sent), or paste a link, quick replies, approved templates. Drafts are kept per chat
// in memory while the inbox is open (never in browser storage — customer conversations are personal data).
import { useEffect, useRef, useState } from "react";
import { Paperclip, Link2, Send, X, Zap, Loader2, FileText } from "lucide-react";
import { sendHumanMessage } from "@/lib/actions/comms";
import { UPLOAD_ACCEPT, UPLOAD_MAX_BYTES, UPLOAD_TYPES } from "@/lib/whatsapp/uploadTypes";
import { Btn, inputCls, token, s, type Row } from "../ui";
import { fmtBytes } from "./media";

const drafts = new Map<string, string>();

const paramCount = (body: string) => { const n = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])); return n.length ? Math.max(...n) : 0; };
/** {{name}} / {{firstName}} in quick replies & templates → the open contact. */
export const mergeContact = (t: string, c: Row | null) => {
  const name = s(c?.contact_name).trim();
  const named = name && name !== s(c?.contact_phone) ? name : "";
  return t.replace(/\{\{\s*firstName\s*\}\}/gi, named.split(/\s+/)[0] ?? "").replace(/\{\{\s*name\s*\}\}/gi, named);
};

interface Picked { file: File; preview: string }

async function upload(file: File): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const fd = new FormData();
  fd.append("file", file);
  const t = token();
  try {
    const res = await fetch("/api/whatsapp/upload", { method: "POST", body: fd, headers: t ? { Authorization: `Bearer ${t}` } : undefined, signal: AbortSignal.timeout(90_000) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
    return j.ok && j.url ? { ok: true, url: j.url } : { ok: false, error: j.error ?? (res.status === 401 || res.status === 403 ? "You don't have permission to send files." : `Upload failed (${res.status}).`) };
  } catch { return { ok: false, error: "Upload failed — check your connection and try again." }; }
}

export default function Composer({ conversation, quick, templates, onSent, onNote }: {
  conversation: Row; quick: Row[]; templates: Row[];
  onSent: () => Promise<void>; onNote: (msg: string) => void;
}) {
  const id = s(conversation.id);
  const sms = s(conversation.channel) === "sms";
  const [text, setTextState] = useState(() => drafts.get(id) ?? "");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [link, setLink] = useState(""), [showLink, setShowLink] = useState(false);
  const [busy, setBusy] = useState<"" | "upload" | "send">("");
  const [pendingTpl, setPendingTpl] = useState<Row | null>(null), [tplParams, setTplParams] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const approved = templates.filter((t) => t.approved);

  const setText = (v: string) => { setTextState(v); if (v) drafts.set(id, v); else drafts.delete(id); };
  // Grow the box with its text (up to ~6 lines).
  useEffect(() => { const el = boxRef.current; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 144)}px`; }, [text]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!UPLOAD_TYPES[file.type]) { onNote(`“${file.name}” can't be sent on WhatsApp — use a JPG/PNG/WebP photo, an MP4 video, or a PDF / Word / Excel / PowerPoint / text file.`); return; }
    if (file.size > UPLOAD_MAX_BYTES) { onNote(`“${file.name}” is ${fmtBytes(file.size)} — WhatsApp files must be 16 MB or smaller.`); return; }
    setShowLink(false); setLink("");
    if (!file.type.startsWith("image/")) { setPicked({ file, preview: "" }); return; }
    // data: URL preview (the page's CSP allows data: images, not blob:)
    const r = new FileReader();
    r.onload = () => setPicked({ file, preview: typeof r.result === "string" ? r.result : "" });
    r.onerror = () => setPicked({ file, preview: "" });
    r.readAsDataURL(file);
  };

  const send = async (template?: Row, params: string[] = []) => {
    if (busy) return;
    const media = !template && !sms ? (picked ? "file" : link.trim()) : "";
    if (!text.trim() && !media && !template) return;
    let mediaUrl: string | undefined;
    try {
      if (picked && !template && !sms) {
        setBusy("upload");
        const up = await upload(picked.file);
        if (!up.ok) { onNote(up.error); return; }
        mediaUrl = up.url;
      } else if (media) mediaUrl = media;
      setBusy("send");
      const body = template ? s(template.body).replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i: string) => params[Number(i) - 1] ?? "") : text;
      const r = await sendHumanMessage({
        conversationId: id, channel: sms ? "sms" : "whatsapp", phone: s(conversation.contact_phone), body, mediaUrl,
        template: template?.approved && template.meta_name ? { metaName: s(template.meta_name), language: s(template.language) || "en", params } : undefined,
      }, token());
      onNote(r.ok ? (r.detail === "Sent" ? "" : r.detail ?? "") : `Not sent: ${r.detail ?? "unknown error"}`);
      if (r.ok) {
        if (!template) { setText(""); setPicked(null); setLink(""); setShowLink(false); }
        setPendingTpl(null);
        await onSent();
        boxRef.current?.focus();
      }
    } catch { onNote("Not sent — check your connection and try again."); }
    finally { setBusy(""); }
  };

  const pickTemplate = (t: Row) => {
    const n = paramCount(s(t.body));
    if (n === 0) { void send(t, []); return; }
    const first = mergeContact("{{firstName}}", conversation);
    setPendingTpl(t); setTplParams(Array.from({ length: n }, (_, i) => (i === 0 ? first : "")));
  };

  const canSend = !busy && (Boolean(text.trim()) || (!sms && (Boolean(picked) || Boolean(link.trim()))));
  const iconBtn = "h-11 w-11 shrink-0 grid place-items-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c] disabled:opacity-40";

  return (
    <div className="border-t border-white/[0.06] p-2 space-y-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:pb-2">
      {quick.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5" aria-label="Quick replies">
          {quick.map((q) => (
            <button key={s(q.id)} type="button" onClick={() => { setText(mergeContact(s(q.body), conversation)); boxRef.current?.focus(); }}
              className="shrink-0 min-h-[32px] px-2.5 rounded-full bg-white/[0.05] text-[11px] text-slate-300 hover:bg-white/[0.1] flex items-center gap-1"><Zap size={10} aria-hidden />{s(q.name)}</button>
          ))}
        </div>
      )}

      {picked && (
        <div className="flex items-center gap-2 rounded-lg border border-[#c9a84c]/30 bg-[#c9a84c]/[0.05] p-1.5">
          {picked.preview
            // eslint-disable-next-line @next/next/no-img-element -- local data: preview of the picked file
            ? <img src={picked.preview} alt="" className="h-12 w-12 rounded-md object-cover" />
            : <span className="h-12 w-12 rounded-md grid place-items-center bg-white/[0.06] text-slate-400" aria-hidden><FileText size={18} /></span>}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-slate-200 truncate">{picked.file.name}</p>
            <p className="text-[10px] text-slate-500">{fmtBytes(picked.file.size)}{text.trim() ? " · your text goes as the caption" : ""}</p>
          </div>
          <button type="button" onClick={() => setPicked(null)} disabled={Boolean(busy)} aria-label="Remove attachment" className="h-9 w-9 grid place-items-center rounded-lg text-slate-500 hover:text-rose-400"><X size={14} aria-hidden /></button>
        </div>
      )}
      {showLink && !picked && (
        <div className="flex items-center gap-1.5">
          <label className="sr-only" htmlFor={`link-${id}`}>Attachment link</label>
          <input id={`link-${id}`} type="url" inputMode="url" className={inputCls} placeholder="https://… photo, video or PDF link" value={link} onChange={(e) => setLink(e.target.value)} />
          <button type="button" onClick={() => { setShowLink(false); setLink(""); }} aria-label="Remove link" className="h-9 w-9 shrink-0 grid place-items-center rounded-lg text-slate-500 hover:text-rose-400"><X size={14} aria-hidden /></button>
        </div>
      )}

      <div className="flex items-end gap-1">
        {!sms && (<>
          <input ref={fileRef} type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={Boolean(busy)} className={iconBtn} aria-label="Attach photo, video or document" title="Attach photo, video or document"><Paperclip size={18} aria-hidden /></button>
          <button type="button" onClick={() => { setShowLink((v) => !v); setPicked(null); }} disabled={Boolean(busy)} className={`${iconBtn} hidden sm:grid`} aria-label="Send a link to a file" aria-pressed={showLink} title="Send a file by link"><Link2 size={18} aria-hidden /></button>
        </>)}
        <label className="sr-only" htmlFor={`reply-${id}`}>Reply</label>
        <textarea id={`reply-${id}`} ref={boxRef} rows={1} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={picked ? "Add a caption…" : "Type a message"} enterKeyHint="send"
          onKeyDown={(e) => {
            // Desktop: Enter sends. Touch keyboards keep Enter for new lines (send with the button).
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); }
          }}
          onPaste={(e) => { const f = e.clipboardData.files?.[0]; if (f && !sms) { e.preventDefault(); pick(f); } }}
          className="flex-1 min-h-[44px] max-h-36 resize-none px-3 py-2.5 rounded-xl bg-white/[0.05] border border-white/[0.08] text-[14px] sm:text-xs leading-5 text-slate-200 placeholder-slate-500 outline-none focus:border-[#c9a84c]/50" />
        <button type="button" onClick={() => void send()} disabled={!canSend} aria-label={busy === "upload" ? "Uploading" : busy === "send" ? "Sending" : "Send"} title="Send"
          className="h-11 w-11 shrink-0 grid place-items-center rounded-xl bg-[#c9a84c] text-black hover:opacity-90 disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9a84c]">
          {busy ? <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send size={17} aria-hidden />}
        </button>
      </div>
      {busy === "upload" && <p className="text-[10px] text-slate-400" role="status">Uploading {picked?.file.name}…</p>}

      {approved.length > 0 && !pendingTpl && (
        <div className="flex items-center gap-1.5">
          <label className="text-[10px] text-slate-500" htmlFor={`tpl-${id}`}>Template</label>
          <select id={`tpl-${id}`} className="min-h-[36px] flex-1 sm:flex-none bg-[#0a1628] border border-white/[0.08] rounded-md text-[11px] text-slate-300 px-2" value="" disabled={Boolean(busy)}
            onChange={(e) => { const t = approved.find((x) => x.id === e.target.value); if (t) pickTemplate(t); }}>
            <option value="">Send an approved template…</option>{approved.map((t) => <option key={s(t.id)} value={s(t.id)}>{s(t.name)}</option>)}
          </select>
        </div>
      )}
      {pendingTpl && (
        <div className="rounded-lg border border-[#c9a84c]/30 bg-[#c9a84c]/[0.05] p-2 space-y-1.5">
          <p className="text-[11px] text-slate-300 whitespace-pre-wrap">{s(pendingTpl.body)}</p>
          {tplParams.map((v, i) => <input key={i} className={inputCls} aria-label={`Value for {{${i + 1}}}`} placeholder={`Value for {{${i + 1}}}`} value={v} onChange={(e) => setTplParams((p) => p.map((x, j) => (j === i ? e.target.value : x)))} />)}
          <div className="flex gap-1.5"><Btn tone="gold" disabled={Boolean(busy) || tplParams.some((v) => !v.trim())} onClick={() => void send(pendingTpl, tplParams)}>{busy ? "Sending…" : "Send template"}</Btn><Btn onClick={() => setPendingTpl(null)}>Cancel</Btn></div>
        </div>
      )}
    </div>
  );
}
