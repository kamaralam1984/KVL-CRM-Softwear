// Client Finder — the daily "find new clients and email them" job, configured from the CRM
// (Automation ▸ Client Finder) instead of the server's .env.
//
// Stored in comms_settings under key "client_finder" (no new table). Precedence: a value
// saved here wins; anything left empty falls back to the matching .env variable, so existing
// deployments behave exactly as before until someone saves settings. The Resend API key is
// AES-256-GCM encrypted at rest (lib/security/secretBox) and only ever leaves the server masked.
// Server-only. Never throws.

import { getDb, dbConfigured } from "@/lib/db";
import { MASK, encryptSecret, decryptSecret, encryptionAvailable } from "@/lib/security/secretBox";
import type { OutreachChannel, SenderProfile } from "./outreach/types";

export interface ClientFinderConfig {
  /** Master switch for the scheduled daily run. */
  enabled: boolean;
  /** Cities / areas to search, e.g. "Patna", "Gaya". */
  areas: string[];
  /** Kinds of businesses to look for, e.g. "schools", "hospitals". */
  businessTypes: string[];
  idealCustomer: string;
  /** Leads kept per run (best-scored first). */
  dailyTarget: number;
  /** Searches (type × area) per run; the rest rotate in on following days. */
  searchesPerRun: number;
  channels: OutreachChannel[];
  /** Max automatic WhatsApp messages per run (cold messages in bulk get a number banned). */
  whatsappPerDay: number;
  sender: SenderProfile;
  email: { resendApiKey: string; fromEmail: string; replyTo: string };
}

export const CHANNELS: OutreachChannel[] = ["email", "call", "whatsapp", "sms"];

export const LIMITS = { areas: 200, businessTypes: 40, text: 120, long: 600, dailyTarget: 100, searchesPerRun: 30, whatsappPerDay: 50 } as const;

const KEY = "client_finder";
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function listEnv(name: string, sep: string): string[] {
  return (process.env[name] ?? "").split(sep).map((v) => v.trim()).filter(Boolean);
}

/** Splits legacy env queries ("schools in Patna") back into types + areas. */
function envTypesAndAreas(): { types: string[]; areas: string[] } {
  const types = new Set<string>();
  const areas = new Set<string>();
  for (const q of listEnv("LEADGEN_QUERIES", "|")) {
    const [what, where] = q.split(/\s+(?:in|near|at)\s+/i);
    if (what?.trim()) types.add(what.trim());
    if (where?.trim()) areas.add(where.trim());
  }
  return { types: [...types], areas: [...areas] };
}

