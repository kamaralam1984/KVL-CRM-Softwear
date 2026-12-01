// Chat date/time labels and clickable links in message text (Indian locale, the browser's time zone).
import { Fragment } from "react";

const LOCALE = "en-IN";
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (d: Date) => Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000);
const valid = (iso: unknown) => { const d = new Date(String(iso ?? "")); return iso && !Number.isNaN(d.getTime()) ? d : null; };

export const timeOf = (iso: unknown) => valid(iso)?.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" }) ?? "";

/** Divider between days in a thread: Today / Yesterday / Monday / 12 Nov 2026. */
export function dayLabel(iso: unknown): string {
  const d = valid(iso);
  if (!d) return "";
  const n = daysAgo(d);
  if (n === 0) return "Today";
  if (n === 1) return "Yesterday";
  if (n > 1 && n < 7) return d.toLocaleDateString(LOCALE, { weekday: "long" });
  return d.toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
}

/** Conversation list: 3:45 pm today, else Yesterday / Mon / 12/11/26. */
export function listTime(iso: unknown): string {
  const d = valid(iso);
  if (!d) return "";
  const n = daysAgo(d);
  if (n === 0) return timeOf(iso);
  if (n === 1) return "Yesterday";
  if (n > 1 && n < 7) return d.toLocaleDateString(LOCALE, { weekday: "short" });
  return d.toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export const dayKey = (iso: unknown) => { const d = valid(iso); return d ? startOfDay(d) : 0; };

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;

/** Message text with http(s) links clickable (opened in a new tab, no referrer). */
export function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return <>{parts.map((p, i) => (i % 2 === 1
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow" className="text-sky-400 underline underline-offset-2 break-all">{p}</a>
    : <Fragment key={i}>{p}</Fragment>))}</>;
}

export function initials(name: string): string {
  const w = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!w.length) return "#";
  if (/^\d/.test(w[0])) return "#";
  return (w[0][0] + (w[1]?.[0] ?? "")).toUpperCase();
}
