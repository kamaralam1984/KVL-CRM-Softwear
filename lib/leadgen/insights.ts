// Understands a prospect's business well enough to pitch the right thing.
//
// For each lead: does it have a website? If yes, a quick, safe look at it (HTTPS,
// mobile-friendly, looks outdated, online booking/WhatsApp). Then a sales playbook
// per business type maps those gaps to concrete offers (website, booking, ERP, GPS…).
// Everything here is free: no API keys. Only public homepages are fetched, through the
// SSRF guard, with a short timeout and a size cap.

import type { RawLead } from "./types";
import { categoryKeyFor } from "./sources/openStreetMap";
import { isSafeWebhookUrl } from "@/lib/security/ssrfGuard";

export type SiteCheck = {
  reachable: boolean;
  https: boolean;
  mobileFriendly: boolean;
  outdated: boolean;      // copyright year 3+ years old
  hasBooking: boolean;    // appointment / booking / order online
  hasWhatsapp: boolean;
  /** Contact email the business publishes on its own homepage, if any. */
  email?: string;
};

export type BusinessInsight = {
  typeKey: string;
  typeLabel: string;
  hasWebsite: boolean;
  site?: SiteCheck;
  needs: string[];        // short gap descriptions, e.g. "No website"
  offers: string[];       // what to sell, most relevant first
  pitch: string;          // one-line opener for messages
  scoreBoost: number;     // how strong a website/software opportunity this is
};

type Play = { label: string; offers: string[]; angle: string };

/** What KVL Business Solutions can offer each business type, most relevant first. */
export const PLAYBOOK: Record<string, Play> = {
  hospital:      { label: "Hospital",              offers: ["Hospital Management Software (OPD/IPD, billing, EMR)", "Website with online appointment booking", "WhatsApp appointment reminders"], angle: "patients can find you and book appointments online" },
  clinic:        { label: "Clinic",                offers: ["Website with online appointment booking", "Clinic management & billing software", "Google profile & reviews setup"], angle: "new patients can find you and book online" },
  dentist:       { label: "Dental clinic",         offers: ["Website with online appointment booking", "Clinic management software", "WhatsApp reminders"], angle: "patients can book check-ups online" },
  lab:           { label: "Diagnostic lab",        offers: ["Website with test booking & online reports", "Lab management software", "WhatsApp report delivery"], angle: "patients can book tests and get reports online" },
  pharmacy:      { label: "Pharmacy",              offers: ["Billing & inventory software", "Website / WhatsApp ordering"], angle: "billing and stock run smoothly and customers can order on WhatsApp" },
  school:        { label: "School",                offers: ["School website with admissions enquiry", "School Management ERP (fees, attendance, results)", "Android parent app & WhatsApp alerts", "CCTV for campus security"], angle: "parents can see your school online and admissions enquiries come in directly" },
  college:       { label: "College",               offers: ["College website with admissions portal", "College ERP", "Student app"], angle: "admissions enquiries come in online" },
  coaching:      { label: "Coaching institute",    offers: ["Website with batch details & enquiry form", "Fees, attendance & test management software", "Student app"], angle: "students find your batches online and enquire instantly" },
  restaurant:    { label: "Restaurant / Cafe",     offers: ["Website with online menu & ordering", "Restaurant POS & billing", "Digital marketing (Google & Instagram)"], angle: "customers can see your menu and order directly — without paying aggregator commission" },
  hotel:         { label: "Hotel",                 offers: ["Website with direct room booking", "Hotel management software", "CCTV & digital marketing"], angle: "guests can book rooms directly — without OTA commission" },
  gym:           { label: "Gym / Fitness",         offers: ["Website with membership plans", "Membership & attendance software", "WhatsApp renewal reminders"], angle: "people can see your plans online and members renew on time" },
  salon:         { label: "Salon / Beauty",        offers: ["Website with online booking", "Appointment & billing software"], angle: "clients can book appointments online" },
  realestate:    { label: "Real estate",           offers: ["Property listing website with lead capture", "Real Estate CRM", "WhatsApp lead follow-up"], angle: "buyers find your properties online and every enquiry is followed up" },
  builder:       { label: "Builder / Construction", offers: ["Project showcase website with enquiry form", "Construction management software", "CCTV & site security", "Civil / interior work"], angle: "buyers see your projects online and enquiries are tracked" },
  transport:     { label: "Transport / Logistics", offers: ["GPS installation & 24/7 fleet monitoring", "Transport management software", "Business website"], angle: "you can track every vehicle live and customers find you online" },
  manufacturing: { label: "Factory / Manufacturing", offers: ["ERP (inventory, production, billing)", "Industrial automation (PLC/SCADA/IoT)", "CCTV & security systems", "Mechanical maintenance contracts"], angle: "production, stock and billing are tracked in one system" },
  shop:          { label: "Retail shop",           offers: ["Billing & inventory software", "Website / online store", "Digital marketing (Google & Meta)"], angle: "billing is faster and customers can browse and order online" },
  cardealer:     { label: "Vehicle dealer",        offers: ["Website with inventory listings", "Dealer CRM", "Workshop management software"], angle: "buyers browse your stock online and every enquiry is followed up" },
  ca:            { label: "CA / Accountant",       offers: ["Professional website", "Client & document management portal"], angle: "clients find you online and share documents securely" },
  lawyer:        { label: "Law firm",              offers: ["Professional website", "Case & client management software"], angle: "clients find you online and cases are tracked in one place" },
  // Any other kind of business — KVL builds websites and software for every type.
  general:       { label: "Business",              offers: ["Business website", "Custom software for your workflow (billing, inventory, staff, CRM)", "Android app", "Digital marketing (SEO, Google & Meta ads)"], angle: "customers find you online and your daily work runs on software built around it" },
};