/** What the job does with nothing saved: today's .env behaviour. */
export function envDefaults(): ClientFinderConfig {
  const { types, areas } = envTypesAndAreas();
  const channels = listEnv("LEADGEN_OUTREACH_CHANNELS", ",").filter((c): c is OutreachChannel => (CHANNELS as string[]).includes(c));
  return {
    enabled: true,
    areas: areas.length ? areas : ["Patna"],
    businessTypes: types.length ? types : ["shops"],
    idealCustomer:
      process.env.LEADGEN_IDEAL_CUSTOMER ??
      "Small-to-medium local businesses that would benefit from a CRM: have a website or online presence, 5-50 employees, actively serving customers.",
    dailyTarget: clampInt(process.env.LEADGEN_DAILY_TARGET, 1, LIMITS.dailyTarget, 10),
    searchesPerRun: clampInt(process.env.LEADGEN_QUERIES_PER_RUN, 1, LIMITS.searchesPerRun, 3),
    // Automatic WhatsApp/SMS to people who never contacted you risks number bans and anti-spam
    // rules, so by default only email (with unsubscribe) and call tasks run.
    channels: channels.length ? channels : ["email", "call"],
    whatsappPerDay: 15,
    sender: {
      senderName: process.env.OUTREACH_SENDER_NAME || "Team",
      senderCompany: process.env.OUTREACH_SENDER_COMPANY || process.env.NEXT_PUBLIC_COMPANY_NAME || "Our team",
      offer: process.env.OUTREACH_OFFER || "Websites and software that help your business win more customers",
      calendarLink: process.env.OUTREACH_CALENDAR_LINK || undefined,
    },
    email: {
      resendApiKey: process.env.RESEND_API_KEY ?? "",
      fromEmail: process.env.OUTREACH_FROM_EMAIL ?? "",
      replyTo: process.env.OUTREACH_REPLY_TO ?? "",
    },
  };
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function cleanList(v: unknown, maxItems: number): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of raw) {
    const s = str(x, LIMITS.text).replace(/\s+/g, " ");
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Validates an untrusted patch. Returns field errors, or the normalized saved shape (secrets still plain). */
export function validateClientFinder(
  input: unknown,
): { ok: true; value: Partial<ClientFinderConfig> } | { ok: false; errors: Record<string, string> } {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const sender = (o.sender && typeof o.sender === "object" ? o.sender : {}) as Record<string, unknown>;
  const email = (o.email && typeof o.email === "object" ? o.email : {}) as Record<string, unknown>;

  const areas = cleanList(o.areas, LIMITS.areas);
  const businessTypes = cleanList(o.businessTypes, LIMITS.businessTypes);
  const channels = Array.isArray(o.channels)
    ? [...new Set(o.channels.filter((c): c is OutreachChannel => (CHANNELS as unknown[]).includes(c)))]
    : [];
  if (areas.length === 0) errors.areas = "Add at least one city or area.";
  if (businessTypes.length === 0) errors.businessTypes = "Add at least one business type.";
  if (channels.length === 0) errors.channels = "Pick at least one channel.";

  const calendarLink = str(sender.calendarLink, 300);
  if (calendarLink && !/^https:\/\/\S+$/i.test(calendarLink)) errors.calendarLink = "Use a full https:// link.";
  const fromEmail = str(email.fromEmail, 200);
  // Resend accepts "Name <addr@domain>" or a bare address.
  const fromAddr = fromEmail.match(/<([^>]+)>\s*$/)?.[1] ?? fromEmail;
  if (fromEmail && !EMAIL_RE.test(fromAddr)) errors.fromEmail = "Enter a valid sender, e.g. KVL Business Solutions <hello@yourdomain.com>.";
  const replyTo = str(email.replyTo, 200);
  if (replyTo && !EMAIL_RE.test(replyTo)) errors.replyTo = "Enter a valid email address.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      enabled: o.enabled === true,
      areas,
      businessTypes,
      idealCustomer: str(o.idealCustomer, LIMITS.long),
      dailyTarget: clampInt(o.dailyTarget, 1, LIMITS.dailyTarget, 10),
      searchesPerRun: clampInt(o.searchesPerRun, 1, LIMITS.searchesPerRun, 3),
      channels,
      whatsappPerDay: clampInt(o.whatsappPerDay, 1, LIMITS.whatsappPerDay, 15),
      sender: {
        senderName: str(sender.senderName, LIMITS.text),
        senderCompany: str(sender.senderCompany, LIMITS.text),
        offer: str(sender.offer, LIMITS.long),
        calendarLink: calendarLink || undefined,
      },
      email: { resendApiKey: str(email.resendApiKey, 300), fromEmail, replyTo },
    },
  };
}

/** Saved values over .env defaults; empty saved strings fall back to .env. */
function merge(base: ClientFinderConfig, saved: Partial<ClientFinderConfig>): ClientFinderConfig {
  const pick = (a: string | undefined, b: string) => (a && a.trim() ? a : b);
  return {
    enabled: typeof saved.enabled === "boolean" ? saved.enabled : base.enabled,
    areas: saved.areas?.length ? saved.areas : base.areas,
    businessTypes: saved.businessTypes?.length ? saved.businessTypes : base.businessTypes,
    idealCustomer: pick(saved.idealCustomer, base.idealCustomer),
    dailyTarget: saved.dailyTarget ?? base.dailyTarget,
    searchesPerRun: saved.searchesPerRun ?? base.searchesPerRun,
    channels: saved.channels?.length ? saved.channels : base.channels,
    whatsappPerDay: saved.whatsappPerDay ?? base.whatsappPerDay,
    sender: {
      senderName: pick(saved.sender?.senderName, base.sender.senderName),
      senderCompany: pick(saved.sender?.senderCompany, base.sender.senderCompany),
      offer: pick(saved.sender?.offer, base.sender.offer),
      calendarLink: saved.sender?.calendarLink || base.sender.calendarLink,
    },
    email: {
      resendApiKey: pick(saved.email?.resendApiKey, base.email.resendApiKey),
      fromEmail: pick(saved.email?.fromEmail, base.email.fromEmail),
      replyTo: pick(saved.email?.replyTo, base.email.replyTo),
    },
  };
}

