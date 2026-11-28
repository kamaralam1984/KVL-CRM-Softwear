// OpenStreetMap lead source — FREE: no API key, no billing account.
//
// Finds local businesses for a query like "hospitals in Patna":
//   1. geocode the city once with Nominatim (cached in memory),
//   2. ask the Overpass API for matching places inside that city's bounding box,
//   3. map OSM tags (name, phone, email, website, address) to RawLead.
//
// Usage policy: OSM's public servers are free but shared. We send an identifying
// User-Agent, geocode each city only once per process, cap results, and time out
// quickly. For heavy daily volume, point OVERPASS_URL / NOMINATIM_URL at your own
// or a commercial mirror. Coverage of phone/email varies by area — every result is a
// real, publicly listed business (no invented data).

import type { RawLead } from "../types";

// Public Overpass servers are shared and sometimes overloaded (502/timeouts), so we try mirrors in turn.
const OVERPASS_URLS = (process.env.OVERPASS_URL
  ? [process.env.OVERPASS_URL]
  : [
      "https://overpass-api.de/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
    ]);
const NOMINATIM_URL = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "MaxnessCRM-LeadFinder/1.0 (business directory search)";
const TIMEOUT_MS = 30_000;

/** Business categories → Overpass tag filters. Keys are matched against the query text. */
export const OSM_CATEGORIES: Record<string, { label: string; filters: string[] }> = {
  hospital:    { label: "Hospital",            filters: ['["amenity"="hospital"]'] },
  clinic:      { label: "Clinic / Doctor",     filters: ['["amenity"~"^(clinic|doctors)$"]'] },
  dentist:     { label: "Dental clinic",       filters: ['["amenity"="dentist"]'] },
  lab:         { label: "Diagnostic lab",      filters: ['["healthcare"="laboratory"]'] },
  pharmacy:    { label: "Pharmacy",            filters: ['["amenity"="pharmacy"]'] },
  school:      { label: "School",              filters: ['["amenity"="school"]'] },
  college:     { label: "College",             filters: ['["amenity"~"^(college|university)$"]'] },
  coaching:    { label: "Coaching / Training", filters: ['["amenity"~"^(training|language_school|music_school|driving_school)$"]', '["office"="educational_institution"]'] },
  restaurant:  { label: "Restaurant / Cafe",   filters: ['["amenity"~"^(restaurant|cafe|fast_food)$"]'] },
  hotel:       { label: "Hotel",               filters: ['["tourism"~"^(hotel|guest_house|motel)$"]'] },
  gym:         { label: "Gym / Fitness",       filters: ['["leisure"="fitness_centre"]'] },
  salon:       { label: "Salon / Beauty",      filters: ['["shop"~"^(hairdresser|beauty)$"]'] },
  realestate:  { label: "Real estate",         filters: ['["office"="estate_agent"]'] },
  builder:     { label: "Builder / Construction", filters: ['["office"="construction_company"]', '["craft"="builder"]'] },
  transport:   { label: "Transport / Logistics", filters: ['["office"="logistics"]', '["amenity"="car_rental"]'] },
  manufacturing: { label: "Factory / Manufacturing", filters: ['["man_made"="works"]', '["industrial"]'] },
  shop:        { label: "Retail shop",         filters: ['["shop"~"^(supermarket|electronics|clothes|hardware|furniture|jewelry|mobile_phone|department_store)$"]'] },
  cardealer:   { label: "Car / Bike dealer",   filters: ['["shop"~"^(car|motorcycle)$"]'] },
  ca:          { label: "CA / Accountant",     filters: ['["office"~"^(accountant|tax_advisor)$"]'] },
  lawyer:      { label: "Lawyer",              filters: ['["office"="lawyer"]'] },
  general:     { label: "Business",            filters: ['["shop"]', '["office"~"^(company|it|consulting|insurance|travel_agent|employment_agency|association)$"]', '["craft"]'] },
};

// Words people type → category key (English + common Hinglish).
const KEYWORDS: [RegExp, string][] = [
  [/hospital|aspatal/i, "hospital"],
  [/dent/i, "dentist"],                     // before "clinic": "dental clinics" is a dentist
  [/clinic|doctor|nursing/i, "clinic"],
  [/lab|diagnos|pathology/i, "lab"],
  [/pharma|medical store|chemist/i, "pharmacy"],
  [/coaching|tuition|institute|training|academy/i, "coaching"],
  [/college|university/i, "college"],
  [/school|vidyalaya/i, "school"],
  [/restaurant|cafe|dhaba|food|hotel restaurant/i, "restaurant"],
  [/hotel|guest ?house|lodge/i, "hotel"],
  [/gym|fitness/i, "gym"],
  [/salon|parlour|parlor|beauty|spa/i, "salon"],
  [/real ?estate|property|plot/i, "realestate"],
  [/builder|construction|contractor|developer/i, "builder"],
  [/transport|logistic|travel|courier|cab|taxi/i, "transport"],
  [/factor(?:y|ies)|manufactur|industr|plant/i, "manufacturing"],
  [/car|bike|motor|automobile/i, "cardealer"],
  [/\bca\b|chartered|account|tax/i, "ca"],
  [/lawyer|advocate|legal/i, "lawyer"],
  [/shop|store|retail|showroom|mart/i, "shop"],
];

