// Connected mailboxes (mail_accounts table). Server-only. Every read/write is scoped to the owner.
// Passwords are AES-256-GCM encrypted at rest and only decrypted here, right before connecting.

import { getDb, dbConfigured } from "@/lib/db";
import { MASK, encryptSecret, decryptSecret, encryptionAvailable } from "@/lib/security/secretBox";
import { isSafePublicHost } from "@/lib/security/ssrfGuard";
import type { MailAccountInput, MailAccountView } from "./types";

export interface MailAccountSecret extends MailAccountView { password: string }

const COLS = "id,label,email,from_name,username,password_enc,imap_host,imap_port,imap_secure,smtp_host,smtp_port,smtp_secure,signature";
const MAX_ACCOUNTS_PER_USER = 10;

type Row = Record<string, unknown>;

function toView(r: Row): MailAccountView {
  const pw = decryptSecret(String(r.password_enc ?? ""));
  return {
    id: String(r.id), label: String(r.label ?? ""), email: String(r.email), fromName: String(r.from_name ?? ""),
    username: String(r.username), imapHost: String(r.imap_host), imapPort: Number(r.imap_port), imapSecure: Boolean(r.imap_secure),
    smtpHost: String(r.smtp_host), smtpPort: Number(r.smtp_port), smtpSecure: Boolean(r.smtp_secure),
    signature: String(r.signature ?? ""), passwordHint: pw ? `${MASK}${pw.slice(-2)}` : "",
  };
}

export async function listAccounts(ownerId: string): Promise<MailAccountView[]> {
  if (!dbConfigured()) return [];
  const { data, error } = await getDb().from("mail_accounts").select(COLS).eq("owner_id", ownerId).order("created_at", { ascending: true });
  if (error) { console.error("[mail] list accounts failed:", error.message); return []; }
  return (data ?? []).map((r) => toView(r as Row));
}

/** The account with its decrypted password — only if it belongs to `ownerId`. */
export async function getAccountSecret(ownerId: string, id: string): Promise<MailAccountSecret | null> {
  if (!dbConfigured() || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await getDb().from("mail_accounts").select(COLS).eq("id", id).eq("owner_id", ownerId).maybeSingle();
  if (!data) return null;
  const r = data as Row;
  return { ...toView(r), password: decryptSecret(String(r.password_enc ?? "")) };
}

const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const port = (v: unknown) => { const n = Math.round(Number(v)); return n >= 1 && n <= 65535 ? n : 0; };

/** Validates untrusted input. Returns normalized input (password may be empty = keep) or field errors. */
export async function validateAccountInput(
  raw: unknown,
): Promise<{ ok: true; value: MailAccountInput } | { ok: false; errors: Record<string, string> }> {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const v: MailAccountInput = {
    id: s(o.id, 36) || undefined,
    label: s(o.label, 60),
    email: s(o.email, 200).toLowerCase(),
    fromName: s(o.fromName, 100),
    username: s(o.username, 200),
    password: typeof o.password === "string" ? o.password.slice(0, 300) : "",
    imapHost: s(o.imapHost, 200).toLowerCase(),
    imapPort: port(o.imapPort),
    imapSecure: o.imapSecure !== false,
    smtpHost: s(o.smtpHost, 200).toLowerCase(),
    smtpPort: port(o.smtpPort),
    smtpSecure: o.smtpSecure !== false,
    signature: s(o.signature, 2000),
  };
  if (!v.username) v.username = v.email;
  const errors: Record<string, string> = {};
  if (!EMAIL_RE.test(v.email)) errors.email = "Enter a valid email address.";
  if (!HOST_RE.test(v.imapHost)) errors.imapHost = "Enter the IMAP server, e.g. imap.hostinger.com.";
  if (!HOST_RE.test(v.smtpHost)) errors.smtpHost = "Enter the SMTP server, e.g. smtp.hostinger.com.";
  if (!v.imapPort) errors.imapPort = "Port 1–65535.";
  if (!v.smtpPort) errors.smtpPort = "Port 1–65535.";
  if (!v.id && !v.password) errors.password = "Enter the mailbox password.";
  if (Object.keys(errors).length) return { ok: false, errors };
  // Only real, public mail servers — a user-entered host must never reach the server's own network.
  const [imapOk, smtpOk] = await Promise.all([isSafePublicHost(v.imapHost), isSafePublicHost(v.smtpHost)]);
  if (!imapOk) errors.imapHost = "This server can't be reached (check the name).";
  if (!smtpOk) errors.smtpHost = "This server can't be reached (check the name).";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: v };
}

/** Saves (insert or owner-scoped update). The caller must have tested the connection first. */
export async function saveAccount(ownerId: string, v: MailAccountInput, password: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!dbConfigured()) return { ok: false, error: "The database isn't configured." };
  if (!encryptionAvailable()) return { ok: false, error: "The server has no encryption key (AUTH_JWT_SECRET), so the password can't be stored safely." };
  const row = {
    label: v.label ?? "", email: v.email, from_name: v.fromName ?? "", username: v.username || v.email,
    password_enc: encryptSecret(password), imap_host: v.imapHost, imap_port: v.imapPort, imap_secure: v.imapSecure,
    smtp_host: v.smtpHost, smtp_port: v.smtpPort, smtp_secure: v.smtpSecure, signature: v.signature ?? "",
  };
  const db = getDb();
  if (v.id) {
    const { data, error } = await db.from("mail_accounts").update(row).eq("id", v.id).eq("owner_id", ownerId).select("id");
    if (error || !data?.length) return { ok: false, error: "Couldn't update this mailbox." };
    return { ok: true, id: v.id };
  }
  const { count } = await db.from("mail_accounts").select("id", { count: "exact", head: true }).eq("owner_id", ownerId);
  if ((count ?? 0) >= MAX_ACCOUNTS_PER_USER) return { ok: false, error: `You can connect up to ${MAX_ACCOUNTS_PER_USER} mailboxes.` };
  const { data, error } = await db.from("mail_accounts").insert({ ...row, owner_id: ownerId }).select("id").single();
  if (error) {
    return { ok: false, error: /unique|duplicate/i.test(error.message) ? "This mailbox is already connected." : "Couldn't save this mailbox." };
  }
  return { ok: true, id: String((data as Row).id) };
}

export async function deleteAccount(ownerId: string, id: string): Promise<boolean> {
  if (!dbConfigured() || !/^[0-9a-f-]{36}$/i.test(id)) return false;
  const { data, error } = await getDb().from("mail_accounts").delete().eq("id", id).eq("owner_id", ownerId).select("id");
  return !error && Boolean(data?.length);
}
