// POST /api/whatsapp/upload — a team member attaches a photo / video / document to a WhatsApp reply.
//
// Body: multipart/form-data with one `file`. Auth: the dashboard session bearer token (RBAC whatsapp:create).
// The file is checked by size, declared type (allow-list) and its first bytes, stored in wa_media and
// returned as a signed URL whose last path segment is the file name — WhatsApp providers fetch it from
// there and read the media type from its extension.
// Returns: { ok: true, url, path, name, mime, size } — `url` is absolute (for the provider), `path` is
// same-origin (what the chat stores and shows).

import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/security/apiGuard";
import { rateLimit } from "@/lib/security/rateLimit";
import { clientIp } from "../../analytics/shared";
import { origin } from "@/lib/auth/http";
import { looksLike, safeMediaName, saveInboundMedia } from "@/lib/whatsapp/media";
import { UPLOAD_MAX_BYTES as MAX_MEDIA_BYTES, UPLOAD_TYPES } from "@/lib/whatsapp/uploadTypes";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const g = await guardApiRequest(req, { secrets: [], resource: "whatsapp", action: "create" });
  if (!g.ok) return g.response;
  if (!rateLimit(`whatsapp:upload:${clientIp(req)}`, 30, 60_000).allowed) return fail(429, "Too many uploads — wait a minute and try again.");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES + 64 * 1024) return fail(413, "File is larger than 16 MB.");

  let file: FormDataEntryValue | null;
  try { file = (await req.formData()).get("file"); } catch { return fail(400, "No file received."); }
  if (!(file instanceof File) || file.size === 0) return fail(400, "No file received.");
  if (file.size > MAX_MEDIA_BYTES) return fail(413, "File is larger than 16 MB.");
  const mime = file.type.toLowerCase().split(";")[0];
  const ext = UPLOAD_TYPES[mime];
  if (!ext) return fail(415, "This file type can't be sent on WhatsApp. Use a JPG/PNG/WebP photo, an MP4 video, or a PDF / Word / Excel / PowerPoint / text file.");

  const data = Buffer.from(await file.arrayBuffer());
  if (!looksLike(mime, data.subarray(0, 16))) return fail(415, "The file's content doesn't match its type.");

  const name = safeMediaName(file.name, ext);
  const stored = await saveInboundMedia({ data, mime, filename: name });
  if (!stored) return fail(500, "Couldn't store the file — try again.");
  // "/api/whatsapp/media/<id>?sig=…" → "/api/whatsapp/media/<id>/<name>?sig=…"
  const path = stored.replace(/(\/api\/whatsapp\/media\/[0-9a-f-]{36})/i, `$1/${encodeURIComponent(name)}`);
  return NextResponse.json({ ok: true, url: `${origin(req)}${path}`, path, name, mime, size: data.length }, { headers: { "Cache-Control": "no-store" } });
}
