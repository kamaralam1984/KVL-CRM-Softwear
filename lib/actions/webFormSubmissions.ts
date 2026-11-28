"use server";
import { getDb } from "@/lib/db";

// Persists inbound contact-form submissions into `web_form_submissions`
// (see lib/db/schema.sql), which lib/leadgen/sources/webForm.ts polls
// to turn into leads. Returns whether it was stored, so forms only confirm
// "message sent" when the lead was actually saved (a lost lead is a lost client).

export type WebFormResult = { ok: true } | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clip = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function submitWebFormLead(input: {
  name: string;
  email: string;
  company?: string;
  phone?: string;
  message?: string;
}): Promise<WebFormResult> {
  const name = clip(input.name, 120);
  const email = clip(input.email, 254).toLowerCase();
  const phone = clip(input.phone, 32);
  if (!name) return { ok: false, error: "Please enter your name." };
  if (!EMAIL_RE.test(email) && phone.replace(/\D/g, "").length < 7) {
    return { ok: false, error: "Please enter a valid email address or phone number." };
  }
  try {
    const db = getDb();
    const { error } = await db.from("web_form_submissions").insert({
      name,
      email,
      company: clip(input.company, 160),
      phone,
      message: clip(input.message, 4000),
    });
    if (error) {
      console.error("[contact] web-form submission failed:", error.message);
      return { ok: false, error: "We couldn't save your message. Please try again or contact us on WhatsApp." };
    }
    return { ok: true };
  } catch (e) {
    console.error("[contact] web-form submission error:", e);
    return { ok: false, error: "We couldn't save your message. Please try again or contact us on WhatsApp." };
  }
}
