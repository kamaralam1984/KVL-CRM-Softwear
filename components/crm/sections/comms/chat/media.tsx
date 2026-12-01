"use client";
// How one chat attachment renders: photo / sticker / video / voice note / document card.
// Stored attachments come with their real type from getThread (media_mime / media_name / media_size); older
// rows and external links fall back to the message label ("[video] …") and then the URL's extension.
import { useState } from "react";
import { Download, ExternalLink, FileText, FileSpreadsheet, FileAudio, FileVideo, File as FileIcon, FileX, Maximize2 } from "lucide-react";
import { s, type Row } from "../ui";

export interface MediaInfo { url: string; mime: string; name: string; size: number; caption: string; label: string; missing?: boolean }
export type ViewKind = "image" | "sticker" | "video" | "audio" | "document" | "unknown";

const LABEL = /^\[(image|video|voice note|audio|document|sticker|media)\]\s*/i;

/** The attachment on a message, or null. Older replies / broadcasts carried it as "\n[media] <url>" in the text. */
export function mediaOf(m: Row): MediaInfo | null {
  let url = s(m.media_url).trim();
  let text = s(m.body);
  if (!url) {
    const hit = /(?:^|\n)\[media\] (https?:\/\/\S+)\s*$/.exec(text);
    if (!hit) return null;
    url = hit[1];
    text = text.slice(0, hit.index);
  }
  const label = text.trim();
  return { url, mime: s(m.media_mime).toLowerCase(), name: s(m.media_name), size: Number(m.media_size) || 0, label, caption: label.replace(LABEL, "").trim(), missing: m.media_missing === true };
}