/** Category key for free text ("Dental clinic", "hotels"); "general" when nothing matches. */
export function categoryKeyFor(text: string): string {
  if (OSM_CATEGORIES[text]) return text;
  return KEYWORDS.find(([re]) => re.test(text))?.[1] ?? "general";
}

export function parseBusinessQuery(query: string): { category: string; city: string } {
  const [what, where] = query.split(/\s+(?:in|near|at)\s+/i);
  return { category: categoryKeyFor(what ?? ""), city: (where ?? "").trim() };
}

type BBox = [number, number, number, number]; // south, west, north, east
const geocodeCache = new Map<string, BBox | null>();

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

export async function geocodeCity(city: string): Promise<BBox | null> {
  const key = city.trim().toLowerCase();
  if (!key) return null;
  if (geocodeCache.has(key)) return geocodeCache.get(key)!;
  const url = `${NOMINATIM_URL}?format=json&limit=1&q=${encodeURIComponent(city)}`;
  const data = (await fetchJson(url)) as { boundingbox?: string[] }[];
  const bb = data[0]?.boundingbox?.map(Number);
  const box: BBox | null = bb && bb.length === 4 && bb.every(Number.isFinite) ? [bb[0], bb[2], bb[1], bb[3]] : null;
  geocodeCache.set(key, box);
  return box;
}

type OsmElement = { type: string; id: number; tags?: Record<string, string> };

function address(t: Record<string, string>): string {
  const parts = [t["addr:housenumber"], t["addr:street"], t["addr:suburb"] ?? t["addr:neighbourhood"], t["addr:city"], t["addr:postcode"]];
  return parts.filter(Boolean).join(", ") || t["addr:full"] || "";
}

function normalizeWebsite(w?: string): string | undefined {
  if (!w) return undefined;
  const v = w.trim();
  if (!v) return undefined;
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

export async function searchOsmBusinesses(category: string, city: string, limit = 40): Promise<RawLead[]> {
  const cat = OSM_CATEGORIES[category];
  if (!cat || !city) return [];
  const box = await geocodeCity(city);
  if (!box) return [];
  const bbox = box.join(",");
  const parts = cat.filters.map((f) => `nwr${f}["name"](${bbox});`).join("");
  const query = `[out:json][timeout:25];(${parts});out tags center ${Math.min(Math.max(limit, 1), 200)};`;
  let data: { elements?: OsmElement[] } | null = null;
  let lastError: unknown;
  for (const url of OVERPASS_URLS) {
    try {
      data = (await fetchJson(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
      })) as { elements?: OsmElement[] };
      break;
    } catch (e) {
      lastError = e;
    }
  }
  if (!data) throw new Error(`OpenStreetMap search unavailable right now (${lastError instanceof Error ? lastError.message : "network"}) — try again in a minute.`);

  const out: RawLead[] = [];
  for (const el of data.elements ?? []) {
    const t = el.tags ?? {};
    const name = t.name?.trim();
    if (!name) continue;
    out.push({
      name,
      company: name,
      phone: (t.phone ?? t["contact:phone"] ?? t["contact:mobile"] ?? t.mobile ?? "").split(/[;,]/)[0]?.trim() || undefined,
      email: (t.email ?? t["contact:email"] ?? "").split(/[;,]/)[0]?.trim() || undefined,
      website: normalizeWebsite(t.website ?? t["contact:website"] ?? t.url),
      address: address(t) || undefined,
      category: cat.label,
      location: city,
      source: "openstreetmap",
      sourceId: `osm-${el.type}-${el.id}`,
      socialLinks: { facebook: t["contact:facebook"], instagram: t["contact:instagram"] },
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Public Overpass servers allow ~2 concurrent requests per IP; run ours one at a time.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** SourceFn adapter for the pipeline: "hospitals in Patna" → businesses. */
export async function fetchOpenStreetMapLeads(query: string, limit = 20): Promise<RawLead[]> {
  const { category, city } = parseBusinessQuery(query);
  return serialized(() => searchOsmBusinesses(category, city, limit));
}
