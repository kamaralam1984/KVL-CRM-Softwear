"use server";
// Saves businesses picked on the Business Search screen into the CRM — with everything
// we learned about them — and queues a call task (script + click-to-WhatsApp link) for
// each. Also exposes the day-by-day history of automatic lead-generation runs.

import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/security/requireAction";
import { statusFromScore } from "@/lib/leadgen/score";

export type SearchResultInput = {
  name: string;
  category: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  source: string;
  score: number;
  needs: string[];
  offers: string[];
  pitch: string;
  call_script: string;
  links: { whatsapp: string | null; call: string | null; maps: string };
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strArr = (v: unknown, n: number, max: number) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, n).map((x) => x.slice(0, max)) : [];
const safeUrl = (v: unknown) => {
  const s = str(v, 2000);
  return /^(https:\/\/|tel:)/.test(s) ? s : "";
};

export async function saveSearchedLeads(items: SearchResultInput[]): Promise<{ saved: number; skipped: number; error?: string }> {
  await requirePermission("leads", "create");
  if (!Array.isArray(items) || items.length === 0) return { saved: 0, skipped: 0 };
  const db = getDb();

  const { data: existing } = await db.from("leads").select("company, phone, email");
  const known = new Set<string>();
  for (const r of existing ?? []) for (const v of [r.company, r.phone, r.email]) if (v) known.add(String(v).toLowerCase());

  let saved = 0;
  let skipped = 0;
  for (const raw of items.slice(0, 100)) {
    const name = str(raw?.name, 200);
    if (!name) { skipped++; continue; }
    const phone = str(raw.phone, 40);
    const email = str(raw.email, 254);
    if ([name, phone, email].some((v) => v && known.has(v.toLowerCase()))) { skipped++; continue; }

    const category = str(raw.category, 80);
    const needs = strArr(raw.needs, 8, 120);
    const offers = strArr(raw.offers, 8, 160);
    const score = Math.min(99, Math.max(0, Math.round(Number(raw.score) || 50)));
    const notes = [
      `Type: ${category || "Business"}`,
      `Gaps: ${needs.length ? needs.join("; ") : "none found"}`,
      `Suggested offers: ${offers.join("; ")}`,
      `Pitch: ${str(raw.pitch, 500)}`,
    ].join("\n");

    const { error } = await db.from("leads").insert({
      name,
      company: name,
      email,
      phone,
      score,
      status: statusFromScore(score),
      stage: "Discovery",
      value: 15000,
      owner: "Unassigned",
      avatar: name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
      last_contact: "never",
      tags: [category || "Business", ...(str(raw.website, 500) ? [] : ["No website"]), "Business Search"],
      source: str(raw.source, 40) || "openstreetmap",
      website: str(raw.website, 500),
      address: str(raw.address, 300),
      category,
      notes,
    });
    if (error) return { saved, skipped, error: error.message };
    known.add(name.toLowerCase());
    saved++;

    const wa = safeUrl(raw.links?.whatsapp);
    await db.from("tasks").insert({
      title: phone ? `Call ${name} (${phone})` : `Find phone & contact ${name}`,
      priority: score >= 80 ? "high" : "medium",
      due: "Today",
      assignee: "Unassigned",
      status: "pending",
      tags: ["Call", "Lead", "Business Search"],
      company: name,
      notes: [
        str(raw.call_script, 2000),
        phone ? `Call: tel:${phone.replace(/\s/g, "")}` : `Find the phone number: ${safeUrl(raw.links?.maps)}`,
        wa ? `WhatsApp (pre-written, press send): ${wa}` : "",
      ].filter(Boolean).join("\n"),
    });
  }
  return { saved, skipped };
}

export type LeadgenRun = { ran_at: string; source: string; queries: string[]; sourced: number; saved: number; skipped_mock: number; outreach: number };

export async function getLeadgenRuns(limit = 14): Promise<LeadgenRun[]> {
  await requirePermission("leads", "read");
  const { data } = await getDb()
    .from("leadgen_runs")
    .select("ran_at, source, queries, sourced, saved, skipped_mock, outreach")
    .order("ran_at", { ascending: false })
    .limit(Math.min(60, Math.max(1, limit)));
  return (data ?? []) as LeadgenRun[];
}
