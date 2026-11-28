// POST /api/ai/business-card — AI Business-Card Scanner (Phase 32).
//
// Body: { "image": "<base64>", "mediaType"?: "image/jpeg"|"image/png"|"image/webp" }
// Returns: { "ok": boolean, "card"?: ScannedCard }
//
// Auth (lib/security/apiGuard.ts): shared secret, or a signed-in user allowed to create leads.

import { NextRequest, NextResponse } from "next/server";
import { scanBusinessCard } from "@/lib/ai/businessCardScan";
import { guardApiRequest } from "@/lib/security/apiGuard";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

async function checkAuth(req: NextRequest): Promise<NextResponse | null> {
  const g = await guardApiRequest(req, { secrets: ["ASSISTANT_API_SECRET", "CRON_SECRET"], resource: "leads", action: "create" });
  return g.ok ? null : g.response;
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const b = (body ?? {}) as { image?: string; mediaType?: "image/jpeg" | "image/png" | "image/webp" };
  if (!b.image) {
    return NextResponse.json({ ok: false, error: "missing_image" }, { status: 400 });
  }

  const card = await scanBusinessCard(b.image, b.mediaType ?? "image/jpeg");
  if (!card) {
    return NextResponse.json({ ok: false, error: "scan_failed_or_not_configured" }, { status: 200 });
  }
  return NextResponse.json({ ok: true, card });
}
