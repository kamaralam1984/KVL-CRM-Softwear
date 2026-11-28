// POST /api/analyzer/scan — run the AI Website Analyzer against one URL.
//
// Body:  { "url": "example.com" }  → returns the full WebsiteAnalysis JSON.
// Also supports GET /api/analyzer/scan?url=example.com for quick manual testing.
//
// Auth (lib/security/apiGuard.ts): a matching shared secret, or a signed-in user with permission:
//   header:  Authorization: Bearer <LEADGEN_CRON_SECRET | CRON_SECRET>

import { NextRequest, NextResponse } from "next/server";
import { analyzeWebsite } from "@/lib/analyzer";
import { isSafeWebhookUrl } from "@/lib/security/ssrfGuard";
import { guardApiRequest } from "@/lib/security/apiGuard";

// A full scan fans out to four analyzers (incl. network fetches) — give it room.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function checkAuth(req: NextRequest): Promise<NextResponse | null> {
  const g = await guardApiRequest(req, { secrets: ["LEADGEN_CRON_SECRET", "CRON_SECRET"], resource: "leads", action: "read" });
  return g.ok ? null : g.response;
}

// The analyzer fetches whatever URL it is given, so refuse anything that isn't a public http(s) address
// (localhost / private ranges would let a caller probe the server's own network).
async function rejectUnsafeUrl(raw: string): Promise<NextResponse | null> {
  const full = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
  if (await isSafeWebhookUrl(full)) return null;
  return NextResponse.json({ error: "url must be a public http(s) address" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  let url: string | undefined;
  try {
    const body = await req.json();
    url = typeof body?.url === "string" ? body.url : undefined;
  } catch {
    // no/invalid JSON body → url stays undefined
  }

  if (!url || !url.trim()) {
    return NextResponse.json(
      { error: "missing 'url' in request body" },
      { status: 400 },
    );
  }

  const unsafe = await rejectUnsafeUrl(url);
  if (unsafe) return unsafe;

  try {
    const analysis = await analyzeWebsite(url);
    return NextResponse.json(analysis);
  } catch (err) {
    // analyzeWebsite never throws, but guard anyway so we always return JSON.
    console.error("[analyzer] scan error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "scan failed" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  const url = req.nextUrl.searchParams.get("url");
  if (!url || !url.trim()) {
    return NextResponse.json(
      { error: "missing 'url' query parameter" },
      { status: 400 },
    );
  }

  const unsafe = await rejectUnsafeUrl(url);
  if (unsafe) return unsafe;

  try {
    const analysis = await analyzeWebsite(url);
    return NextResponse.json(analysis);
  } catch (err) {
    console.error("[analyzer] scan error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "scan failed" },
      { status: 500 },
    );
  }
}
