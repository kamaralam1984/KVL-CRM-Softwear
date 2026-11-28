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
// Targeting is configured per deployment (see .env.example):
//   LEADGEN_QUERIES            "hospitals in Patna|schools in Patna|restaurants in Patna"
//   LEADGEN_IDEAL_CUSTOMER     plain-language description used by the AI scorer
//   LEADGEN_OUTREACH_CHANNELS  "email,call" (any of email, whatsapp, sms, call)
//   LEADGEN_DAILY_TARGET       10

import { NextRequest, NextResponse } from "next/server";
import { runLeadGenPipeline, type PipelineConfig } from "@/lib/leadgen/pipeline";
import type { OutreachChannel } from "@/lib/leadgen/outreach/types";
import { requireAuth } from "@/lib/security/session";
import { can } from "@/lib/security/rbac";
import { defaultSender } from "@/lib/leadgen/sender";

// AI scoring + sourcing can take a while — give it room (Vercel caps this).
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const ALL_CHANNELS: OutreachChannel[] = ["email", "whatsapp", "sms", "call"];

function listEnv(name: string, sep: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  const items = raw.split(sep).map((v) => v.trim()).filter(Boolean);
  return items.length ? items : fallback;
}

/**
 * Today's slice of the configured searches. Running every query daily would exceed the
 * 60 s limit (and the free map servers' fair use), so each day takes the next few in
 * rotation — all categories are covered every few days.
 */
function todaysQueries(all: string[]): string[] {
  const perRun = Math.min(all.length, Math.max(1, Number(process.env.LEADGEN_QUERIES_PER_RUN) || 3));
  const day = Math.floor(Date.now() / 86_400_000);
  const start = (day * perRun) % all.length;
  return Array.from({ length: perRun }, (_, i) => all[(start + i) % all.length]);
}

function defaults(): PipelineConfig {
  // Automatic WhatsApp/SMS to people who never contacted you risks number bans and
  // anti-spam rules, so by default only email (with unsubscribe) and call tasks run.
  const channels = listEnv("LEADGEN_OUTREACH_CHANNELS", ",", ["email", "call"])
    .filter((c): c is OutreachChannel => (ALL_CHANNELS as string[]).includes(c));
  return {
    // Multi-source: mix inbound (best), local businesses, and B2B.
    sources: [
      { source: "web_form", queries: [] }, // inbound form leads (highest quality)
      { source: "form_submission", queries: [] }, // Phase 43 — inbound forms/surveys/quizzes
      { source: "webinar_registration", queries: [] }, // Phase 45 — inbound webinar registrants
      // Paid Google Maps when a key is set (most complete phone numbers); otherwise the free
      // OpenStreetMap search — real, publicly listed businesses, no key or billing needed.
      {
        source: process.env.GOOGLE_MAPS_API_KEY ? "google_maps" : "openstreetmap",
        queries: todaysQueries(listEnv("LEADGEN_QUERIES", "|", ["shops in Patna"])),
      },
      ...(process.env.APOLLO_API_KEY ? [{ source: "apollo" as const, queries: ["small business owner"] }] : []),
    ],
    idealCustomer:
      process.env.LEADGEN_IDEAL_CUSTOMER ??
      "Small-to-medium local businesses that would benefit from a CRM: have a website or online presence, 5-50 employees, actively serving customers.",
    dailyTarget: Math.min(100, Math.max(1, Number(process.env.LEADGEN_DAILY_TARGET) || 10)),
    outreach: {
      channels,
      sender: defaultSender(),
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

  const base = defaults();
  let config: PipelineConfig;
  if (isCron || devOpen) {
    config = { ...base, ...(body as Partial<PipelineConfig>) };
  } else {
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : undefined;
    const session = await requireAuth(token);
    if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    if (!can(session.role, "leads", "create")) {
      return NextResponse.json({ ok: false, error: "Your role can't generate leads." }, { status: 403 });
    }
    const queries = cleanQueries(body.queries);
    config = {
      ...base,
      sources: queries
        ? base.sources?.map((s) => (s.source === "google_maps" ? { ...s, queries } : s))
        : base.sources,
      // A click only queues call tasks; automatic messages run from the scheduled job.
      outreach: base.outreach ? { ...base.outreach, channels: ["call"] } : undefined,
    };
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

// Allow a quick manual GET trigger in the browser during development.
export async function GET(req: NextRequest) {
  return POST(req);
}
