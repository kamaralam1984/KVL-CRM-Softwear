// "online" / "typing…" / "last seen today at 10:41 am" for a WhatsApp number, as the WhatsApp app shows it.
// The presence comes from another linked line that watches the number (WHATSAPP_QR_WATCH_PRESENCE) and refreshes
// it about once a minute, so an "online" older than STALE_MS is no longer claimed.

/** WhatsApp presence of a number as another linked line sees it. `at` = when it was last reported (ms). */
export type WaPresence = { status: "online" | "typing" | "recording" | "offline" | "unknown"; lastSeen: number | null; at: number | null };

export const PRESENCE_STALE_MS = 3 * 60_000;
const TZ = "Asia/Kolkata";
const dayKey = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });

export function lastSeenText(lastSeen: number, now = Date.now()): string {
  const time = new Date(lastSeen).toLocaleTimeString("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  if (dayKey(lastSeen) === dayKey(now)) return `last seen today at ${time}`;
  if (dayKey(lastSeen) === dayKey(now - 86_400_000)) return `last seen yesterday at ${time}`;
  return `last seen ${new Date(lastSeen).toLocaleDateString("en-IN", { timeZone: TZ, day: "numeric", month: "short" })} at ${time}`;
}

/**
 * A message typed on the line's own phone proves it was on WhatsApp at that moment. WhatsApp sometimes stops pushing
 * presence to the watching line for hours, so "last seen" is the later of the reported last seen and that message.
 */
export function withPhoneActivity(p: WaPresence | undefined, lastPhoneAt: number | null): WaPresence | undefined {
  if (lastPhoneAt == null) return p;
  if (!p) return { status: "unknown", lastSeen: lastPhoneAt, at: null };
  return p.lastSeen != null && p.lastSeen >= lastPhoneAt ? p : { ...p, lastSeen: lastPhoneAt };
}

/** What to show for a presence right now, or null when nothing reliable is known. */
export function presenceText(p: WaPresence | undefined, now = Date.now()): { text: string; live: boolean } | null {
  if (!p) return null;
  const fresh = p.at != null && now - p.at < PRESENCE_STALE_MS;
  if (fresh && p.status === "online") return { text: "online", live: true };
  if (fresh && p.status === "typing") return { text: "typing…", live: true };
  if (fresh && p.status === "recording") return { text: "recording audio…", live: true };
  if (p.lastSeen) return { text: lastSeenText(p.lastSeen, now), live: false };
  return null;
}
