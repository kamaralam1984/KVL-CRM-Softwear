// POST /api/scoring/score — enhanced AI lead scoring (Phase 4).
// Body: { lead, opportunity?, idealCustomer? } or { leads: ScoreInput[] }.
import { NextRequest, NextResponse } from "next/server";
import { scoreLead, scoreLeads } from "@/lib/scoring";
import type { ScoreInput } from "@/lib/scoring/types";
import { guardApiRequest } from "@/lib/security/apiGuard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function authorized(req: NextRequest): Promise<boolean> {
  return (await guardApiRequest(req, { secrets: ["LEADGEN_CRON_SECRET", "CRON_SECRET"], resource: "leads", action: "update" })).ok;
}

export async function POST(req: NextRequest) {
  if (!(await authorized(req))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const b = body as { lead?: ScoreInput["lead"]; leads?: ScoreInput[]; opportunity?: ScoreInput["opportunity"]; idealCustomer?: string };
  try {
    if (Array.isArray(b.leads)) {
      const scores = await scoreLeads(b.leads);
      return NextResponse.json({ ok: true, scores });
    }
    if (b.lead) {
      const score = await scoreLead({ lead: b.lead, opportunity: b.opportunity, idealCustomer: b.idealCustomer });
      return NextResponse.json({ ok: true, score });
    }
    return NextResponse.json({ error: "provide `lead` or `leads`" }, { status: 400 });
  } catch (err) {
    console.error("[scoring] route error:", err);
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "scoring failed" }, { status: 500 });
  }
}
