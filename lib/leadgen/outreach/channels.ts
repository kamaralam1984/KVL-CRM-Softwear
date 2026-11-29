// Channel senders. Each uses a real provider when its keys are set. Without one,
// nothing is sent and the result says so ("skipped") — a message is never recorded
// as sent unless a provider accepted it. Opted-out (DNC) contacts are always skipped,
// and every email carries an unsubscribe link.

import { getDb } from "@/lib/db";
import { isSuppressed } from "@/lib/compliance/dnc";
import { unsubscribeUrl } from "@/lib/compliance/token";
import type { ScoredLead } from "../types";
import type { OutreachMessage, OutreachResult, SenderProfile } from "./types";
import { emailCredentials } from "../clientFinder";

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

/** wa.me click-to-chat link (free): opens WhatsApp with the message ready, a human presses send. */
export function waLink(phone: string, text: string): string | null {
  let d = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10) d = `91${d}`; // Indian local number → international
  // Indian numbers: mobiles start 6–9. Clear landlines (011…, 022…) get no link; ambiguous
  // ones (Patna 0612… looks like a 6-series mobile) are allowed — WhatsApp reports if unregistered.
  const ok = d.startsWith("91") ? d.length === 12 && /^91[6-9]/.test(d) : d.length >= 11 && d.length <= 15;
  return ok ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null;
}

// --- EMAIL (Resend) -------------------------------------------------------
export async function sendEmail(
  lead: ScoredLead,
  msg: OutreachMessage,
  sender: SenderProfile,
): Promise<OutreachResult> {
  const base = { lead: lead.company, channel: "email" as const };
  if (!lead.email || !msg.email) return { ...base, status: "skipped", detail: "no email/copy", usedMockProvider: false };
  if (await isSuppressed({ email: lead.email }, "email")) return { ...base, status: "skipped", detail: "opted out (DNC)", usedMockProvider: false };

  // Saved in Automation ▸ Client Finder, else RESEND_API_KEY / OUTREACH_FROM_EMAIL / OUTREACH_REPLY_TO.
  const { key, from, replyTo } = await emailCredentials();
  if (!key || !from) {
    return { ...base, status: "skipped", detail: "not sent — email provider not set up (Automation ▸ Client Finder ▸ Email sending)", usedMockProvider: false };
  }
  const unsub = unsubscribeUrl(lead.email);
  const text = `${msg.email.body}\n\n—\nNot interested? ${unsub ? `Unsubscribe: ${unsub}` : "Reply \"unsubscribe\" and we won't email again."}`;
  let detail = "sent";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: lead.email,
        subject: msg.email.subject,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(unsub ? { headers: { "List-Unsubscribe": `<${unsub}>` } } : {}),
      }),
    });
    if (!res.ok) return { ...base, status: "failed", detail: `resend ${res.status}`, usedMockProvider: false };
    detail = ((await res.json()) as { id?: string }).id ?? "sent";
  } catch (e) {
    return { ...base, status: "failed", detail: String(e), usedMockProvider: false };
  }

  await record("email_campaigns", {
    name: `Auto: ${lead.company}`,
    status: "Sent",
    recipients: 1,
    openRate: 0,
    clickRate: 0,
  });
  return { ...base, status: "sent", detail, usedMockProvider: false };
}

