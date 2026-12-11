// POST /api/devices/upload — a call recording (the phone's own recorder file) or one screen frame, from the agent.
// Multipart: fields kind, at, key, (filename); file part `file`. Authenticated by the device token.
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/security/rateLimit";
import { clientIp } from "@/app/api/analytics/shared";
import { deviceForToken, saveDeviceFile } from "@/lib/devices/store";
import { MAX_RECORDING_BYTES, MAX_SCREEN_BYTES } from "@/lib/devices/core";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!rateLimit(`devices:upload:${clientIp(req)}`, 60, 60_000).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const dev = await deviceForToken(req.headers.get("authorization"));
  if (!dev) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const kind = String(form?.get("kind") ?? "");
  if (!form || !(file instanceof File) || (kind !== "recording" && kind !== "screen")) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const limit = kind === "recording" ? MAX_RECORDING_BYTES : MAX_SCREEN_BYTES;
  if (file.size === 0 || file.size > limit) return NextResponse.json({ error: "too_large" }, { status: 413 });

  const atMs = Number(form.get("at"));
  const at = Number.isFinite(atMs) && atMs > 0 ? new Date(atMs) : new Date();
  const data = Buffer.from(await file.arrayBuffer());
  const ok = await saveDeviceFile(dev, {
    kind, at, dedupe: String(form.get("key") ?? `${kind}:${at.getTime()}`),
    mime: file.type || (kind === "screen" ? "image/jpeg" : "application/octet-stream"),
    filename: String(form.get("filename") ?? file.name ?? ""), data,
  });
  if (!ok) return NextResponse.json({ error: "server_error" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
