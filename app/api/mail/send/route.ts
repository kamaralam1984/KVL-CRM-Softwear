// POST /api/mail/send — send an email from one of the caller's connected mailboxes.
// multipart/form-data: accountId, to, cc, bcc, subject, text, inReplyTo?, references? (JSON array),
// replyFolder?, replyUid? (marks the original as answered), files[] (≤ 15 MB in total).
// Auth: session (Authorization: Bearer <token> or the session cookie); owner-scoped.

import { NextRequest, NextResponse } from "next/server";
import { currentSession } from "@/lib/security/requireAction";
import { rateLimit } from "@/lib/security/rateLimit";
import { getAccountSecret } from "@/lib/mail/accounts";
import { sendMail, markAnswered, friendlyMailError } from "@/lib/mail/client";
import { MAX_ATTACHMENTS_BYTES, parseAddressList } from "@/lib/mail/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });
const str = (v: FormDataEntryValue | null, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const session = await currentSession(auth.startsWith("Bearer ") ? auth.slice(7) : undefined);
  if (!session || session.demo) return fail("Please sign in again.", 401);
  if (!rateLimit(`mail:send:${session.userId}`, 60, 60 * 60_000).allowed) return fail("Sending limit reached (60 per hour). Try again later.", 429);

  let form: FormData;
  try { form = await req.formData(); } catch { return fail("Invalid request."); }

  const acc = await getAccountSecret(session.userId, str(form.get("accountId"), 36));
  if (!acc) return fail("Mailbox not found.", 404);

  const to = parseAddressList(str(form.get("to"), 5000));
  const cc = parseAddressList(str(form.get("cc"), 5000));
  const bcc = parseAddressList(str(form.get("bcc"), 5000));
  if (!to || !cc || !bcc) return fail("One of the email addresses isn't valid.");
  if (to.length + cc.length + bcc.length === 0) return fail("Add at least one recipient.");
  if (to.length + cc.length + bcc.length > 50) return fail("Up to 50 recipients per email.");

  const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (files.length > 20 || total > MAX_ATTACHMENTS_BYTES) return fail("Attachments can be up to 15 MB in total.");
  const attachments = await Promise.all(files.map(async (f) => ({
    filename: f.name.replace(/[\r\n\\/]/g, "_").slice(0, 200) || "attachment",
    contentType: f.type || "application/octet-stream",
    content: Buffer.from(await f.arrayBuffer()),
  })));

  let references: string[] = [];
  try {
    const r: unknown = JSON.parse(str(form.get("references"), 20_000) || "[]");
    if (Array.isArray(r)) references = r.filter((x): x is string => typeof x === "string").slice(-30).map((x) => x.slice(0, 300));
  } catch { /* ignore */ }
  const inReplyTo = str(form.get("inReplyTo"), 300).replace(/[\r\n]/g, "");

  try {
    const result = await sendMail(acc, {
      to, cc, bcc,
      subject: str(form.get("subject"), 500).replace(/[\r\n]/g, " ") || "(no subject)",
      text: str(form.get("text"), 200_000),
      inReplyTo, references: references.map((x) => x.replace(/[\r\n]/g, "")), attachments,
    });
    const replyUid = Number(form.get("replyUid"));
    const replyFolder = str(form.get("replyFolder"), 300);
    if (replyFolder && Number.isInteger(replyUid) && replyUid > 0) await markAnswered(acc, replyFolder, replyUid);
    return NextResponse.json({ ok: true, savedToSent: result.savedToSent });
  } catch (err) {
    console.error("[mail] send failed:", err instanceof Error ? err.message : err);
    return fail(friendlyMailError(err), 502);
  }
}
