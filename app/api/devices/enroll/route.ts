// POST /api/devices/enroll — the Maxness Device Agent exchanges a one-time 8-digit enrolment code (created by an
// admin in the dashboard) for a long-lived device token. Public endpoint called by the phone, so it is rate-limited
// by IP and leaks nothing: a bad or expired code just returns 401.
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/security/rateLimit";
import { clientIp } from "@/app/api/analytics/shared";
import { enrollDevice } from "@/lib/devices/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!rateLimit(`devices:enroll:${clientIp(req)}`, 10, 60_000).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const code = String(body.code ?? "").replace(/\D/g, "");
  const result = await enrollDevice(code, {
    model: String(body.model ?? ""), android: String(body.android ?? ""), agentVersion: String(body.agentVersion ?? ""),
  });
  if (!result) return NextResponse.json({ error: "invalid_code" }, { status: 401 });
  return NextResponse.json({ ok: true, deviceId: result.deviceId, name: result.name, token: result.token });
}
