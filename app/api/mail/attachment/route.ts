// GET /api/mail/attachment?account=<id>&folder=<path>&uid=<n>&i=<index> — download one attachment
// of an email in the caller's own mailbox. Auth: session cookie (links are opened by the browser).
// Always served as a download (never rendered inline) so a crafted file can't run in our origin.

import { NextRequest, NextResponse } from "next/server";
import { currentSession } from "@/lib/security/requireAction";
import { getAccountSecret } from "@/lib/mail/accounts";
import { getAttachment, friendlyMailError } from "@/lib/mail/client";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await currentSession();
  if (!session || session.demo) return NextResponse.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const acc = await getAccountSecret(session.userId, q.get("account") ?? "");
  const folder = q.get("folder") ?? "";
  const uid = Number(q.get("uid"));
  const index = Number(q.get("i"));
  if (!acc) return NextResponse.json({ ok: false, error: "Mailbox not found." }, { status: 404 });
  if (!folder || folder.length > 300 || !Number.isInteger(uid) || uid <= 0 || !Number.isInteger(index) || index < 0 || index > 500) {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }
  try {
    const att = await getAttachment(acc, folder, uid, index);
    if (!att) return NextResponse.json({ ok: false, error: "Attachment not found." }, { status: 404 });
    const name = att.filename.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 150) || "attachment";
    return new NextResponse(new Uint8Array(att.content), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(att.filename)}`,
        "Content-Length": String(att.content.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: friendlyMailError(err) }, { status: 502 });
  }
}
