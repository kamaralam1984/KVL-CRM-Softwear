// Contact names for WhatsApp chats. The linked phones tell the CRM two names per number — the name saved in the
// phone's contacts and the customer's own WhatsApp profile name (pushName) — and the CRM may know a lead/customer.
// The inbox shows the best one: saved name > CRM lead/customer > WhatsApp profile name > the number.
// A name a person typed in the CRM is never overwritten (see conversations.contact_name_auto).

const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");
export const last10 = (s: string | null | undefined) => digits(s).slice(-10);

/** True when `name` carries no real name: empty, a number, or the chat's own phone number. */
export function isNumberLike(name: string | null | undefined, phone?: string | null): boolean {
  const n = String(name ?? "").trim();
  if (!n) return true;
  return /^[+\d\s().-]+$/.test(n) || (Boolean(phone) && n === String(phone).trim());
}

/** Cleans a WhatsApp-provided name; null when it isn't a usable name. */
export function cleanName(name: string | null | undefined, phone?: string | null): string | null {
  const n = String(name ?? "").replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!n || isNumberLike(n, phone) || /^[.~\-_*]+$/.test(n)) return null;
  return n;
}

/** Best display name, or null to keep the number. */
export function bestName(c: { saved?: string | null; lead?: string | null; profile?: string | null; phone?: string | null }): string | null {
  return cleanName(c.saved, c.phone) ?? cleanName(c.lead, c.phone) ?? cleanName(c.profile, c.phone);
}

/** May the CRM replace `current` with an automatic name? Only when it's a number / empty, or still the CRM's own earlier pick. */
export function mayAutoRename(current: string | null | undefined, lastAuto: string | null | undefined, phone?: string | null): boolean {
  if (isNumberLike(current, phone)) return true;
  return Boolean(lastAuto) && String(current).trim() === String(lastAuto).trim();
}