// --- WHATSAPP (Twilio / MSG91) -------------------------------------------
export async function sendWhatsapp(lead: ScoredLead, msg: OutreachMessage): Promise<OutreachResult> {
  const base = { lead: lead.company, channel: "whatsapp" as const };
  if (!lead.phone || !msg.whatsapp) return { ...base, status: "skipped", detail: "no phone/copy", usedMockProvider: false };
  if (await isSuppressed({ phone: lead.phone }, "whatsapp")) return { ...base, status: "skipped", detail: "opted out (DNC)", usedMockProvider: false };

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const fromWa = process.env.TWILIO_WHATSAPP_FROM; // e.g. "whatsapp:+14155238886"
  let detail = "sent";

  if (!sid || !token || !fromWa) {
    // Free path: no automatic send — the call task carries a click-to-WhatsApp link instead.
    return { ...base, status: "skipped", detail: "not sent automatically — use the click-to-WhatsApp link in the call task", usedMockProvider: false };
  }
  {
    try {
      const body = new URLSearchParams({ From: fromWa, To: `whatsapp:${lead.phone}`, Body: msg.whatsapp.body });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      if (!res.ok) return { ...base, status: "failed", detail: `twilio ${res.status}`, usedMockProvider: false };
      detail = ((await res.json()) as { sid?: string }).sid ?? "sent";
    } catch (e) {
      return { ...base, status: "failed", detail: String(e), usedMockProvider: false };
    }
  }

  await record("whatsapp_conversations", {
    contact: lead.name,
    company: lead.company,
    message: msg.whatsapp.body,
    time: "just now",
    unread: 0,
    status: "active",
    avatar: initials(lead.company),
  });
  return { ...base, status: "sent", detail, usedMockProvider: false };
}

// --- SMS (Twilio / MSG91) -------------------------------------------------
export async function sendSms(lead: ScoredLead, msg: OutreachMessage): Promise<OutreachResult> {
  const base = { lead: lead.company, channel: "sms" as const };
  if (!lead.phone || !msg.sms) return { ...base, status: "skipped", detail: "no phone/copy", usedMockProvider: false };
  if (await isSuppressed({ phone: lead.phone }, "sms")) return { ...base, status: "skipped", detail: "opted out (DNC)", usedMockProvider: false };

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_SMS_FROM;
  if (sid && token && from) {
    try {
      const body = new URLSearchParams({ From: from, To: lead.phone, Body: msg.sms.body });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      if (!res.ok) return { ...base, status: "failed", detail: `twilio ${res.status}`, usedMockProvider: false };
      const j = (await res.json()) as { sid?: string };
      return { ...base, status: "sent", detail: j.sid ?? "sent", usedMockProvider: false };
    } catch (e) {
      return { ...base, status: "failed", detail: String(e), usedMockProvider: false };
    }
  }
  return { ...base, status: "skipped", detail: "not sent — SMS provider not set up (needs DLT registration)", usedMockProvider: false };
}

// --- CALL (create a task for a human — legal-safe default) ----------------
export async function queueCall(lead: ScoredLead, msg: OutreachMessage): Promise<OutreachResult> {
  const base = { lead: lead.company, channel: "call" as const };
  if (lead.phone && (await isSuppressed({ phone: lead.phone }, "call"))) {
    return { ...base, status: "skipped", detail: "opted out (DNC)", usedMockProvider: false };
  }
  const wa = lead.phone && msg.whatsapp ? waLink(lead.phone, msg.whatsapp.body) : null;
  const notes = [
    msg.call?.talkingPoints,
    lead.phone ? `Call: tel:${lead.phone.replace(/\s/g, "")}` : "No phone listed — look the business up on Google Maps.",
    wa ? `WhatsApp (pre-written, press send): ${wa}` : "",
    lead.website ? `Website: ${lead.website}` : "",
  ].filter(Boolean).join("\n");
  await record("tasks", {
    title: lead.phone ? `Call ${lead.company} (${lead.phone})` : `Find phone & contact ${lead.company}`,
    priority: lead.score >= 80 ? "high" : "medium",
    due: "Today",
    assignee: "Unassigned",
    status: "pending",
    tags: ["Call", "Lead"],
    company: lead.company,
    notes,
  });
  return { ...base, status: "task_created", detail: "call task added", usedMockProvider: false };
}

// Best-effort insert; never throw (demo mode has no DB).
async function record(table: string, row: Record<string, unknown>): Promise<void> {
  try {
    const db = getDb();
    const { error } = await db.from(table).insert(row);
    if (error) console.error(`[outreach] record ${table} failed:`, error.message);
  } catch (e) {
    console.error(`[outreach] record ${table} error:`, e);
  }
}
