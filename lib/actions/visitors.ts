"use server";
// Phase 17 — Lead Intelligence & Acquisition Engine, Wave 1 (Foundation)
import { getDb } from "@/lib/db";
import type { Visitor } from "@/lib/tracking/types";
import { requirePermission } from "@/lib/security/requireAction";

// Wave 10 — siteId is optional: omitted means "every site" (today's exact
// behavior), matching how the dashboard defaults to an "All Sites" view.
export async function getVisitors(siteId?: string): Promise<Visitor[]> {
  await requirePermission("leads", "read");
  const db = getDb();
  let query = db.from("visitors").select("*").order("last_seen_at", { ascending: false }).limit(200);
  if (siteId) query = query.eq("site_id", siteId);
  const { data, error } = await query;

  if (error || !data) return [];
  return data as Visitor[];
}
