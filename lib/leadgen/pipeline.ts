"use server";
// The daily lead-generation pipeline.
//
//   source(s) → dedupe (against DB + within batch) → AI score → top N → save
//
// Designed to be called by a cron job once a day, or manually from the API
// route / dashboard button. Returns a summary of what happened.

import { getDb } from "@/lib/db";
import { fetchFromSources, type SourcePlan } from "./sources";
import { scoreLeads, statusFromScore } from "./score";
import { analyzeBusiness, insightNotes } from "./insights";
import { runOutreach } from "./outreach";
import type { OutreachConfig, OutreachResult } from "./outreach/types";
import type { RawLead, ScoredLead } from "./types";
import { requirePermission } from "@/lib/security/requireAction";

export type PipelineConfig = {
  // Legacy: plain queries run through Google Maps only.
  queries?: string[];       // e.g. ["dentists in Delhi", "gyms in Mumbai"]
  // Preferred: run specific sources with their own queries.
  sources?: SourcePlan[];   // e.g. [{source:"apollo", queries:["saas founder"]}]
  idealCustomer: string;    // ICP description for AI scoring
  dailyTarget?: number;     // how many leads to keep (default 10)
  outreach?: OutreachConfig; // if set, auto-reach out to the saved leads
  trigger?: string;          // shown in the run history: "daily", "manual", …
};

export type PipelineResult = {
  sourced: number;
  afterDedupe: number;
  saved: number;
  leads: ScoredLead[];
  usedMockData: boolean;
  /** Sample (mock) leads discarded because their source has no API key configured. */
  skippedMock: number;
  outreach?: OutreachResult[];
};

export async function runLeadGenPipeline(
  config: PipelineConfig,
): Promise<PipelineResult> {
  await requirePermission("leads", "create");
  const target = config.dailyTarget ?? 10;

  // Build the source plan. Prefer explicit `sources`; else fall back to the
  // legacy `queries` (Google Maps only).
  const plans: SourcePlan[] =
    config.sources && config.sources.length > 0
      ? config.sources
      : [{ source: "google_maps", queries: config.queries ?? [] }];

  // 1. SOURCE — run every enabled source, merged into one list.
  const allSourced: RawLead[] = await fetchFromSources(plans, 20);

  // Every source falls back to invented sample businesses (sourceId prefixed "mock-") when
  // its API key is missing/invalid. Those must never reach the CRM: they'd sit among real
  // leads and get emailed / called. Drop them here and report that a source isn't configured.
  const isMock = (l: RawLead) => Boolean(l.sourceId?.startsWith("mock-"));
  const skippedMock = allSourced.filter(isMock).length;
  const usedMockData = skippedMock > 0;
  const sourced = allSourced.filter((l) => !isMock(l));

  // 2. DEDUPE — within the batch (by email/phone) and against existing leads.
  const existing = await existingContactKeys();
  const seen = new Set<string>();
  const fresh = sourced.filter((l) => {
    const key = (l.email || l.phone || l.company).toLowerCase();
    if (seen.has(key) || existing.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 3. UNDERSTAND each business (website? mobile-friendly? what to offer?) — free, no keys.
  const insights = await mapLimit(fresh, 6, (l) => analyzeBusiness(l));
  // Use the contact email a business lists on its own homepage when the source had none,
  // so it can be reached by email (and is skipped again tomorrow by the dedupe above).
  fresh.forEach((l, i) => { if (!l.email && insights[i].site?.email) l.email = insights[i].site!.email; });

  // 4. SCORE (AI if configured, else heuristic) + boost real website/software opportunities,
  //    and carry everything we learned into the CRM record. Keep the best `target`.
  const ranked = (await scoreLeads(fresh, config.idealCustomer)).map((lead, i) => {
    const ins = insights[i];
    const score = Math.min(99, lead.score + ins.scoreBoost);
    return {
      lead: {
        ...lead,
        score,
        status: statusFromScore(score),
        website: fresh[i].website ?? "",
        address: fresh[i].address ?? "",
        category: ins.typeLabel,
        notes: insightNotes(ins),
        tags: [...new Set([...lead.tags, ins.typeLabel, ...(ins.hasWebsite ? [] : ["No website"])])],
      } satisfies ScoredLead,
      insight: ins,
    };
  }).sort((a, b) => b.lead.score - a.lead.score).slice(0, target);
  const scored = ranked.map((r) => r.lead);

  // 5. SAVE to the CRM leads table.
  const saved = await saveLeads(scored);

  // 6. OUTREACH — optionally reach out to every lead that actually made it
  // into the CRM (saveLeads is one batch insert: saved is either 0, meaning
  // none persisted, or scored.length, meaning all of them did).
  let outreach: OutreachResult[] | undefined;
  if (config.outreach && config.outreach.channels.length > 0 && saved > 0) {
    outreach = await runOutreach(scored.slice(0, saved), config.outreach, ranked.slice(0, saved).map((r) => r.insight));
  }

  await logRun({
    trigger: config.trigger ?? "pipeline",
    source: plans.map((p) => p.source).join(","),
    queries: plans.flatMap((p) => p.queries),
    sourced: sourced.length,
    saved,
    skipped_mock: skippedMock,
    outreach: outreach?.length ?? 0,
  });

  return {
    sourced: sourced.length,
    afterDedupe: fresh.length,
    saved,
    leads: scored,
    usedMockData,
    skippedMock,
    outreach,
  };
}

async function existingContactKeys(): Promise<Set<string>> {
  const db = getDb();
  const { data } = await db.from("leads").select("email, phone, company");
  const set = new Set<string>();
  for (const r of data ?? []) {
    if (r.email) set.add(String(r.email).toLowerCase());
    if (r.phone) set.add(String(r.phone).toLowerCase());
    if (r.company) set.add(String(r.company).toLowerCase());
  }
  return set;
}

async function saveLeads(leads: ScoredLead[]): Promise<number> {
  if (leads.length === 0) return 0;
  const db = getDb();
  // Strip pipeline-only fields the table doesn't have.
  const rows = leads.map(({ source, reason, ...row }) => row);
  const { data, error } = await db.from("leads").insert(rows).select("id");
  if (error) {
    console.error("[leadgen] save failed:", error.message);
    return 0;
  }
  return data?.length ?? 0;
}

/** Runs `fn` over `items` with at most `limit` in flight, preserving order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}


/** Day-by-day history of lead-generation runs (best effort — never fails the run). */
async function logRun(row: { trigger: string; source: string; queries: string[]; sourced: number; saved: number; skipped_mock: number; outreach: number }) {
  try {
    const { error } = await getDb().from("leadgen_runs").insert(row);
    if (error) console.error("[leadgen] run log failed:", error.message);
  } catch (e) {
    console.error("[leadgen] run log error:", e);
  }
}
