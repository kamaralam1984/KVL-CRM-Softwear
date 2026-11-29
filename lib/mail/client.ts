// Live IMAP/SMTP access for the Mail inbox. Server-only. Messages are read straight from the mail
// server on each request (nothing is copied into the CRM database). Every function connects with
// short timeouts and always logs out; errors come back as friendly strings, never stack traces.

import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailAccountSecret } from "./accounts";
import {
  MAIL_PAGE_SIZE, type FolderRole, type MailAddress, type MailFolder, type MailListItem,
  type MailListPage, type MailMessage,
} from "./types";

const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000 };
/** Inline (cid:) images up to this size are embedded as data URLs. */
const MAX_INLINE_IMAGE = 1_500_000;

function imap(a: MailAccountSecret): ImapFlow {
  return new ImapFlow({
    host: a.imapHost, port: a.imapPort, secure: a.imapSecure,
    auth: { user: a.username || a.email, pass: a.password },
    logger: false, disableAutoIdle: true, ...TIMEOUTS,
  });
}

/** Runs `fn` with a connected client and always closes the connection. */
async function withImap<T>(a: MailAccountSecret, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
  const c = imap(a);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.logout().catch(() => c.close());
  }
}

/** Turns provider/network errors into something a person can act on. */
export function friendlyMailError(err: unknown): string {
  const e = err as { authenticationFailed?: boolean; code?: string; responseText?: string; message?: string; responseCode?: number };
  const msg = `${e?.responseText ?? ""} ${e?.message ?? ""}`;
  if (e?.authenticationFailed || /auth|login|credentials|password|535|534/i.test(msg) || e?.responseCode === 535) {
    return "The mail server rejected the email or password. For Gmail/Zoho with 2-step verification, use an app password.";
  }
  if (e?.code === "ENOTFOUND" || e?.code === "EAI_AGAIN") return "Mail server not found — check the server name.";
  if (e?.code === "ECONNREFUSED" || e?.code === "ETIMEDOUT" || /timeout/i.test(msg)) return "Couldn't reach the mail server — check the server name, port and SSL setting.";
  if (/certificate|self.signed|SSL|TLS/i.test(msg)) return "Secure connection failed — check the port and SSL setting.";
  if (/Mailbox doesn't exist|NONEXISTENT|not found/i.test(msg)) return "That folder no longer exists on the mail server.";
  return "The mail server returned an error. Please try again.";
}

const ROLE_BY_SPECIAL: Record<string, FolderRole> = {
  "\\Inbox": "inbox", "\\Sent": "sent", "\\Drafts": "drafts", "\\Junk": "junk",
  "\\Trash": "trash", "\\Archive": "archive", "\\Flagged": "starred", "\\All": "other",
};
const ROLE_BY_NAME: [RegExp, FolderRole][] = [
  [/^inbox$/i, "inbox"], [/sent/i, "sent"], [/draft/i, "drafts"], [/junk|spam/i, "junk"],
  [/trash|deleted|bin/i, "trash"], [/archive/i, "archive"], [/starred|flagged/i, "starred"],
];
const ROLE_ORDER: FolderRole[] = ["inbox", "starred", "sent", "drafts", "archive", "junk", "trash", "other"];

export function folderRole(path: string, specialUse?: string): FolderRole {
  if (specialUse && ROLE_BY_SPECIAL[specialUse]) return ROLE_BY_SPECIAL[specialUse];
  const last = path.split(/[./]/).pop() ?? path;
  return ROLE_BY_NAME.find(([re]) => re.test(last))?.[1] ?? "other";
}

/** Connects to IMAP and SMTP once each — used before saving a mailbox. */
export async function testConnection(a: MailAccountSecret): Promise<{ ok: true } | { ok: false; error: string; where: "imap" | "smtp" }> {
  try {
    await withImap(a, async (c) => { await c.mailboxOpen("INBOX", { readOnly: true }); });
  } catch (err) {
    return { ok: false, error: friendlyMailError(err), where: "imap" };
  }
  try {
    await smtp(a).verify();
  } catch (err) {
    return { ok: false, error: friendlyMailError(err), where: "smtp" };
  }
  return { ok: true };
}

export async function listFolders(a: MailAccountSecret): Promise<MailFolder[]> {
  return withImap(a, async (c) => {
    const list = await c.list({ statusQuery: { messages: true, unseen: true } });
    const folders = list
      .filter((f) => !f.flags?.has("\\Noselect") && !f.flags?.has("\\NonExistent"))
      .map((f) => ({
        path: f.path,
        name: f.path.toUpperCase() === "INBOX" ? "Inbox" : f.name,
        role: folderRole(f.path, f.specialUse),
        unseen: f.status?.unseen ?? 0,
        total: f.status?.messages ?? 0,
      }));
    return folders.sort((x, y) => ROLE_ORDER.indexOf(x.role) - ROLE_ORDER.indexOf(y.role) || x.name.localeCompare(y.name));
  });
}

function addr(a?: { name?: string; address?: string }): MailAddress {
  return { name: a?.name ?? "", address: a?.address ?? "" };
}

function hasAttachment(node?: MessageStructureObject): boolean {
  if (!node) return false;
  if (node.disposition === "attachment") return true;
  return (node.childNodes ?? []).some(hasAttachment);
}

function isoDate(d: unknown): string | null {
  if (!d) return null;
  const t = new Date(d as string | Date);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

function toListItem(m: FetchMessageObject): MailListItem {
  const flags = m.flags ?? new Set<string>();
  return {
    uid: m.uid,
    subject: m.envelope?.subject || "(no subject)",
    from: addr(m.envelope?.from?.[0]),
    to: (m.envelope?.to ?? []).map(addr),
    date: isoDate(m.envelope?.date ?? m.internalDate),
    seen: flags.has("\\Seen"),
    flagged: flags.has("\\Flagged"),
    answered: flags.has("\\Answered"),
    hasAttachments: hasAttachment(m.bodyStructure),
    size: m.size ?? 0,
  };
}

/** One page of a folder, newest first. With `search`, matches subject, sender, recipient or body. */
export async function listMessages(a: MailAccountSecret, folder: string, page: number, search?: string): Promise<MailListPage> {
  const pageSize = MAIL_PAGE_SIZE;
  return withImap(a, async (c) => {
    const lock = await c.getMailboxLock(folder, { readOnly: true });
    try {
      const q = search?.trim();
      let uids: number[];
      if (q) {
        const found = await c.search({ or: [{ subject: q }, { from: q }, { to: q }, { body: q }] }, { uid: true });
        uids = (found || []).sort((x, y) => y - x);
      } else {
        const all = await c.search({ all: true }, { uid: true });
        uids = (all || []).sort((x, y) => y - x);
      }
      const total = uids.length;
      const slice = uids.slice(page * pageSize, page * pageSize + pageSize);
      const items: MailListItem[] = [];
      if (slice.length) {
        for await (const m of c.fetch(slice, { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true, size: true }, { uid: true })) {
          items.push(toListItem(m));
        }
      }
      items.sort((x, y) => y.uid - x.uid);
      return { items, total, page, pageSize };
    } finally {
      lock.release();
    }
  });
}

function addrList(v?: AddressObject | AddressObject[]): MailAddress[] {
  const groups = Array.isArray(v) ? v : v ? [v] : [];
  return groups.flatMap((g) => g.value.map((x) => ({ name: x.name ?? "", address: x.address ?? "" })));
}

/** Replaces cid: references with data URLs for small inline images. */
function inlineImages(html: string, parsed: ParsedMail): string {
  let out = html;
  for (const att of parsed.attachments) {
    if (!att.cid || !att.contentType.startsWith("image/") || att.size > MAX_INLINE_IMAGE) continue;
    const url = `data:${att.contentType};base64,${att.content.toString("base64")}`;
    out = out.split(`cid:${att.cid}`).join(url);
  }
  return out;
}

/** Full message; marks it read. */
export async function getMessage(a: MailAccountSecret, folder: string, uid: number): Promise<MailMessage | null> {
  return withImap(a, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const meta = await c.fetchOne(String(uid), { uid: true, flags: true }, { uid: true });
      if (!meta) return null;
      const dl = await c.download(String(uid), undefined, { uid: true });
      if (!dl?.content) return null;
      const parsed = await simpleParser(dl.content);
      await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }).catch(() => {});
      const refs = parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [];
      return {
        uid,
        folder,
        subject: parsed.subject || "(no subject)",
        from: addrList(parsed.from)[0] ?? { name: "", address: "" },
        to: addrList(parsed.to),
        cc: addrList(parsed.cc),
        replyTo: addrList(parsed.replyTo),
        date: parsed.date ? parsed.date.toISOString() : null,
        messageId: parsed.messageId ?? "",
        references: refs,
        flagged: meta.flags?.has("\\Flagged") ?? false,
        html: typeof parsed.html === "string" ? inlineImages(parsed.html, parsed) : "",
        text: parsed.text ?? "",
        attachments: parsed.attachments
          .map((att, index) => ({ index, filename: att.filename || `attachment-${index + 1}`, contentType: att.contentType, size: att.size, inline: Boolean(att.cid && att.contentDisposition === "inline") }))
          .filter((x) => !x.inline)
          .map(({ inline: _i, ...rest }) => { void _i; return rest; }),
      };
    } finally {
      lock.release();
    }
  });
}