async function loadSaved(): Promise<{ saved: Partial<ClientFinderConfig>; updatedAt: string | null }> {
  if (!dbConfigured()) return { saved: {}, updatedAt: null };
  try {
    const { data } = await getDb().from("comms_settings").select("value,updated_at").eq("key", KEY).maybeSingle();
    const saved = ((data?.value as Partial<ClientFinderConfig>) ?? {}) as Partial<ClientFinderConfig>;
    if (saved.email?.resendApiKey) saved.email = { ...saved.email, resendApiKey: decryptSecret(saved.email.resendApiKey) };
    return { saved, updatedAt: data?.updated_at ? String(data.updated_at) : null };
  } catch (err) {
    console.error("[client-finder] load failed:", err);
    return { saved: {}, updatedAt: null };
  }
}

/** Effective config (saved over .env), secrets decrypted. Server-only. */
export async function loadClientFinder(): Promise<ClientFinderConfig & { savedAt: string | null }> {
  const { saved, updatedAt } = await loadSaved();
  return { ...merge(envDefaults(), saved), savedAt: updatedAt };
}

/** Saves a validated patch. An empty or masked ("••••1234") API key keeps the stored one. */
export async function saveClientFinder(patch: Partial<ClientFinderConfig>): Promise<{ ok: boolean; error?: string }> {
  if (!dbConfigured()) return { ok: false, error: "The database isn't configured." };
  try {
    const { saved } = await loadSaved();
    const incomingKey = patch.email?.resendApiKey ?? "";
    const keepKey = !incomingKey || incomingKey.startsWith(MASK);
    const apiKey = keepKey ? saved.email?.resendApiKey ?? "" : incomingKey;
    if (apiKey && !encryptionAvailable()) {
      return { ok: false, error: "Set AUTH_JWT_SECRET on the server first, so the email key can be encrypted before it is stored." };
    }
    const value: Partial<ClientFinderConfig> = {
      ...saved,
      ...patch,
      email: { resendApiKey: encryptSecret(apiKey), fromEmail: patch.email?.fromEmail ?? "", replyTo: patch.email?.replyTo ?? "" },
    };
    const { error } = await getDb().from("comms_settings").upsert({ key: KEY, value, updated_at: new Date().toISOString() });
    if (error) { console.error("[client-finder] save failed:", error.message); return { ok: false, error: "Could not save to the database." }; }
    return { ok: true };
  } catch (err) {
    console.error("[client-finder] save error:", err);
    return { ok: false, error: "Could not save to the database." };
  }
}

/** Config for the browser: API key replaced by "••••" + last 4 characters. */
export function maskClientFinder(cfg: ClientFinderConfig): ClientFinderConfig {
  const k = cfg.email.resendApiKey;
  return { ...cfg, email: { ...cfg.email, resendApiKey: k ? `${MASK}${k.slice(-4)}` : "" } };
}

/** Every "type in area" search, in a stable order (types rotate fastest, so each run mixes areas). */
export function allSearches(cfg: Pick<ClientFinderConfig, "areas" | "businessTypes">): string[] {
  const out: string[] = [];
  for (const area of cfg.areas) for (const type of cfg.businessTypes) out.push(`${type} in ${area}`);
  return out;
}

/**
 * Today's slice of the searches. Running every search daily would take too long (and stress the
 * free map servers' fair use), so each day takes the next few in rotation — every type in every
 * area is covered every few days.
 */
export function todaysSearches(all: string[], perRun: number, now = Date.now()): string[] {
  if (all.length === 0) return [];
  const n = Math.min(all.length, Math.max(1, perRun));
  const day = Math.floor(now / 86_400_000);
  const start = (day * n) % all.length;
  return Array.from({ length: n }, (_, i) => all[(start + i) % all.length]);
}

/** Days needed to cover every search once. */
export function rotationDays(cfg: Pick<ClientFinderConfig, "areas" | "businessTypes" | "searchesPerRun">): number {
  const total = cfg.areas.length * cfg.businessTypes.length;
  return total === 0 ? 0 : Math.ceil(total / Math.max(1, cfg.searchesPerRun));
}

/** Email credentials outreach sends with (CRM-saved over .env). */
export async function emailCredentials(): Promise<{ key: string; from: string; replyTo: string }> {
  const c = await loadClientFinder();
  return { key: c.email.resendApiKey, from: c.email.fromEmail, replyTo: c.email.replyTo };
}
