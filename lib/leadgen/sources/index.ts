// Source registry. Maps each LeadSource to its fetch function and runs the
// enabled sources against the given queries, returning one merged RawLead[].

import type { LeadSource, RawLead } from "../types";
import { fetchGoogleMapsLeads } from "./googleMaps";
import { fetchApolloLeads } from "./apollo";
import { fetchHunterLeads } from "./hunter";
import { fetchWebFormLeads } from "./webForm";
import { fetchScrapeLeads } from "./scrape";
// Phase 1 — expanded Lead Intelligence sources
import { fetchLinkedinLeads } from "./linkedin";
import { fetchCrunchbaseLeads } from "./crunchbase";
import { fetchGoodfirmsLeads } from "./goodfirms";
import { fetchClutchLeads } from "./clutch";
import { fetchIndiamartLeads } from "./indiamart";
import { fetchTradeindiaLeads } from "./tradeindia";
import { fetchStartupIndiaLeads } from "./startupIndia";
import { fetchMcaLeads } from "./mca";
import { fetchGoogleSearchLeads } from "./googleSearch";
import { fetchGoogleNewsLeads } from "./googleNews";
import { fetchCompanyWebsiteLeads } from "./companyWebsite";
import { fetchFormSubmissionLeads } from "./formSubmission";
import { fetchWebinarRegistrationLeads } from "./webinarRegistration";
import { fetchOpenStreetMapLeads } from "./openStreetMap";

export type SourceFn = (query: string, limit: number) => Promise<RawLead[]>;

// Registry is Partial so sources can be added incrementally without breaking
// the build. fetchFromSources already skips any source with no adapter.
export const SOURCES: Partial<Record<LeadSource, SourceFn>> = {
  google_maps: fetchGoogleMapsLeads,
  apollo: fetchApolloLeads,
  hunter: fetchHunterLeads,
  web_form: fetchWebFormLeads,
  scrape: fetchScrapeLeads,
  linkedin: fetchLinkedinLeads,
  crunchbase: fetchCrunchbaseLeads,
  goodfirms: fetchGoodfirmsLeads,
  clutch: fetchClutchLeads,
  indiamart: fetchIndiamartLeads,
  tradeindia: fetchTradeindiaLeads,
  startup_india: fetchStartupIndiaLeads,
  mca: fetchMcaLeads,
  google_search: fetchGoogleSearchLeads,
  google_news: fetchGoogleNewsLeads,
  company_website: fetchCompanyWebsiteLeads,
  form_submission: fetchFormSubmissionLeads,
  webinar_registration: fetchWebinarRegistrationLeads,
  openstreetmap: fetchOpenStreetMapLeads, // free, no key
};

// Import-based sources (csv_import, manual_import, api_import) are handled by
// lib/leadgen/import/* — they parse payloads rather than fetch by query, so
// they are intentionally not part of this query-driven registry.

// A per-source instruction: which source, and what queries to run through it.
export type SourcePlan = { source: LeadSource; queries: string[] };

export async function fetchFromSources(
  plans: SourcePlan[],
  perQueryLimit = 20,
): Promise<RawLead[]> {
  const jobs: (() => Promise<RawLead[]>)[] = [];
  for (const plan of plans) {
    const fn = SOURCES[plan.source];
    if (!fn) continue;
    // web_form ignores queries — pull once.
    const queries = plan.queries.length ? plan.queries : [""];
    for (const q of queries) jobs.push(() => safe(fn, q, perQueryLimit));
  }
  // A few at a time: the free map servers (Overpass/Nominatim) throttle or ban an IP that
  // fires many searches at once, and the daily Client Finder run can carry 20–30 of them.
  const out: RawLead[][] = new Array(jobs.length);
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); } };
  await Promise.all(Array.from({ length: Math.min(SOURCE_CONCURRENCY, jobs.length) }, worker));
  return out.flat();
}

const SOURCE_CONCURRENCY = 3;

async function safe(fn: SourceFn, q: string, limit: number): Promise<RawLead[]> {
  try {
    return await fn(q, limit);
  } catch (e) {
    console.error("[leadgen] source failed:", e);
    return [];
  }
}
