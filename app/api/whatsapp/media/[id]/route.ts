// Serves a stored inbound WhatsApp attachment. Access needs the HMAC `sig` issued when it was saved
// (lib/whatsapp/media.ts) — the URL alone is not enough. Content is user-supplied, so it is served with
// nosniff + a sandboxing CSP, and only known-safe types render inline. `?dl=1` forces a download
// (the chat's "Download" button — mobile browsers ignore <a download> on some types).
// PDFs skip the `sandbox` directive: Chrome's PDF viewer refuses to render in a sandboxed document
// ("This page has been blocked"), and the viewer runs no page script anyway.

import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { verifyMediaSig } from "@/lib/whatsapp/media";
import { parseRange } from "@/lib/http/range";

export const dynamic = "force-dynamic";

const INLINE = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|3gpp|webm|quicktime)|application\/pdf)(;|$)/i;
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID.test(id) || !verifyMediaSig(id, req.nextUrl.searchParams.get("sig"))) return new NextResponse("Not found", { status: 404 });
  const { data } = await getDb().from("wa_media").select("mime,filename,data_b64").eq("id", id).maybeSingle();
  if (!data) return new NextResponse("Not found", { status: 404 });
  const mime = String(data.mime || "application/octet-stream");
  const safe = INLINE.test(mime);
  const download = req.nextUrl.searchParams.get("dl") === "1";
  const pdf = /^application\/pdf(;|$)/i.test(mime);
  const name = String(data.filename || "attachment").replace(/[^\w.\- ]/g, "_");
  const buf = Buffer.from(String(data.data_b64), "base64");
  const headers: Record<string, string> = {
    "Content-Type": safe ? mime : "application/octet-stream",
    "Content-Disposition": `${safe && !download ? "inline" : "attachment"}; filename="${name}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": pdf ? "default-src 'none'; object-src 'self'; frame-ancestors 'self'" : "sandbox; default-src 'none'",
    "Cache-Control": "private, max-age=86400",
    "Accept-Ranges": "bytes",
  };
  // Byte ranges: Safari / iOS only play <video>/<audio> when the server answers Range requests with 206.
  const range = parseRange(req.headers.get("range"), buf.length);
  if (range === "invalid") return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${buf.length}` } });
  if (range) {
    const [start, end] = range;
    return new NextResponse(buf.subarray(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${buf.length}`, "Content-Length": String(end - start + 1) } });
  }
  return new NextResponse(buf, { headers: { ...headers, "Content-Length": String(buf.length) } });
}

