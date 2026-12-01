// Inbound WhatsApp media: download from the provider, store in wa_media, serve through a signed URL.
// Server-only. Never throws (returns null on any failure so a bad attachment can't lose the message itself).

import { createHmac, timingSafeEqual } from "crypto";
import { getDb } from "@/lib/db";

export const MAX_MEDIA_BYTES = 16 * 1024 * 1024; // WhatsApp-compressed videos fit; keep in step with whatsapp-qr MAX_MEDIA
const GRAPH = "https://graph.facebook.com/v21.0";

export type MediaKind = "image" | "audio" | "video" | "document" | "sticker";
export interface DownloadedMedia { data: Buffer; mime: string; filename?: string }

function secret(): string | null { return process.env.WA_CONFIG_KEY ?? process.env.AUTH_JWT_SECRET ?? null; }
export function mediaSig(id: string): string {
  const k = secret();
  return k ? createHmac("sha256", k).update(`wa-media:${id}`).digest("hex").slice(0, 32) : "";
}
export function verifyMediaSig(id: string, sig: string | null): boolean {
  const want = mediaSig(id);
  if (!want) return true; // no signing secret configured → unguessable uuid is the only protection (dev/demo)
  const a = Buffer.from(want), b = Buffer.from(sig ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Label used as the message text for a media message (also what the AI / drip engine "sees"). */
export function mediaLabel(kind: string, caption?: string): string {
  const base = kind === "audio" ? "[voice note]" : kind === "sticker" ? "[sticker]" : `[${kind}]`;
  return caption ? `${base} ${caption}` : base;
}

export async function saveInboundMedia(m: DownloadedMedia): Promise<string | null> {
  try {
    if (!m.data.length || m.data.length > MAX_MEDIA_BYTES) return null;
    const { data, error } = await getDb().from("wa_media").insert({ mime: m.mime || "application/octet-stream", filename: (m.filename ?? "").slice(0, 200), size: m.data.length, data_b64: m.data.toString("base64") }).select("id").single();
    if (error || !data) { console.error("[wa-media] save failed:", error?.message); return null; }
    const id = String(data.id), sig = mediaSig(id);
    return `/api/whatsapp/media/${id}${sig ? `?sig=${sig}` : ""}`;
  } catch (err) { console.error("[wa-media] save error:", err); return null; }
}

/** Meta Cloud API: media id → short-lived URL → bytes (both calls need the bearer token). */
export async function downloadCloudMedia(mediaId: string, env: NodeJS.ProcessEnv, filename?: string): Promise<DownloadedMedia | null> {
  const token = env.WHATSAPP_CLOUD_TOKEN;
  if (!token || !mediaId) return null;
  try {
    const meta = await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (!meta.ok) return null;
    const j = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!j.url || (j.file_size ?? 0) > MAX_MEDIA_BYTES) return null;
    const res = await fetch(j.url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return null;
    return { data: Buffer.from(await res.arrayBuffer()), mime: j.mime_type ?? res.headers.get("content-type") ?? "", filename };
  } catch (err) { console.error("[wa-media] cloud download failed:", err); return null; }
}

/** Twilio: MediaUrl0 needs Basic auth (account SID : auth token). */
export async function downloadTwilioMedia(url: string, mime: string): Promise<DownloadedMedia | null> {
  const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !tok || !/^https:\/\/api\.twilio\.com\//.test(url)) return null;
  try {
    const res = await fetch(url, { headers: { Authorization: `Basic ${Buffer.from(`${sid}:${tok}`).toString("base64")}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return null;
    return { data: Buffer.from(await res.arrayBuffer()), mime: mime || res.headers.get("content-type") || "" };
  } catch (err) { console.error("[wa-media] twilio download failed:", err); return null; }
}

/** Stored-media URLs look like /api/whatsapp/media/<uuid>[/<file name>]?sig=… (optionally absolute) — the uuid, or null for any other link. */
export function storedMediaId(url: string): string | null {
  const m = /^(?:https?:\/\/[^/]+)?\/api\/whatsapp\/media\/([0-9a-f-]{36})(?:[/?]|$)/i.exec(url.trim());
  return m ? m[1].toLowerCase() : null;
}

/** Cheap content check: the first bytes must match what the declared type claims (a renamed .exe is refused). */
export function looksLike(mime: string, head: Uint8Array): boolean {
  const at = (sig: number[], off = 0) => sig.every((b, i) => head[off + i] === b);
  switch (mime) {
    case "image/jpeg": return at([0xff, 0xd8, 0xff]);
    case "image/png": return at([0x89, 0x50, 0x4e, 0x47]);
    case "image/webp": return at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8);
    case "video/mp4": case "video/3gpp": return at([0x66, 0x74, 0x79, 0x70], 4); // "ftyp"
    case "application/pdf": return at([0x25, 0x50, 0x44, 0x46]); // %PDF
    case "application/msword": case "application/vnd.ms-excel": case "application/vnd.ms-powerpoint": return at([0xd0, 0xcf, 0x11, 0xe0]);
    case "text/plain": case "text/csv": return !head.includes(0);
    default: return at([0x50, 0x4b, 0x03, 0x04]); // OOXML (docx/xlsx/pptx) is a zip
  }
}

/** A file name safe for a URL path segment / Content-Disposition, ending in the type's extension. */
export function safeMediaName(name: string, ext: string): string {
  const base = name.replace(/\.[^.]*$/, "").replace(/[^\w\- ]+/g, "_").replace(/\s+/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 60);
  return `${base || "file"}.${ext}`;
}