/** One attachment's bytes, by its index in the parsed message. */
export async function getAttachment(a: MailAccountSecret, folder: string, uid: number, index: number): Promise<{ filename: string; contentType: string; content: Buffer } | null> {
  return withImap(a, async (c) => {
    const lock = await c.getMailboxLock(folder, { readOnly: true });
    try {
      const dl = await c.download(String(uid), undefined, { uid: true });
      if (!dl?.content) return null;
      const parsed = await simpleParser(dl.content);
      const att = parsed.attachments[index];
      return att ? { filename: att.filename || `attachment-${index + 1}`, contentType: att.contentType || "application/octet-stream", content: att.content } : null;
    } finally {
      lock.release();
    }
  });
}

export async function setFlag(a: MailAccountSecret, folder: string, uids: number[], flag: "seen" | "flagged", on: boolean): Promise<void> {
  const name = flag === "seen" ? "\\Seen" : "\\Flagged";
  await withImap(a, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uids.join(",");
      if (on) await c.messageFlagsAdd(set, [name], { uid: true });
      else await c.messageFlagsRemove(set, [name], { uid: true });
    } finally {
      lock.release();
    }
  });
}

/** Finds the folder for a role (special-use first, then by name). */
async function folderFor(c: ImapFlow, role: FolderRole): Promise<string | null> {
  const list = await c.list();
  return list.find((f) => folderRole(f.path, f.specialUse) === role && !f.flags?.has("\\Noselect"))?.path ?? null;
}

