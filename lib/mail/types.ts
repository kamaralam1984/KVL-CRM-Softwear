// Mail inbox — shared types and provider presets. Pure: safe to import from client components.

export interface MailAccountView {
  id: string;
  label: string;
  email: string;
  fromName: string;
  username: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  signature: string;
  /** "••••" + last 2 characters; the password itself never leaves the server. */
  passwordHint: string;
}

export interface MailAccountInput {
  id?: string;
  label?: string;
  email: string;
  fromName?: string;
  username?: string;
  /** Empty or masked when editing = keep the stored password. */
  password?: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  signature?: string;
}

export type FolderRole = "inbox" | "sent" | "drafts" | "junk" | "trash" | "archive" | "starred" | "other";

export interface MailFolder {
  path: string;
  name: string;
  role: FolderRole;
  unseen: number;
  total: number;
}

export interface MailAddress { name: string; address: string }

export interface MailListItem {
  uid: number;
  subject: string;
  from: MailAddress;
  to: MailAddress[];
  date: string | null;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  size: number;
}

export interface MailListPage {
  items: MailListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MailAttachmentMeta {
  index: number;
  filename: string;
  contentType: string;
  size: number;
}

export interface MailMessage {
  uid: number;
  folder: string;
  subject: string;
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: MailAddress[];
  date: string | null;
  messageId: string;
  references: string[];
  flagged: boolean;
  /** HTML body with inline (cid:) images resolved; rendered in a sandboxed iframe. Empty if text-only. */
  html: string;
  text: string;
  attachments: MailAttachmentMeta[];
}

export type MailResult<T> = { ok: true; data: T } | { ok: false; error: string };

export const MAIL_PAGE_SIZE = 50;
/** Total attachment size per outgoing email. */
export const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;

export interface MailPreset {
  key: string;
  label: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  help: string;
}

export const MAIL_PRESETS: MailPreset[] = [
  {
    key: "hostinger", label: "Hostinger Email", imapHost: "imap.hostinger.com", imapPort: 993, imapSecure: true,
    smtpHost: "smtp.hostinger.com", smtpPort: 465, smtpSecure: true,
    help: "Use the full email address and the mailbox password set in Hostinger hPanel ▸ Emails.",
  },
  {
    key: "zoho", label: "Zoho Mail (India)", imapHost: "imap.zoho.in", imapPort: 993, imapSecure: true,
    smtpHost: "smtp.zoho.in", smtpPort: 465, smtpSecure: true,
    help: "Enable IMAP in Zoho Mail settings. With 2FA on, use an app-specific password.",
  },
  {
    key: "gmail", label: "Gmail / Google Workspace", imapHost: "imap.gmail.com", imapPort: 993, imapSecure: true,
    smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecure: true,
    help: "Turn on 2-Step Verification, then create an App Password (myaccount.google.com ▸ Security ▸ App passwords) and use it here.",
  },
  {
    key: "outlook", label: "Outlook / Microsoft 365", imapHost: "outlook.office365.com", imapPort: 993, imapSecure: true,
    smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecure: false,
    help: "Your admin must allow IMAP and authenticated SMTP for the mailbox.",
  },
  {
    key: "custom", label: "Other (custom)", imapHost: "", imapPort: 993, imapSecure: true,
    smtpHost: "", smtpPort: 465, smtpSecure: true,
    help: "Ask your email provider for the IMAP and SMTP server names and ports.",
  },
];

/** Display "Name <addr>" or just the address. */
export function formatAddress(a: MailAddress): string {
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

/** Splits "a@b.com, Name <c@d.com>; e@f.com" into addresses. Returns null if any entry is invalid. */
export function parseAddressList(input: string): string[] | null {
  const parts = input.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const addr = p.match(/<([^>]+)>\s*$/)?.[1]?.trim() ?? p;
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(addr)) return null;
    out.push(p);
  }
  return out;
}

/** "Re: Re: Hello" → "Re: Hello"; adds the prefix once. */
export function prefixSubject(prefix: "Re" | "Fwd", subject: string): string {
  const base = subject.replace(/^\s*((re|fwd?|aw|wg)\s*:\s*)+/i, "").trim();
  return `${prefix}: ${base || "(no subject)"}`;
}
