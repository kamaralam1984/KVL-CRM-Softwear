// POST /api/leadgen/run — triggers the lead-generation pipeline.
//
// Who may call it:
//   • the cron job — header `Authorization: Bearer <LEADGEN_CRON_SECRET | CRON_SECRET>`;
//     may override any setting in the JSON body.
//   • a signed-in user allowed to create leads (the dashboard's "Generate Leads" button) —
//     `Authorization: Bearer <session token>`; may only pick search queries, and outreach
//     is limited to creating call tasks (no automatic messages sent from a click).
//   • anyone, ONLY in local development when no cron secret is configured.
//
// Targeting is configured in the CRM — Automation ▸ Client Finder (lib/leadgen/clientFinder.ts):
// areas × business types, ICP, daily target, channels, sender and email provider. Anything not
// saved there falls back to the .env variables (LEADGEN_QUERIES, LEADGEN_IDEAL_CUSTOMER,
// LEADGEN_OUTREACH_CHANNELS, LEADGEN_DAILY_TARGET, OUTREACH_*), so older deployments still work.
//
// The scheduled job posts {"scheduled": true}: it does nothing while Client Finder is switched off.

import { NextRequest, NextResponse } from "next/server";
import { runLeadGenPipeline, type PipelineConfig } from "@/lib/leadgen/pipeline";
import { requireAuth } from "@/lib/security/session";
import { can } from "@/lib/security/rbac";
import { loadClientFinder, allSearches, todaysSearches } from "@/lib/leadgen/clientFinder";
import { getDb } from "@/lib/db";

// AI scoring + sourcing can take a while — give it room (Vercel caps this).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function defaults(): Promise<{ config: PipelineConfig; enabled: boolean }> {
  const cf = await loadClientFinder();
  return {
    enabled: cf.enabled,
    config: {
      // Multi-source: mix inbound (best), local businesses, and B2B.
      sources: [
        { source: "web_form", queries: [] }, // inbound form leads (highest quality)
        { source: "form_submission", queries: [] }, // Phase 43 — inbound forms/surveys/quizzes
        { source: "webinar_registration", queries: [] }, // Phase 45 — inbound webinar registrants
        // Paid Google Maps when a key is set (most complete phone numbers); otherwise the free
        // OpenStreetMap search — real, publicly listed businesses, no key or billing needed.
        {
          source: process.env.GOOGLE_MAPS_API_KEY ? "google_maps" : "openstreetmap",
          queries: todaysSearches(allSearches(cf), cf.searchesPerRun),
        },
        ...(process.env.APOLLO_API_KEY ? [{ source: "apollo" as const, queries: ["small business owner"] }] : []),
      ],
      idealCustomer: cf.idealCustomer,
      dailyTarget: cf.dailyTarget,
      outreach: { channels: cf.channels, sender: cf.sender, whatsappLimit: cf.whatsappPerDay },
    },
  };
}

/** Up to 5 short search queries from an untrusted body, or undefined. */
function cleanQueries(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const q = v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 100)).filter(Boolean).slice(0, 5);
  return q.length ? q : undefined;
}

export async function POST(req: NextRequest) {
  const secret = process.env.LEADGEN_CRON_SECRET ?? process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const isCron = Boolean(secret) && auth === `Bearer ${secret}`;
  const devOpen = !secret && process.env.NODE_ENV !== "production";

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    // no body → use defaults
  }

  const { config: base, enabled } = await defaults();
  let config: PipelineConfig;
  if (isCron || devOpen) {
    // A scheduler calls with {"scheduled": true} (VPS crontab) or by GET (vercel.json crons).
    const scheduled = body.scheduled === true || req.method === "GET";
    if (scheduled && !enabled) {
      return NextResponse.json({ ok: true, skipped: "Client Finder is switched off" });
    }
    // Once per day, however many schedulers point here — a second run would message the
    // same day's businesses again.
    if (scheduled && (await ranToday())) {
      return NextResponse.json({ ok: true, skipped: "Already ran today" });
    }
    const { scheduled: _s, background: _bg, ...overrides } = body;
    void _s; void _bg;
    config = { ...base, ...(overrides as Partial<PipelineConfig>), trigger: scheduled ? "daily" : "cron" };
  } else {
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : undefined;
    const session = await requireAuth(token);
    if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    if (!can(session.role, "leads", "create")) {
      return NextResponse.json({ ok: false, error: "Your role can't generate leads." }, { status: 403 });
    }
    const queries = cleanQueries(body.queries);
    // "Run now" in Automation ▸ Client Finder: whoever may change the automation settings may
    // also run them in full (same channels the daily job uses). Any other click only queues
    // call tasks; automatic messages are otherwise left to the scheduled job.
    const full = body.outreach === "configured" && can(session.role, "automation", "update");
    config = {
      ...base,
      sources: queries
        ? base.sources?.map((s) => (s.source === "google_maps" || s.source === "openstreetmap" ? { ...s, queries } : s))
        : base.sources,
      outreach: base.outreach ? { ...base.outreach, channels: full ? base.outreach.channels : ["call"] } : undefined,
      trigger: full ? "manual" : "button",
    };
  }

  // "Run now" from the CRM can take several minutes (many searches + website checks) — longer
  // than the reverse proxy keeps a request open. With {"background": true} the run continues on
  // the server and its result lands in the run history (Automation ▸ Client Finder).
  if (body.background === true && process.env.VERCEL !== "1") {
    runLeadGenPipeline(config).catch((err) => console.error("[leadgen] background run failed:", err));
    return NextResponse.json({ ok: true, started: true }, { status: 202 });
  }

  try {
    const result = await runLeadGenPipeline(config);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[leadgen] pipeline error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "pipeline failed" },
      { status: 500 },
    );
  }
}

/** Whether a scheduled ("daily") run has already been logged today (UTC). Fails open to false. */
async function ranToday(): Promise<boolean> {
  try {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const { data } = await getDb()
      .from("leadgen_runs")
      .select("id")
      .eq("trigger", "daily")
      .gte("ran_at", start.toISOString())
      .limit(1);
    return (data ?? []).length > 0;
  } catch {
    return false;
  }
}

// GET: Vercel cron (scheduled) or a quick manual trigger in local development.
export async function GET(req: NextRequest) {
  return POST(req);
}