export function playFor(category?: string): { key: string; play: Play } {
  const key = categoryKeyFor(category ?? "");
  return { key, play: PLAYBOOK[key] ?? PLAYBOOK.general };
}

const SITE_TIMEOUT_MS = 6_000;
const MAX_HTML = 400_000;

export async function checkWebsite(url: string): Promise<SiteCheck> {
  const fail: SiteCheck = { reachable: false, https: url.startsWith("https://"), mobileFriendly: false, outdated: false, hasBooking: false, hasWhatsapp: false };
  try {
    // Follow redirects by hand so every hop is re-checked by the SSRF guard
    // (an automatic redirect could otherwise land on a private/internal address).
    let current = url;
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      if (!(await isSafeWebhookUrl(current))) return fail; // public hosts only
      res = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(SITE_TIMEOUT_MS),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; MaxnessCRM-SiteCheck/1.0)" },
      });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!next) break;
      current = new URL(next, current).toString();
      res = null;
    }
    if (!res || !res.ok) return fail;
    const raw = (await res.text()).slice(0, MAX_HTML);
    const html = raw.toLowerCase();
    const years = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(20\d{2})/g)].map((m) => Number(m[1]));
    const latest = years.length ? Math.max(...years) : null;
    return {
      reachable: true,
      https: current.startsWith("https://"),
      mobileFriendly: /<meta[^>]+name=["']?viewport/.test(html),
      outdated: latest !== null && latest <= new Date().getFullYear() - 3,
      hasBooking: /book (an )?appointment|book now|online booking|order online|appointment/.test(html),
      hasWhatsapp: /wa\.me\/|api\.whatsapp\.com|whatsapp/.test(html),
      email: publicEmailFrom(raw, current),
    };
  } catch {
    return fail;
  }
}

const NOT_CONTACT = /\.(png|jpe?g|gif|svg|webp|css|js)$|^(no-?reply|donotreply|example|test|user|name|email|your)@|@(example|domain|email|sentry|wixpress|sentry-next)\./i;

/**
 * The contact email a business publishes on its own homepage (mailto: links first, then plain
 * text). Prefers an address on the site's own domain. Only what the business itself lists
 * publicly — nothing guessed or looked up elsewhere.
 */
export function publicEmailFrom(html: string, pageUrl: string): string | undefined {
  const found = new Set<string>();
  const decoded = html.replace(/&#64;|&#x40;|\[at\]|\(at\)/gi, "@");
  for (const m of decoded.matchAll(/mailto:([^"'?>\s]+)/gi)) found.add(decodeURIComponent(m[1]).trim().toLowerCase());
  for (const m of decoded.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) found.add(m[0].toLowerCase());
  const valid = [...found].filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && e.length <= 100 && !NOT_CONTACT.test(e));
  if (!valid.length) return undefined;
  let host = "";
  try { host = new URL(pageUrl).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
  return valid.find((e) => host && e.endsWith(`@${host}`)) ?? valid[0];
}

export async function analyzeBusiness(lead: RawLead, opts: { checkSite?: boolean } = {}): Promise<BusinessInsight> {
  const { key, play } = playFor(lead.category);
  const hasWebsite = Boolean(lead.website);
  const site = hasWebsite && opts.checkSite !== false ? await checkWebsite(lead.website!) : undefined;

  const needs: string[] = [];
  let boost = 0;
  if (!hasWebsite) { needs.push("No website"); boost += 20; }
  else if (site && !site.reachable) { needs.push("Website not loading"); boost += 18; }
  else if (site) {
    if (!site.https) { needs.push("Website not secure (no HTTPS)"); boost += 8; }
    if (!site.mobileFriendly) { needs.push("Website not mobile-friendly"); boost += 10; }
    if (site.outdated) { needs.push("Website looks outdated"); boost += 6; }
    if (!site.hasBooking) { needs.push("No online booking/ordering"); boost += 5; }
  }
  if (!lead.email && !lead.phone) needs.push("Contact details not listed publicly");

  // Lead with the website offer when the web presence is the gap; otherwise the software.
  const webGap = needs.some((n) => /website/i.test(n));
  const offers = webGap
    ? [...play.offers.filter((o) => /website/i.test(o)), ...play.offers.filter((o) => !/website/i.test(o))]
    // Healthy web presence → lead with software, then growth (SEO / Google / Meta ads).
    : [...play.offers.filter((o) => !/website/i.test(o)), "Digital marketing (SEO, Google & Meta ads)"];

  const opener = !hasWebsite
    ? `${lead.company} doesn't seem to have a website yet`
    : needs.length
      ? `we noticed: ${needs.slice(0, 2).join(", ").toLowerCase()}`
      : `${lead.company} already has a good online presence`;

  return {
    typeKey: key,
    typeLabel: play.label,
    hasWebsite,
    site,
    needs,
    offers,
    pitch: `${opener} — we can help so ${play.angle}.`,
    scoreBoost: boost,
  };
}

/** Readable summary saved to the lead's notes in the CRM. */
export function insightNotes(i: BusinessInsight): string {
  return [
    `Type: ${i.typeLabel}`,
    `Gaps: ${i.needs.length ? i.needs.join("; ") : "none found"}`,
    `Suggested offers: ${i.offers.join("; ")}`,
    `Pitch: ${i.pitch}`,
  ].join("\n");
}
