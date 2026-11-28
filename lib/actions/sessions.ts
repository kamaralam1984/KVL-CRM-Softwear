"use server";
// Phase 17 — Lead Intelligence & Acquisition Engine, Wave 6b (Attribution + Landing Pages + Lead Journey)
import { getDb } from "@/lib/db";
import type { VisitorSession } from "@/lib/tracking/types";
import { requirePermission } from "@/lib/security/requireAction";

// Wave 10 — siteId is optional: omitted means "every site" (today's exact behavior).
export async function getVisitorSessions(siteId?: string): Promise<VisitorSession[]> {
  await requirePermission("leads", "read");
  const db = getDb();
  let query = db.from("visitor_sessions").select("*").order("started_at", { ascending: false }).limit(500);
  if (siteId) query = query.eq("site_id", siteId);
  const { data, error } = await query;

  if (error || !data) return [];
  return data as VisitorSession[];
}