const ext = (url: string) => (/\.([a-z0-9]{2,5})$/i.exec(url.split(/[?#]/)[0])?.[1] ?? "").toLowerCase();

export function viewKind(i: MediaInfo): ViewKind {
  const sticker = /^\[sticker\]/i.test(i.label);
  if (i.mime) {
    if (/^image\/(jpeg|png|webp|gif)/.test(i.mime)) return sticker ? "sticker" : "image";
    if (/^video\//.test(i.mime)) return "video";
    if (/^audio\//.test(i.mime)) return "audio";
    return "document";
  }
  if (sticker) return "sticker";
  if (/^\[video\]/i.test(i.label)) return "video";
  if (/^\[(voice note|audio)\]/i.test(i.label)) return "audio";
  if (/^\[document\]/i.test(i.label)) return "document";
  if (/^\[image\]/i.test(i.label)) return "image";
  const e = ext(i.url);
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(e)) return "image";
  if (["mp4", "3gp", "mov", "webm", "m4v"].includes(e)) return "video";
  if (["mp3", "ogg", "opus", "m4a", "aac", "amr", "wav"].includes(e)) return "audio";
  if (e) return "document";
  return "unknown";
}

export const fmtBytes = (n: number) => (!n ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Same-origin stored media takes ?dl=1 (served as an attachment) — the only reliable download on phones. */
export function downloadUrl(url: string): string {
  if (!url.startsWith("/api/whatsapp/media/")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}dl=1`;
}

export function displayName(i: MediaInfo, kind: ViewKind): string {
  if (i.name) return i.name;
  const last = decodeURIComponent(i.url.split(/[?#]/)[0].split("/").pop() ?? "");
  if (/\.[a-z0-9]{2,5}$/i.test(last)) return last;
  return kind === "audio" ? "Voice note" : kind === "video" ? "Video" : kind === "image" ? "Photo" : i.caption || "Attachment";
}

function DocIcon({ mime, name }: { mime: string; name: string }) {
  const e = ext(name);
  const [Icon, tone] = mime === "application/pdf" || e === "pdf" ? [FileText, "text-rose-400 bg-rose-500/10"]
    : /sheet|excel|csv/.test(mime) || ["xls", "xlsx", "csv"].includes(e) ? [FileSpreadsheet, "text-emerald-400 bg-emerald-500/10"]
    : /^audio\//.test(mime) ? [FileAudio, "text-sky-400 bg-sky-500/10"]
    : /^video\//.test(mime) ? [FileVideo, "text-violet-400 bg-violet-500/10"]
    : /word|text/.test(mime) || ["doc", "docx", "txt"].includes(e) ? [FileText, "text-blue-400 bg-blue-500/10"]
    : [FileIcon, "text-slate-400 bg-white/[0.06]"];
  return <span className={`h-10 w-10 shrink-0 grid place-items-center rounded-lg ${tone}`} aria-hidden><Icon size={18} /></span>;
}

const iconBtn = "h-10 w-10 shrink-0 grid place-items-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c]";

/** File card with Open (new tab — PDFs preview in the browser) and Download. */
export function DocCard({ info, kind, note }: { info: MediaInfo; kind: ViewKind; note?: string }) {
  const name = displayName(info, kind);
  const meta = [ext(name).toUpperCase() || (info.mime.split("/")[1] ?? "").toUpperCase(), fmtBytes(info.size)].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/10 p-1.5 pr-1 w-[16rem] max-w-full whitespace-normal">
      <DocIcon mime={info.mime} name={name} />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-slate-100 truncate" title={name}>{name}</p>
        <p className="text-[10px] text-slate-500 truncate">{note ?? (meta || "File")}</p>
      </div>
      <a href={info.url} target="_blank" rel="noopener noreferrer" className={iconBtn} aria-label={`Open ${name}`} title="Open"><ExternalLink size={15} aria-hidden /></a>
      <a href={downloadUrl(info.url)} download={name} className={iconBtn} aria-label={`Download ${name}`} title="Download"><Download size={15} aria-hidden /></a>
    </div>
  );
}

/** The message had an attachment whose file no longer exists on the server — no dead Open/Download buttons. */
export function MissingCard({ info, kind }: { info: MediaInfo; kind: ViewKind }) {
  const what = kind === "image" || kind === "sticker" ? "Photo" : kind === "video" ? "Video" : kind === "audio" ? "Voice note" : "File";
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-white/[0.1] p-1.5 pr-3 w-[16rem] max-w-full whitespace-normal">
      <span className="h-10 w-10 shrink-0 grid place-items-center rounded-lg bg-white/[0.04] text-slate-500" aria-hidden><FileX size={18} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-slate-300 truncate">{info.name || what} not available</p>
        <p className="text-[10px] text-slate-500">The file is no longer stored — see the phone</p>
      </div>
    </div>
  );
}

/** Can this browser play the clip? (WhatsApp voice notes are Ogg/Opus, which older iPhones can't.) */
function playable(tag: "audio" | "video", mime: string): boolean {
  if (!mime || typeof document === "undefined") return true;
  return document.createElement(tag).canPlayType(mime) !== "";
}

export function MessageMedia({ info, onOpen, onLoad }: { info: MediaInfo; onOpen?: () => void; onLoad?: () => void }) {
  const [kind, setKind] = useState<ViewKind>(() => viewKind(info));
  const [broken, setBroken] = useState(false);
  const name = displayName(info, kind);

  if (info.missing) return <MissingCard info={info} kind={kind} />;
  if (broken) return <DocCard info={info} kind={kind} note={kind === "audio" ? "Can't play here — download to listen" : kind === "video" ? "Can't play here — download to watch" : "Preview unavailable — open or download"} />;

  if (kind === "image" || kind === "sticker" || kind === "unknown") {
    return (
      <button type="button" onClick={onOpen} aria-label={`View ${kind === "sticker" ? "sticker" : "photo"} full screen`}
        className={`block overflow-hidden rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c] ${kind === "sticker" ? "" : "bg-black/20"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, user-supplied attachment; not optimisable by next/image */}
        <img src={info.url} alt={info.caption || (kind === "sticker" ? "Sticker" : "Photo")} loading="lazy" decoding="async"
          onLoad={onLoad} onError={() => (kind === "unknown" ? setKind("video") : setBroken(true))}
          className={kind === "sticker" ? "h-32 w-32 object-contain" : "block max-w-full w-auto h-auto max-h-72 sm:max-h-80 min-h-[4rem] min-w-[6rem] object-cover"} />
      </button>
    );
  }
  if (kind === "video") {
    if (!playable("video", info.mime)) return <DocCard info={info} kind={kind} note="Can't play here — download to watch" />;
    return (
      <div className="relative w-[18rem] max-w-full">
        {/* #t=0.1 makes iPhones draw the first frame instead of a black box */}
        <video src={`${info.url}#t=0.1`} controls playsInline preload="metadata" onLoadedMetadata={onLoad} onError={() => setBroken(true)}
          className="block w-full max-h-80 rounded-lg bg-black" aria-label={name} />
        {onOpen && (
          <button type="button" onClick={onOpen} aria-label="Play video full screen" title="Full screen"
            className="absolute top-1.5 right-1.5 h-9 w-9 grid place-items-center rounded-lg bg-black/60 text-white hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c]">
            <Maximize2 size={14} aria-hidden /></button>
        )}
      </div>
    );
  }
  if (kind === "audio") {
    if (!playable("audio", info.mime)) return <DocCard info={info} kind={kind} note="Can't play here — download to listen" />;
    return (
      <div className="w-[16rem] max-w-full">
        <audio src={info.url} controls preload="metadata" onError={() => setBroken(true)} className="block w-full h-10" aria-label={name} />
      </div>
    );
  }
  return <DocCard info={info} kind={kind} />;
}
