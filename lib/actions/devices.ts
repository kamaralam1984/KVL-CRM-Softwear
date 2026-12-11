"use server";
// Devices dashboard (admins) — company phones running the Maxness Device Agent: enrol, monitor, and control.
// Admins (settings:admin) see and enrol; only a Super Admin can release a phone (settings:admin as well, but the
// release command is additionally gated below). This is staff-device monitoring, not an everyday CRM resource.
import { getDb } from "@/lib/db";
import { assertCan, currentSession } from "@/lib/security/requireAction";
import { sha256, newEnrollCode, ENROLL_CODE_TTL_MS, COMMAND_KINDS, type DeviceCommandKind } from "@/lib/devices/core";

export interface DeviceView {
  id: string; name: string; assignedTo: string; status: string; model: string; android: string; agentVersion: string;
  lastSeenAt: string | null; enrolledAt: string | null; state: Record<string, unknown>; online: boolean;
  pendingCommands: number;
}
export interface DeviceEventView { id: string; kind: string; at: string; data: Record<string, unknown> }
export interface DeviceFileView { id: string; kind: string; at: string; mime: string; filename: string; size: number }

const ONLINE_MS = 5 * 60_000;

async function admin(token?: string) { return assertCan(token, "settings", "admin"); }

/** All phones (newest first), with a quick online flag and pending-command count. */
export async function listDevices(token?: string): Promise<{ allowed: boolean; devices: DeviceView[] }> {
  if (!(await admin(token))) return { allowed: false, devices: [] };
  const { rows } = await getDb().sql<Record<string, unknown>>(
    `select d.id::text, d.name, d.assigned_to, d.status, d.model, d.android, d.agent_version, d.state,
       d.last_seen_at::text as last_seen_at, d.enrolled_at::text as enrolled_at,
       (select count(*) from device_commands c where c.device_id = d.id and c.status in ('pending','sent')) as pending
     from company_devices d where d.status <> 'released' order by d.created_at desc`);
  const now = Date.now();
  return {
    allowed: true,
    devices: rows.map((r) => ({
      id: String(r.id), name: String(r.name), assignedTo: String(r.assigned_to ?? ""), status: String(r.status),
      model: String(r.model ?? ""), android: String(r.android ?? ""), agentVersion: String(r.agent_version ?? ""),
      lastSeenAt: (r.last_seen_at as string) ?? null, enrolledAt: (r.enrolled_at as string) ?? null,
      state: (r.state as Record<string, unknown>) ?? {},
      online: Boolean(r.last_seen_at) && now - new Date(String(r.last_seen_at)).getTime() < ONLINE_MS,
      pendingCommands: Number(r.pending ?? 0),
    })),
  };
}

/** Create a phone row and a one-time enrolment code to type into the agent. Returns the code (shown once). */
export async function createDevice(name: string, assignedTo: string, token?: string): Promise<{ ok: boolean; code?: string; deviceId?: string; error?: string }> {
  if (!(await admin(token))) return { ok: false, error: "forbidden" };
  const clean = name.trim().slice(0, 80);
  if (!clean) return { ok: false, error: "A device name is required" };
  const session = await currentSession(token);
  const code = newEnrollCode();
  const { rows, error } = await getDb().sql<{ id: string }>(
    `insert into company_devices (name, assigned_to, enroll_code_hash, enroll_expires_at, created_by)
     values ($1, $2, $3, now() + ($4 || ' milliseconds')::interval, $5) returning id::text`,
    [clean, assignedTo.trim().slice(0, 80), sha256(code), String(ENROLL_CODE_TTL_MS), session?.userId ?? ""]);
  if (error || !rows[0]) return { ok: false, error: "Could not create the device" };
  return { ok: true, code, deviceId: rows[0].id };
}

/** A fresh enrolment code for a phone not yet connected (the old one expired, or was never used). */
export async function regenEnrollCode(deviceId: string, token?: string): Promise<{ ok: boolean; code?: string; error?: string }> {
  if (!(await admin(token))) return { ok: false, error: "forbidden" };
  const code = newEnrollCode();
  const { rows } = await getDb().sql<{ id: string }>(
    `update company_devices set enroll_code_hash = $2, enroll_expires_at = now() + ($3 || ' milliseconds')::interval
     where id = $1 and status = 'pending' returning id::text`,
    [deviceId, sha256(code), String(ENROLL_CODE_TTL_MS)]);
  if (!rows[0]) return { ok: false, error: "This phone is already connected or was removed" };
  return { ok: true, code };
}

/** Recent events for one phone, optionally filtered by kind. */
export async function deviceEvents(deviceId: string, kind: string | null, limit = 100, token?: string): Promise<DeviceEventView[]> {
  if (!(await admin(token))) return [];
  const lim = Math.min(Math.max(1, limit), 300);
  const { rows } = kind
    ? await getDb().sql<Record<string, unknown>>("select id::text, kind, at::text, data from device_events where device_id = $1 and kind = $2 order by at desc limit $3", [deviceId, kind, lim])
    : await getDb().sql<Record<string, unknown>>("select id::text, kind, at::text, data from device_events where device_id = $1 order by at desc limit $2", [deviceId, lim]);
  return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), at: String(r.at), data: (r.data as Record<string, unknown>) ?? {} }));
}

/** Recordings / screen frames metadata (bytes are served by /api/devices/file). */
export async function deviceFiles(deviceId: string, kind: "recording" | "screen", limit = 50, token?: string): Promise<DeviceFileView[]> {
  if (!(await admin(token))) return [];
  const { rows } = await getDb().sql<Record<string, unknown>>(
    "select id::text, kind, at::text, mime, filename, size from device_files where device_id = $1 and kind = $2 order by at desc limit $3",
    [deviceId, kind, Math.min(Math.max(1, limit), 200)]);
  return rows.map((r) => ({ id: String(r.id), kind: String(r.kind), at: String(r.at), mime: String(r.mime), filename: String(r.filename ?? ""), size: Number(r.size ?? 0) }));
}

/** Queue a command for the phone (picked up on its next sync). Release needs Super Admin. */
export async function sendDeviceCommand(deviceId: string, kind: DeviceCommandKind, token?: string): Promise<{ ok: boolean; error?: string }> {
  if (!(await admin(token))) return { ok: false, error: "forbidden" };
  if (!COMMAND_KINDS.includes(kind)) return { ok: false, error: "unknown command" };
  const session = await currentSession(token);
  if (kind === "release" && session?.role !== "Super Admin") return { ok: false, error: "Only a Super Admin can release (unlock + remove) a company phone" };
  const { error } = await getDb().sql(
    "insert into device_commands (device_id, kind, created_by) values ($1, $2, $3)",
    [deviceId, kind, session?.userId ?? ""]);
  return error ? { ok: false, error: "Could not send the command" } : { ok: true };
}
