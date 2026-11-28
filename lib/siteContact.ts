// Public contact details shown on marketing/legal pages, configured per deployment.
// Empty values are hidden rather than replaced with placeholder addresses — a made-up
// email on a contact page silently loses every lead that writes to it.

const digits = (v: string | undefined) => (v ?? "").replace(/\D/g, "");

export const SITE_CONTACT = {
  company: process.env.NEXT_PUBLIC_COMPANY_NAME || "KVL Business Solutions",
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL || "",
  /** Sales inbox for pricing/demo enquiries; falls back to the general contact email. */
  salesEmail: process.env.NEXT_PUBLIC_SALES_EMAIL || process.env.NEXT_PUBLIC_CONTACT_EMAIL || "",
  phone: process.env.NEXT_PUBLIC_CONTACT_PHONE || "",
  /** International format digits only, e.g. 9198xxxxxxxx — used for wa.me click-to-chat links. */
  whatsapp: digits(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER),
};

export function whatsappLink(text?: string): string | null {
  if (!SITE_CONTACT.whatsapp) return null;
  return `https://wa.me/${SITE_CONTACT.whatsapp}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** Footer line, e.g. "© 2026 Maxness · KVL Business Solutions. All rights reserved." */
export const COPYRIGHT = `© ${new Date().getFullYear()} Maxness · ${SITE_CONTACT.company}. All rights reserved.`;
