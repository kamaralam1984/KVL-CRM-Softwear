"use client";
// WhatsApp-style "online" / "typing…" / "last seen …" label for a WhatsApp line (rules in lib/whatsapp/presence.ts).
import { presenceText, type WaPresence } from "@/lib/whatsapp/presence";

export { presenceText };

export default function WaPresenceLabel({ presence, className = "" }: { presence?: WaPresence; className?: string }) {
  const t = presenceText(presence);
  if (!t) return null;
  return (
    <span className={`${t.live ? "text-emerald-400" : "text-slate-400"} ${className}`} title="WhatsApp online / last seen of this number">
      {t.live && <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 mr-1 align-middle" aria-hidden />}
      {t.text}
    </span>
  );
}
