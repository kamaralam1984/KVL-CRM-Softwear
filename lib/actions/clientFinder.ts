"use server";
// Automation ▸ Client Finder — read/save the daily client-finding job's settings and show its
// run history. RBAC: resource "automation" (read to view, update to change).

import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/security/requireAction";
import { encryptionAvailable } from "@/lib/security/secretBox";
import {
  loadClientFinder, saveClientFinder, maskClientFinder, validateClientFinder,
  allSearches, todaysSearches, rotationDays, type ClientFinderConfig,
} from "@/lib/leadgen/clientFinder";

export type ClientFinderRun = {
  id: number; ranAt: string; trigger: string; queries: string[];
  sourced: number; saved: number; outreach: number; error: string;
};

export type ClientFinderSnapshot = {
  config: ClientFinderConfig;
  savedAt: string | null;
  emailReady: boolean;
  canStoreSecrets: boolean;
  totalSearches: number;
  rotationDays: number;
  todaysSearches: string[];
  runs: ClientFinderRun[];
  leadsFound30d: number;
};

export async function getClientFinder(token?: string): Promise<ClientFinderSnapshot> {
  await requirePermission("automation", "read", token);
  const cfg = await loadClientFinder();
  const { savedAt, ...config } = cfg;
  let runs: ClientFinderRun[] = [];
  let leadsFound30d = 0;
  try {
    const { data } = await getDb()
      .from("leadgen_runs")
      .select("id,ran_at,trigger,queries,sourced,saved,outreach,error")
      .order("ran_at", { ascending: false })
      .limit(30);
    const since = Date.now() - 30 * 86_400_000;
    runs = (data ?? []).map((r) => ({
      id: Number(r.id), ranAt: String(r.ran_at), trigger: String(r.trigger ?? ""),
      queries: Array.isArray(r.queries) ? (r.queries as string[]) : [],
      sourced: Number(r.sourced) || 0, saved: Number(r.saved) || 0, outreach: Number(r.outreach) || 0,
      error: String(r.error ?? ""),
    }));
    leadsFound30d = runs.filter((r) => new Date(r.ranAt).getTime() >= since).reduce((n, r) => n + r.saved, 0);
  } catch (err) {
    console.error("[client-finder] run history failed:", err);
  }
  const searches = allSearches(config);
  return {
    config: maskClientFinder(config),
    savedAt,
    emailReady: Boolean(config.email.resendApiKey && config.email.fromEmail),
    canStoreSecrets: encryptionAvailable(),
    totalSearches: searches.length,
    rotationDays: rotationDays(config),
    todaysSearches: todaysSearches(searches, config.searchesPerRun),
    runs: runs.slice(0, 14),
    leadsFound30d,
  };
}

export async function saveClientFinderSettings(
  input: unknown,
  token?: string,
): Promise<{ ok: true } | { ok: false; error: string; errors?: Record<string, string> }> {
  await requirePermission("automation", "update", token);
  const v = validateClientFinder(input);
  if (!v.ok) return { ok: false, error: "Please fix the highlighted fields.", errors: v.errors };
  const r = await saveClientFinder(v.value);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "Could not save." };
}
