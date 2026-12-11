// GET /api/devices/export?deviceId=<uuid>&kind=calls|messages|whatsapp|locations|all — admin CSV download of a
// phone's collected data. Admin session only (settings:admin), like /api/devices/file. WhatsApp = notification
// rows from com.whatsapp. Formula-leading cells are escaped in buildCsv (CSV-injection safe).
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { assertCan } from "@/lib/security/requireAction";
import { buildCsv, kindsFor, type ExportKind, type ExportRow } from "@/lib/devices/export";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;
const KINDS: ExportKind[] = ["calls", "messages", "whatsapp", "locations", "all"];

export async function GET(req: NextRequest) {
  if (!(await assertCan(undefined, "settings", "admin"))) return new NextResponse("Unauthorized", { status: 401 });
  const deviceId = req.nextUrl.searchParams.get("deviceId") ?? "";
  const kind = (req.nextUrl.searchParams.get("kind") ?? "all") as ExportKind;
  if (!UUID.test(deviceId) || !KINDS.includes(kind)) return new NextResponse("Bad request", { status: 400 });

  const eventKinds = kindsFor(kind);
  const { rows } = await getDb().sql<{ kind: string; at: string; data: Record<string, unknown> }>(
    "select kind, at::text as at, data from device_events where device_id = $1 and kind = any($2::text[]) order by at desc limit 50000",
    [deviceId, eventKinds]);
  // WhatsApp export: keep only WhatsApp notifications.
  const filtered: ExportRow[] = (kind === "whatsapp"
    ? rows.filter((r) => String(r.data?.app ?? "").includes("whatsapp"))
    : rows
  ).map((r) => ({ kind: r.kind, at: r.at, data: r.data ?? {} }));

  const csv = buildCsv(kind, filtered);
  const name = `device-${deviceId.slice(0, 8)}-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
