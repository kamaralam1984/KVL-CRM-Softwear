"use server";
// Mail inbox — server actions for components/crm/sections/KVlMail.tsx.
// A mailbox is personal: every call resolves the signed-in user and only touches mailboxes
// that user connected. Demo sessions get nothing. Errors are friendly strings, never stack traces.

import { currentSession } from "@/lib/security/requireAction";
import { rateLimit } from "@/lib/security/rateLimit";
import {
  listAccounts, getAccountSecret, validateAccountInput, saveAccount, deleteAccount,
  type MailAccountSecret,
} from "@/lib/mail/accounts";
import {
  testConnection, listFolders, listMessages, getMessage, setFlag, moveMessages, friendlyMailError,
} from "@/lib/mail/client";
import type {
  MailAccountView, MailFolder, MailListPage, MailMessage, MailResult,
} from "@/lib/mail/types";

const NOT_SIGNED_IN = { ok: false as const, error: "Please sign in again." };

async function owner(token?: string): Promise<string | null> {
  const s = await currentSession(token);
  return s && !s.demo ? s.userId : null;
}

async function account(token: string | undefined, accountId: string): Promise<{ userId: string; acc: MailAccountSecret } | null> {
  const userId = await owner(token);
  if (!userId) return null;
  const acc = await getAccountSecret(userId, accountId);
  return acc ? { userId, acc } : null;
}

const folderOk = (f: unknown): f is string => typeof f === "string" && f.length > 0 && f.length <= 300 && !/[\r\n\0]/.test(f);
const uidsOk = (u: unknown): u is number[] => Array.isArray(u) && u.length > 0 && u.length <= 200 && u.every((x) => Number.isInteger(x) && x > 0);

export async function getMailAccounts(token?: string): Promise<MailResult<MailAccountView[]>> {
  const userId = await owner(token);
  if (!userId) return NOT_SIGNED_IN;
  return { ok: true, data: await listAccounts(userId) };
}

/** Validates, tests IMAP + SMTP with the given credentials, then saves. */
export async function saveMailAccount(
  input: unknown, token?: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string; errors?: Record<string, string> }> {
  const userId = await owner(token);
  if (!userId) return NOT_SIGNED_IN;
  if (!rateLimit(`mail:save:${userId}`, 10, 10 * 60_000).allowed) return { ok: false, error: "Too many attempts — wait a few minutes and try again." };
  const v = await validateAccountInput(input);
  if (!v.ok) return { ok: false, error: "Please fix the highlighted fields.", errors: v.errors };
  let password = v.value.password ?? "";
  if (v.value.id && (!password || password.startsWith("••••"))) {
    const existing = await getAccountSecret(userId, v.value.id);
    if (!existing) return { ok: false, error: "Mailbox not found." };
    password = existing.password;
  }
  const candidate: MailAccountSecret = {
    id: v.value.id ?? "", label: v.value.label ?? "", email: v.value.email, fromName: v.value.fromName ?? "",
    username: v.value.username || v.value.email, imapHost: v.value.imapHost, imapPort: v.value.imapPort, imapSecure: v.value.imapSecure,
    smtpHost: v.value.smtpHost, smtpPort: v.value.smtpPort, smtpSecure: v.value.smtpSecure, signature: v.value.signature ?? "",
    passwordHint: "", password,
  };
  const test = await testConnection(candidate);
  if (!test.ok) {
    return { ok: false, error: `${test.where === "imap" ? "Receiving (IMAP)" : "Sending (SMTP)"}: ${test.error}`, errors: { [test.where === "imap" ? "imapHost" : "smtpHost"]: test.error } };
  }
  return saveAccount(userId, v.value, password);
}

export async function removeMailAccount(accountId: string, token?: string): Promise<MailResult<true>> {
  const userId = await owner(token);
  if (!userId) return NOT_SIGNED_IN;
  return (await deleteAccount(userId, accountId)) ? { ok: true, data: true } : { ok: false, error: "Couldn't remove this mailbox." };
}

export async function getMailFolders(accountId: string, token?: string): Promise<MailResult<MailFolder[]>> {
  const ctx = await account(token, accountId);
  if (!ctx) return { ok: false, error: "Mailbox not found." };
  try { return { ok: true, data: await listFolders(ctx.acc) }; } catch (err) {
    console.error("[mail] folders:", err instanceof Error ? err.message : err);
    return { ok: false, error: friendlyMailError(err) };
  }
}

export async function getMailList(accountId: string, folder: string, page: number, search?: string, token?: string): Promise<MailResult<MailListPage>> {
  const ctx = await account(token, accountId);
  if (!ctx) return { ok: false, error: "Mailbox not found." };
  if (!folderOk(folder)) return { ok: false, error: "Unknown folder." };
  const p = Number.isInteger(page) && page >= 0 && page < 10_000 ? page : 0;
  const q = typeof search === "string" ? search.trim().slice(0, 200) : undefined;
  try { return { ok: true, data: await listMessages(ctx.acc, folder, p, q) }; } catch (err) {
    console.error("[mail] list:", err instanceof Error ? err.message : err);
    return { ok: false, error: friendlyMailError(err) };
  }
}

export async function getMail(accountId: string, folder: string, uid: number, token?: string): Promise<MailResult<MailMessage>> {
  const ctx = await account(token, accountId);
  if (!ctx) return { ok: false, error: "Mailbox not found." };
  if (!folderOk(folder) || !Number.isInteger(uid) || uid <= 0) return { ok: false, error: "Unknown message." };
  try {
    const m = await getMessage(ctx.acc, folder, uid);
    return m ? { ok: true, data: m } : { ok: false, error: "This email no longer exists (moved or deleted)." };
  } catch (err) {
    console.error("[mail] get:", err instanceof Error ? err.message : err);
    return { ok: false, error: friendlyMailError(err) };
  }
}

export async function flagMail(accountId: string, folder: string, uids: number[], flag: "seen" | "flagged", on: boolean, token?: string): Promise<MailResult<true>> {
  const ctx = await account(token, accountId);
  if (!ctx) return { ok: false, error: "Mailbox not found." };
  if (!folderOk(folder) || !uidsOk(uids) || (flag !== "seen" && flag !== "flagged")) return { ok: false, error: "Invalid request." };
  try { await setFlag(ctx.acc, folder, uids, flag, Boolean(on)); return { ok: true, data: true }; } catch (err) {
    return { ok: false, error: friendlyMailError(err) };
  }
}

export async function moveMail(
  accountId: string, folder: string, uids: number[], target: { role: "trash" | "archive" | "inbox" } | { path: string }, token?: string,
): Promise<MailResult<"moved" | "deleted">> {
  const ctx = await account(token, accountId);
  if (!ctx) return { ok: false, error: "Mailbox not found." };
  const validTarget = target && (("role" in target && ["trash", "archive", "inbox"].includes(target.role)) || ("path" in target && folderOk(target.path)));
  if (!folderOk(folder) || !uidsOk(uids) || !validTarget) return { ok: false, error: "Invalid request." };
  try { return { ok: true, data: await moveMessages(ctx.acc, folder, uids, target) }; } catch (err) {
    return { ok: false, error: friendlyMailError(err) };
  }
}
