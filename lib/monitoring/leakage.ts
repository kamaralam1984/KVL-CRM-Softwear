// Lead-leakage check for messages a salesperson sends from a monitored company WhatsApp number: flags text that
// takes the customer (or the payment) outside the company — another phone number, a UPI id, bank details, a
// payment link, or "call me on my personal number"-style phrases (English + Hinglish).
// It only raises an alert for a person to look at; it never blocks or changes a message. Pure, no I/O.

export type LeakKind = "phone_number" | "upi_id" | "bank_details" | "payment_link" | "personal_contact";
export interface LeakHit { kind: LeakKind; match: string }

export const LEAK_LABELS: Record<LeakKind, string> = {
  phone_number: "another phone number",
  upi_id: "a UPI id",
  bank_details: "bank account / IFSC",
  payment_link: "a payment link",
  personal_contact: "a personal-contact phrase",
};

// Indian mobile numbers (optionally +91 / 0 prefixed, spaces or dashes inside), not part of a longer digit run.
const PHONE = /(?<![\d])(?:\+?91[\s-]?|0)?([6-9]\d{4})[\s-]?(\d{5})(?![\d])/g;
// name@handle with no ".tld" after it (that would be an e-mail address).
const UPI = /(?<![\w.@-])[a-z0-9][a-z0-9._-]{1,}@[a-z][a-z0-9]{1,15}(?![\w.@-])/gi;
const IFSC = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const ACCOUNT = /\b(?:a\/c|ac|acc(?:ount)?|khata)\s*(?:no\.?|number|num)?\s*[:#.-]?\s*\d{9,18}\b/gi;
const PAY_LINK = /\b(?:upi:\/\/pay\S*|(?:https?:\/\/)?(?:www\.)?(?:paytm\.me|razorpay\.me|rzp\.io|phon\.pe|pay\.google\.com|gpay\.app\.goo\.gl|paypal\.me|instamojo\.com|imjo\.in|cashfree\.com\/pay|p\.paytm\.me)\/?\S*)/gi;
const PHRASES = [
  /\b(?:my|mera|mere|meri)\s+(?:personal|private|own|dusr[ae]|doosr[ae]|naya|new|alag)\s+(?:number|no\.?|whatsapp|contact)\b/i,
  /\bpersonal\s+(?:number|no\.?|whatsapp|contact)\b/i,
  /\b(?:dusr[ae]|doosr[ae]|alag|naye?)\s+number\s+(?:pe|par|pr|se)\b/i,
  /\b(?:call|contact|message|msg|whatsapp)\s+(?:me\s+)?(?:directly|direct)\b/i,
  /\b(?:mujhe|mujhse)\s+direct\b/i,
  /\bis\s+number\s+(?:pe|par|pr)\s+(?:call|contact|whatsapp|msg|message|baat)\b/i,
  /\b(?:company|office)\s+(?:ke|ki|se)\s+(?:bahar|bina)\b/i,
  /\bcash\s+(?:me|mein|mai|main)\s+(?:de|dena|dedo|pay)\b/i,
  /\b(?:outside|without)\s+(?:the\s+)?(?:company|office)\b/i,
];

const last10 = (d: string) => d.replace(/\D/g, "").slice(-10);

/**
 * @param allowedNumbers numbers that are fine to mention (company lines, the customer's own number) — any format.
 * @returns every hit, at most one per distinct match.
 */
export function detectLeakage(text: string, allowedNumbers: string[] = []): LeakHit[] {
  if (!text) return [];
  const allowed = new Set(allowedNumbers.map(last10).filter((n) => n.length === 10));
  const hits: LeakHit[] = [];
  const seen = new Set<string>();
  const add = (kind: LeakKind, match: string) => { const k = `${kind}:${match.toLowerCase()}`; if (!seen.has(k)) { seen.add(k); hits.push({ kind, match: match.trim() }); } };

  for (const m of text.matchAll(PHONE)) { const n = `${m[1]}${m[2]}`; if (!allowed.has(n)) add("phone_number", m[0]); }
  for (const m of text.matchAll(UPI)) add("upi_id", m[0]);
  for (const m of text.matchAll(IFSC)) add("bank_details", m[0]);
  for (const m of text.matchAll(ACCOUNT)) add("bank_details", m[0]);
  for (const m of text.matchAll(PAY_LINK)) add("payment_link", m[0]);
  for (const re of PHRASES) { const m = text.match(re); if (m) add("personal_contact", m[0]); }
  return hits;
}
