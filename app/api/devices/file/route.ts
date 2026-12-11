// GET /api/devices/file?id=<uuid> — serves one stored device file (call recording or screen frame) to an admin.
// Access is the admin session only (cookie or Bearer), checked via settings:admin — there is no public signature,
// so these private recordings never leak by URL. Content is sandboxed + nosniff like the WhatsApp media route.
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { assertCan } from "@/lib/security/requireAction";
import { parseRange } from "@/lib/http/range";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: NextRequest) {
  if (!(await assertCan(undefined, "settings", "admin"))) return new NextResponse("Unauthorized", { status: 401 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const { rows } = await getDb().sql<{ mime: string; filename: string; data: Buffer; size: number }>(
    "select mime, filename, data, size from device_files where id = $1", [id]);
  const row = rows[0];
  if (!row) return new NextResponse("Not found", { status: 404 });
  const buf: Buffer = Buffer.isBuffer(row.data) ? Buffer.from(row.data) : Buffer.from(row.data as unknown as ArrayBuffer);
  const name = String(row.filename || "recording").replace(/[^\w.\- ]/g, "_");
  const download = req.nextUrl.searchParams.get("dl") === "1";
  const headers: Record<string, string> = {
    "Content-Type": row.mime || "application/octet-stream",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; media-src 'self'; img-src 'self'",
    "Cache-Control": "private, no-store",
    "Accept-Ranges": "bytes",
  };
  const range = parseRange(req.headers.get("range"), buf.length);
  if (range === "invalid") return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${buf.length}` } });
  if (range) {
    const [start, end] = range;
    return new NextResponse(new Uint8Array(buf.subarray(start, end + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${buf.length}`, "Content-Length": String(end - start + 1) } });
  }
  return new NextResponse(new Uint8Array(buf), { status: 200, headers: { ...headers, "Content-Length": String(buf.length) } });
}