/**
 * Moves messages to another folder, or to Trash/Archive by role (created if missing).
 * Deleting from Trash removes them permanently.
 */
export async function moveMessages(
  a: MailAccountSecret, folder: string, uids: number[], target: { role: "trash" | "archive" | "inbox" } | { path: string },
): Promise<"moved" | "deleted"> {
  return withImap(a, async (c) => {
    let dest = "path" in target ? target.path : await folderFor(c, target.role);
    if (!dest && "role" in target) {
      dest = target.role === "inbox" ? "INBOX" : target.role === "trash" ? "Trash" : "Archive";
      if (dest !== "INBOX") await c.mailboxCreate(dest).catch(() => {});
    }
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uids.join(",");
      if (dest === folder && "role" in target && target.role === "trash") {
        await c.messageDelete(set, { uid: true });
        return "deleted";
      }
      await c.messageMove(set, dest!, { uid: true });
      return "moved";
    } finally {
      lock.release();
    }
  });
}

function smtp(a: MailAccountSecret) {
  return nodemailer.createTransport({
    host: a.smtpHost, port: a.smtpPort, secure: a.smtpSecure,
    auth: { user: a.username || a.email, pass: a.password },
    connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000,
    requireTLS: !a.smtpSecure,
  });
}

export interface OutgoingMail {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  attachments: { filename: string; contentType: string; content: Buffer }[];
}

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Sends through SMTP and files a copy in Sent (Gmail does that itself). */
export async function sendMail(a: MailAccountSecret, m: OutgoingMail): Promise<{ messageId: string; savedToSent: boolean }> {
  const body = a.signature ? `${m.text}\n\n-- \n${a.signature}` : m.text;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${escapeHtml(body).replace(/\n/g, "<br>")}</div>`;
  const mail = {
    from: a.fromName ? { name: a.fromName, address: a.email } : a.email,
    to: m.to, cc: m.cc.length ? m.cc : undefined, bcc: m.bcc.length ? m.bcc : undefined,
    subject: m.subject, text: body, html,
    inReplyTo: m.inReplyTo || undefined,
    references: m.references?.length ? m.references : undefined,
    attachments: m.attachments.map((x) => ({ filename: x.filename, contentType: x.contentType, content: x.content })),
  };
  const info = await smtp(a).sendMail(mail);
  let savedToSent = false;
  if (!/(^|\.)gmail\.com$|googlemail\.com$/i.test(a.imapHost)) {
    try {
      // Bcc is kept in the Sent copy so the sender can see who was included.
      const raw = await new MailComposer({ ...mail, messageId: info.messageId }).compile().build();
      await withImap(a, async (c) => {
        const sent = (await folderFor(c, "sent")) ?? "Sent";
        await c.append(sent, raw, ["\\Seen"]);
      });
      savedToSent = true;
    } catch (err) {
      console.error("[mail] saving to Sent failed:", err instanceof Error ? err.message : err);
    }
  } else {
    savedToSent = true;
  }
  return { messageId: info.messageId, savedToSent };
}

/** Marks the original as answered after a reply. Best effort. */
export async function markAnswered(a: MailAccountSecret, folder: string, uid: number): Promise<void> {
  await withImap(a, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try { await c.messageFlagsAdd(String(uid), ["\\Answered"], { uid: true }); } finally { lock.release(); }
  }).catch(() => {});
}
