"use client";
// Full-screen photo / video viewer for a chat: swipe or ← → between the chat's media, tap a photo to zoom,
// download or open the original. Rendered in a portal (always dark), focus-trapped by Radix Dialog.
import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Download, ExternalLink, X } from "lucide-react";
import { downloadUrl, type MediaInfo } from "./media";

export interface ViewerItem { id: string; info: MediaInfo; video: boolean; name: string; at: string; outbound: boolean }

const ctl = "h-11 w-11 grid place-items-center rounded-full text-white/85 hover:text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c9a84c] disabled:opacity-30";

export default function MediaViewer({ items, index, onIndex, onClose }: { items: ViewerItem[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) {
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const touchX = useRef<number | null>(null);
  const item = index != null ? items[index] : undefined;
  const go = (d: number) => {
    if (index == null) return;
    const n = index + d;
    if (n >= 0 && n < items.length) { setZoomed(false); onIndex(n); }
  };

  return (
    <Dialog.Root open={Boolean(item)} onOpenChange={(v) => { if (!v) { setZoomed(false); onClose(); } }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/95" />
        <Dialog.Content
          className="fixed inset-0 z-[91] flex flex-col outline-none text-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          onKeyDown={(e) => { if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); }}
          aria-describedby={undefined}
        >
          {item && (<>
            <div className="flex items-center gap-1 px-2 sm:px-4 h-14 shrink-0">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-[13px] font-semibold truncate">{item.outbound ? "You" : "Customer"} · {item.name}</Dialog.Title>
                <p className="text-[11px] text-white/60">{item.at}{items.length > 1 ? ` · ${index! + 1} of ${items.length}` : ""}</p>
              </div>
              <a href={downloadUrl(item.info.url)} download={item.name} className={ctl} aria-label="Download" title="Download"><Download size={18} aria-hidden /></a>
              <a href={item.info.url} target="_blank" rel="noopener noreferrer" className={`${ctl} hidden sm:grid`} aria-label="Open original in a new tab" title="Open original"><ExternalLink size={18} aria-hidden /></a>
              <Dialog.Close className={ctl} aria-label="Close viewer" title="Close (Esc)"><X size={20} aria-hidden /></Dialog.Close>
            </div>

            <div className="relative flex-1 min-h-0 flex items-center justify-center"
              onTouchStart={(e) => { touchX.current = zoomed ? null : e.touches[0].clientX; }}
              onTouchEnd={(e) => {
                if (touchX.current == null) return;
                const dx = e.changedTouches[0].clientX - touchX.current;
                touchX.current = null;
                if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
              }}>
              {failed === item.id ? (
                <p className="text-sm text-white/70 px-6 text-center">This file can&apos;t be previewed here. Use Download to save it.</p>
              ) : item.video ? (
                <video key={item.id} src={item.info.url} controls autoPlay playsInline onError={() => setFailed(item.id)} className="max-h-full max-w-full" aria-label={item.name} />
              ) : (
                <div className={`h-full w-full ${zoomed ? "overflow-auto" : "flex items-center justify-center overflow-hidden"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- signed, user-supplied attachment */}
                  <img key={item.id} src={item.info.url} alt={item.info.caption || item.name} onError={() => setFailed(item.id)}
                    onClick={() => setZoomed((z) => !z)}
                    className={zoomed ? "max-w-none w-[200%] sm:w-auto cursor-zoom-out" : "max-h-full max-w-full object-contain cursor-zoom-in select-none"} />
                </div>
              )}
              {items.length > 1 && (<>
                <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous" className={`${ctl} absolute left-2 top-1/2 -translate-y-1/2 bg-black/40 hidden sm:grid`}><ChevronLeft size={22} aria-hidden /></button>
                <button type="button" onClick={() => go(1)} disabled={index === items.length - 1} aria-label="Next" className={`${ctl} absolute right-2 top-1/2 -translate-y-1/2 bg-black/40 hidden sm:grid`}><ChevronRight size={22} aria-hidden /></button>
              </>)}
            </div>

            {item.info.caption && <p className="shrink-0 max-h-28 overflow-y-auto px-4 py-3 text-[13px] text-white/90 text-center whitespace-pre-wrap break-words">{item.info.caption}</p>}
            {items.length > 1 && (
              <div className="sm:hidden shrink-0 flex justify-center gap-6 pb-2">
                <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous" className={ctl}><ChevronLeft size={22} aria-hidden /></button>
                <button type="button" onClick={() => go(1)} disabled={index === items.length - 1} aria-label="Next" className={ctl}><ChevronRight size={22} aria-hidden /></button>
              </div>
            )}
          </>)}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
