// Manual business search for the "Business Search" screen.
//
//   GET  → which providers are active (free vs paid) so the UI can say so.
//   POST { category, city, limit?, onlyNoWebsite? } → real businesses + what each one needs,
//        a ready pitch, and one-tap WhatsApp / email / call / Google Maps links.
//
// Signed-in users who may read leads only. Search is free by default (OpenStreetMap);
// with GOOGLE_MAPS_API_KEY set it uses Google Places instead (paid, fuller phone data).

import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/security/apiGuard";
import { searchOsmBusinesses, OSM_CATEGORIES } from "@/lib/leadgen/sources/openStreetMap";
import { fetchGoogleMapsLeads } from "@/lib/leadgen/sources/googleMaps";
import { analyzeBusiness } from "@/lib/leadgen/insights";
import { templateMessage } from "@/lib/leadgen/outreach/message";
import { waLink } from "@/lib/leadgen/outreach/channels";
import { loadClientFinder } from "@/lib/leadgen/clientFinder";
import { statusFromScore } from "@/lib/leadgen/score";
import { getDb } from "@/lib/db";
import type { RawLead, ScoredLead } from "@/lib/leadgen/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function capabilities() {
  return {
    search: process.env.GOOGLE_MAPS_API_KEY ? "google_maps" : "openstreetmap",
    ai: Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY),
    email: process.env.RESEND_API_KEY && process.env.OUTREACH_FROM_EMAIL ? "resend" : "mail_app",
    whatsapp: process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_WHATSAPP_FROM ? "api" : "click_to_chat",
    call: process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_FROM_NUMBER ? "api" : "phone",
  };
}

export async function GET(req: NextRequest) {
  const g = await guardApiRequest(req, { secrets: [], resource: "leads", action: "read" });
  if (!g.ok) return g.response;
  return NextResponse.json({ ok: true, capabilities: capabilities(), categories: Object.entries(OSM_CATEGORIES).map(([key, c]) => ({ key, label: c.label })) });
}

async function existingKeys(): Promise<Set<string>> {
  const set = new Set<string>();
  try {
    const { data } = await getDb().from("leads").select("company, phone, email");
    for (const r of data ?? []) for (const v of [r.company, r.phone, r.email]) if (v) set.add(String(v).toLowerCase());
  } catch { /* no database → nothing to compare against */ }
  return set;
}

export async function POST(req: NextRequest) {
  const g = await guardApiRequest(req, { secrets: [], resource: "leads", action: "read" });
  if (!g.ok) return g.response;

  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { /* empty */ }
  const category = typeof body.category === "string" && OSM_CATEGORIES[body.category] ? body.category : "";
  const city = typeof body.city === "string" ? body.city.trim().slice(0, 80) : "";
  const limit = Math.min(60, Math.max(5, Number(body.limit) || 30));
  const onlyNoWebsite = body.onlyNoWebsite === true;
  if (!category || !city) return NextResponse.json({ ok: false, error: "Choose a business type and enter a city." }, { status: 400 });

  let found: RawLead[];
  try {
    found = process.env.GOOGLE_MAPS_API_KEY
      ? await fetchGoogleMapsLeads(`${OSM_CATEGORIES[category].label} in ${city}`, Math.min(limit, 20))
      : await searchOsmBusinesses(category, city, limit);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Search failed — try again." }, { status: 502 });
  }
  found = found.filter((l) => !l.sourceId?.startsWith("mock-"));
  if (onlyNoWebsite) found = found.filter((l) => !l.website);

  const known = await existingKeys();
  const { sender } = await loadClientFinder(); // Automation ▸ Client Finder, else .env
  const results = await Promise.all(found.map(async (l) => {
    const insight = await analyzeBusiness(l);
    const score = Math.min(99, 45 + (l.phone ? 15 : 0) + (l.email ? 15 : 0) + insight.scoreBoost);
    const asLead: ScoredLead = {
      name: l.name, company: l.company, email: l.email ?? "", phone: l.phone ?? "", score, status: statusFromScore(score),
      stage: "Discovery", value: 15000, owner: "Unassigned", avatar: "", last_contact: "", tags: [], source: l.source,
    };
    const msg = templateMessage(asLead, ["email", "whatsapp", "call"], sender, insight);
    const mapsQuery = encodeURIComponent(`${l.company} ${l.address || city}`);
    return {
      name: l.company,
      category: insight.typeLabel,
      address: l.address ?? "",
      phone: l.phone ?? "",
      email: l.email ?? "",
      website: l.website ?? "",
      source: l.source,
      sourceId: l.sourceId ?? "",
      score,
      inCrm: [l.company, l.phone, l.email].some((v) => v && known.has(v.toLowerCase())),
      needs: insight.needs,
      offers: insight.offers,
      pitch: insight.pitch,
      email_subject: msg.email?.subject ?? "",
      email_body: msg.email?.body ?? "",
      whatsapp_text: msg.whatsapp?.body ?? "",
      call_script: msg.call?.talkingPoints ?? "",
      links: {
        whatsapp: l.phone && msg.whatsapp ? waLink(l.phone, msg.whatsapp.body) : null,
        call: l.phone ? `tel:${l.phone.replace(/\s/g, "")}` : null,
        email: l.email && msg.email ? `mailto:${l.email}?subject=${encodeURIComponent(msg.email.subject)}&body=${encodeURIComponent(msg.email.body)}` : null,
        maps: `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`,
      },
    };
  }));
  results.sort((a, b) => Number(a.inCrm) - Number(b.inCrm) || b.score - a.score);
  return NextResponse.json({ ok: true, capabilities: capabilities(), count: results.length, results });
}
