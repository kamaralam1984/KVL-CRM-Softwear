// GET /api/executive/metrics — Executive Dashboard metrics snapshot (Phase 10).
//
// Returns an ExecutiveMetrics JSON payload computed from live CRM data (with
// seed fallback in demo mode). getExecutiveMetrics() never throws, so this
// route always responds with JSON.
//
// Auth (lib/security/apiGuard.ts): a matching shared secret, or a signed-in user with permission:
//   header:  Authorization: Bearer <EXECUTIVE_METRICS_SECRET | CRON_SECRET>

import { NextRequest, NextResponse } from "next/server";
import { getExecutiveMetrics } from "@/lib/executive";
import { guardApiRequest } from "@/lib/security/apiGuard";

// Gathers from several data sources; give it room.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function checkAuth(req: NextRequest): Promise<NextResponse | null> {
  const g = await guardApiRequest(req, { secrets: ["EXECUTIVE_METRICS_SECRET", "CRON_SECRET"], resource: "reports", action: "read" });
  return g.ok ? null : g.response;
}

export async function GET(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  try {
    const metrics = await getExecutiveMetrics();
    return NextResponse.json(metrics);
  } catch (err) {
    // getExecutiveMetrics never throws, but guard anyway so we always return JSON.
    console.error("[executive] metrics route error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "metrics failed" },
      { status: 500 },
    );
  }
}
