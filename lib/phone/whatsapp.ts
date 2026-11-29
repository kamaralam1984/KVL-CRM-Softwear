// Phone → WhatsApp helpers. Pure (no server imports), safe in client components.

/** "+91 98123 45678" / "098123…" / "9812345678" → "+919812345678"; null for landlines and junk. */
export function waE164(phone: string): string | null {
  let d = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10) d = `91${d}`; // Indian local number → international
  if (d.startsWith("91")) return d.length === 12 && /^91[6-9]/.test(d) ? `+${d}` : null; // Indian mobiles start 6–9
  return d.length >= 11 && d.length <= 15 ? `+${d}` : null;
}

/**
 * Opens a WhatsApp chat with this number on the user's own phone/WhatsApp (their own number),
 * optionally with a message ready. From the chat, the call button places a WhatsApp voice/video call.
 */
export function waChatUrl(phone: string, text?: string): string | null {
  const e164 = waE164(phone);
  if (!e164) return null;
  return `https://wa.me/${e164.slice(1)}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
