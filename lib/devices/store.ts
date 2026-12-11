// Maxness Device Agent — database side of the device API (/api/devices/*) and the 5-min cron watch.
import { getDb } from "@/lib/db";
import { notifyTeam } from "@/lib/notify/team";
import {
  sha256, newDeviceToken, normalizeEvent, normalizeState, alertTitle, URGENT_ALERTS, MAX_EVENTS_PER_SYNC,
  OFFLINE_ALERT_MS, SCREEN_KEEP_MS, type DeviceEventIn,
} from "./core";

export interface DeviceRow { id: string; name: string; status: string }

/** The active device a bearer token belongs to, or null. */
export async function deviceForToken(authHeader: string | null): Promise<DeviceRow | null> {
  const m = /^Bearer (kvd_[\w-]{20,100})$/.exec(authHeader ?? "");
  if (!m) return null;
  const { rows } = await getDb().sql<DeviceRow>("select id::text, name, status from company_devices where token_hash = $1 and status = 'active'", [sha256(m[1])]);
  return rows[0] ?? null;
}

/** One-time code → device token. The code is single-use: it is cleared in the same statement. */
export async function enrollDevice(code: string, info: { model: string; android: string; agentVersion: string }): Promise<{ deviceId: string; name: string; token: string } | null> {
  if (!/^\d{8}$/.test(code)) return null;
  const token = newDeviceToken();
  const { rows } = await getDb().sql<{ id: string; name: string }>(
    `update company_devices set status = 'active', token_hash = $2, enroll_code_hash = null, enroll_expires_at = null,
       model = $3, android = $4, agent_version = $5, enrolled_at = now(), last_seen_at = now(), offline_alerted_at = null
     where enroll_code_hash = $1 and enroll_expires_at > now() and status <> 'released'
     returning id::text, name`,
    [sha256(code), sha256(token), info.model.slice(0, 80), info.android.slice(0, 20), info.agentVersion.slice(0, 20)]);
  const d = rows[0];
  if (!d) return null;
  await notifyTeam({ kind: "device", priority: "normal", title: `📱 ${d.name}: Device Agent connected`, body: `${info.model} · Android ${info.android}` });
  return { deviceId: d.id, name: d.name, token };
}

export interface SyncResult { commands: { id: string; kind: string; args: Record<string, unknown> }[]; accepted: number }

/** Heartbeat + events + command results from the agent; returns the commands waiting for it. */
export async function syncDevice(dev: DeviceRow, body: Record<string, unknown>, now = Date.now()): Promise<SyncResult> {
  const db = getDb();
  const state = normalizeState(body.state);
  const agentVersion = typeof body.agentVersion === "string" ? body.agentVersion.slice(0, 20) : null;
  const wasOffline = await db.sql<{ offline_alerted_at: string | null }>(
    `update company_devices set state = $2::jsonb, last_seen_at = now(), agent_version = coalesce($3, agent_version), offline_alerted_at = null
     where id = $1 returning (select offline_alerted_at from company_devices where id = $1)::text as offline_alerted_at`,
    [dev.id, JSON.stringify(state), agentVersion]);
  if (wasOffline.rows[0]?.offline_alerted_at) await notifyTeam({ kind: "device", priority: "normal", title: `📱 ${dev.name}: back online` });

  const events = (Array.isArray(body.events) ? body.events : []).slice(0, MAX_EVENTS_PER_SYNC)
    .map((e) => normalizeEvent(e, now)).filter((e): e is DeviceEventIn => e !== null);
  let accepted = 0;
  if (events.length) {
    const { rows } = await db.sql<{ kind: string; data: Record<string, unknown> }>(
      `insert into device_events (device_id, kind, at, dedupe, data)
       select $1::uuid, e.kind, e.at, e.dedupe, e.data from jsonb_to_recordset($2::jsonb) as e(kind text, at timestamptz, dedupe text, data jsonb)
       on conflict (device_id, kind, dedupe) do nothing returning kind, data`,
      [dev.id, JSON.stringify(events.map((e) => ({ ...e, at: e.at.toISOString() })))]);
    accepted = rows.length;
    // Alerts only for newly stored rows, so a retried sync never alerts twice.
    for (const r of rows.filter((x) => x.kind === "alert")) {
      const type = String(r.data.type ?? ""), detail = String(r.data.detail ?? "");
      await notifyTeam({ kind: "device", priority: URGENT_ALERTS.has(type) ? "high" : "normal", title: alertTitle(dev.name, type, detail) });
    }
  }

  for (const a of (Array.isArray(body.acks) ? body.acks : []).slice(0, 50) as { id?: unknown; ok?: unknown; result?: unknown }[]) {
    if (!/^\d{1,18}$/.test(String(a?.id ?? ""))) continue;
    await db.sql("update device_commands set status = $3, result = $4, done_at = now() where id = $2::bigint and device_id = $1::uuid and status in ('pending','sent')",
      [dev.id, String(a.id), a.ok === true ? "done" : "failed", String(a.result ?? "").slice(0, 300)]);
  }
  // A release that the phone confirmed: the token stops working from now on.
  await db.sql(`update company_devices set status = 'released', released_at = now(), token_hash = null
    where id = $1 and exists (select 1 from device_commands where device_id = $1 and kind = 'release' and status = 'done')`, [dev.id]);

  const { rows: cmds } = await db.sql<{ id: string; kind: string; args: Record<string, unknown> }>(
    `update device_commands set status = 'sent', sent_at = now() where device_id = $1 and status = 'pending'
       or (device_id = $1 and status = 'sent' and sent_at < now() - interval '10 minutes')
     returning id::text, kind, args`, [dev.id]);
  return { commands: cmds, accepted };
}

/** Stores one call recording or screen frame. Duplicate uploads (same key) are accepted and ignored. */
export async function saveDeviceFile(dev: DeviceRow, f: { kind: "recording" | "screen"; at: Date; dedupe: string; mime: string; filename: string; data: Buffer }): Promise<boolean> {
  const db = getDb();
  const { error } = await db.sql(
    `insert into device_files (device_id, kind, at, dedupe, mime, filename, size, data) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (device_id, kind, dedupe) do nothing`,
    [dev.id, f.kind, f.at.toISOString(), f.dedupe.slice(0, 160), f.mime, f.filename.slice(0, 160), f.data.length, f.data]);
  if (f.kind === "screen") await db.sql("delete from device_files where device_id = $1 and kind = 'screen' and at < $2", [dev.id, new Date(Date.now() - SCREEN_KEEP_MS).toISOString()]);
  return !error;
}

/** Cron (every 5 min): one alert per phone that stopped syncing — switched off, no internet, or the agent was stopped. */
export async function runDeviceWatch(now = new Date()): Promise<{ offline: number }> {
  try {
    const { rows } = await getDb().sql<{ id: string; name: string; last_seen_at: string }>(
      `update company_devices set offline_alerted_at = now()
       where status = 'active' and offline_alerted_at is null and last_seen_at < $1
       returning id::text, name, last_seen_at::text`, [new Date(now.getTime() - OFFLINE_ALERT_MS).toISOString()]);
    for (const d of rows) {
      const since = new Date(d.last_seen_at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
      await notifyTeam({ kind: "device", priority: "high", title: `📱 ${d.name}: offline since ${since}`, body: "The phone has not reported for 30 minutes — switched off, no internet, or the agent was stopped." });
    }
    return { offline: rows.length };
  } catch (err) {
    console.error("[devices] watch failed:", err);
    return { offline: 0 };
  }
}
