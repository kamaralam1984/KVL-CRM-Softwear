"use client";
// Every photo, video, voice note and document in one chat — newest first. Photos/videos open the viewer.
import { useState } from "react";
import { Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { DocCard, MessageMedia, type MediaInfo, type ViewKind } from "./media";
import { dayLabel } from "./format";

export interface GalleryEntry { id: string; info: MediaInfo; kind: ViewKind; at: string; viewerIndex: number | null }

export default function MediaGallery({ entries, onOpen }: { entries: GalleryEntry[]; onOpen: (viewerIndex: number) => void }) {
  const visual = entries.filter((e) => e.viewerIndex != null).reverse();
  const files = entries.filter((e) => e.kind === "document").reverse();
  const audio = entries.filter((e) => e.kind === "audio").reverse();
  const [tab, setTab] = useState<"media" | "docs" | "audio">(visual.length || (!files.length && !audio.length) ? "media" : files.length ? "docs" : "audio");
  const tabs = [["media", "Photos & videos", visual.length], ["docs", "Documents", files.length], ["audio", "Voice notes", audio.length]] as const;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex gap-1.5 p-2 overflow-x-auto border-b border-white/[0.06]" role="tablist" aria-label="Shared media">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn("shrink-0 min-h-[32px] px-3 rounded-full text-[11px] border", tab === k ? "border-[#c9a84c]/60 bg-[#c9a84c]/10 text-[#e6c870]" : "border-white/[0.08] text-slate-400 hover:text-slate-200")}>
            {label} <span className="opacity-70">{n}</span>
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-2" role="tabpanel">
        {tab === "media" && (visual.length === 0 ? <Empty what="photos or videos" /> : (
          <ul className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-1.5">
            {visual.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onOpen(e.viewerIndex!)} aria-label={`Open ${e.kind === "video" ? "video" : "photo"} from ${dayLabel(e.at)}`}
                  className="relative block w-full aspect-square overflow-hidden rounded-lg bg-black/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c]">
                  {e.kind === "video"
                    ? <video src={`${e.info.url}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover pointer-events-none" aria-hidden />
                    // eslint-disable-next-line @next/next/no-img-element -- signed, user-supplied attachment
                    : <img src={e.info.url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
                  {e.kind === "video" && <span className="absolute inset-0 grid place-items-center" aria-hidden><span className="h-9 w-9 grid place-items-center rounded-full bg-black/60 text-white"><Play size={15} /></span></span>}
                </button>
              </li>
            ))}
          </ul>
        ))}
        {tab === "docs" && (files.length === 0 ? <Empty what="documents" /> : (
          <ul className="space-y-1.5">{files.map((e) => <li key={e.id} className="flex flex-col gap-0.5"><DocCard info={e.info} kind={e.kind} /><span className="text-[10px] text-slate-500 pl-1">{dayLabel(e.at)}</span></li>)}</ul>
        ))}
        {tab === "audio" && (audio.length === 0 ? <Empty what="voice notes" /> : (
          <ul className="space-y-2">{audio.map((e) => <li key={e.id} className="flex flex-col gap-0.5"><MessageMedia info={e.info} /><span className="text-[10px] text-slate-500 pl-1">{dayLabel(e.at)}</span></li>)}</ul>
        ))}
      </div>
    </div>
  );
}

const Empty = ({ what }: { what: string }) => <p className="p-6 text-center text-[11px] text-slate-500">No {what} in this chat yet.</p>;
