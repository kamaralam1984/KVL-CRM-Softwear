// POST /api/devices/sync — the agent's heartbeat (~every 2 min): phone state + a batch of events + command results.
// Authenticated by the device token (Bearer kvd_…). Returns the commands the admin queued for this phone.
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/security/rateLimit";
import { clientIp } from "@/app/api/analytics/shared";
import { deviceForToken, syncDevice } from "@/lib/devices/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!rateLimit(`devices:sync:${clientIp(req)}`, 120, 60_000).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const dev = await deviceForToken(req.headers.get("authorization"));
  if (!dev) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const { commands, accepted } = await syncDevice(dev, body);
    return NextResponse.json({ ok: true, accepted, commands });
  } catch (err) {
    console.error("[devices] sync failed:", err);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
