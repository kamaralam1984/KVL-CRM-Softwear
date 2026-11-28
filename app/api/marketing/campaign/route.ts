// POST /api/marketing/campaign — Marketing Automation engine endpoint.
//
// Body:
//   { "action": "launch", ...campaignFields }   → launch one campaign, returns CampaignResult
//   { "action": "analytics", "campaigns": [...] } → roll CampaignResult[] into portfolio totals
//
// Auth (lib/security/apiGuard.ts): a matching shared secret, or a signed-in user with permission:
//   header:  Authorization: Bearer <MARKETING_CRON_SECRET | CRON_SECRET>

import { NextRequest, NextResponse } from "next/server";
import { launchCampaign, analyzeCampaigns } from "@/lib/marketing";
import type { CampaignResult, LaunchCampaignInput } from "@/lib/marketing/types";
import { guardApiRequest } from "@/lib/security/apiGuard";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function checkAuth(req: NextRequest): Promise<NextResponse | null> {
  const g = await guardApiRequest(req, { secrets: ["MARKETING_CRON_SECRET", "CRON_SECRET"], resource: "marketing", action: "create" });
  return g.ok ? null : g.response;
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  let body: Record<string, unknown> | undefined;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "invalid or missing JSON body" },
      { status: 400 },
    );
  }

  const action = body?.action;

  if (action === "launch") {
    const { action: _ignored, ...input } = body;
    if (typeof input.name !== "string" || typeof input.channel !== "string") {
      return NextResponse.json(
        { error: "launch requires 'name' and 'channel'" },
        { status: 400 },
      );
    }
    try {
      const result = await launchCampaign(input as LaunchCampaignInput);
      return NextResponse.json(result);
    } catch (err) {
      // launchCampaign never throws, but guard so we always return JSON.
      console.error("[marketing] launch route error:", err);
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "launch failed" },
        { status: 500 },
      );
    }
  }

  if (action === "analytics") {
    const campaigns = body?.campaigns;
    if (!Array.isArray(campaigns)) {
      return NextResponse.json(
        { error: "analytics requires 'campaigns' array of CampaignResult" },
        { status: 400 },
      );
    }
    try {
      const analysis = analyzeCampaigns(campaigns as CampaignResult[]);
      return NextResponse.json(analysis);
    } catch (err) {
      console.error("[marketing] analytics route error:", err);
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "analytics failed" },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    { error: "unknown action; expected 'launch' or 'analytics'" },
    { status: 400 },
  );
}
