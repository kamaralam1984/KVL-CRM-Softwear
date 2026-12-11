// Maxness Device Agent — pure rules shared by the device API and the dashboard (no I/O; see lib/devices/store.ts).
// The agent (device-agent/) runs only on company-owned phones, as Device Owner, with a permanent on-screen notice.
import { createHash, randomBytes, randomInt } from "node:crypto";

export const EVENT_KINDS = ["notification", "call", "location", "health", "alert"] as const;
export type DeviceEventKind = (typeof EVENT_KINDS)[number];
export const COMMAND_KINDS = ["release", "kiosk_on", "kiosk_off", "screen", "locate"] as const;
export type DeviceCommandKind = (typeof COMMAND_KINDS)[number];

export const ENROLL_CODE_TTL_MS = 30 * 60_000;
export const MAX_EVENTS_PER_SYNC = 500;
export const MAX_RECORDING_BYTES = 15 * 1024 * 1024;
export const MAX_SCREEN_BYTES = 1024 * 1024;
/** A phone that has not synced for this long gets one "offline" alert (it syncs every ~2 min while it has internet). */
export const OFFLINE_ALERT_MS = 30 * 60_000;
/** Screen frames exist only to show a live view; older ones are deleted. */
export const SCREEN_KEEP_MS = 24 * 3_600_000;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newEnrollCode = () => String(randomInt(0, 100_000_000)).padStart(8, "0");
export const newDeviceToken = () => `kvd_${randomBytes(32).toString("base64url")}`;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : v == null ? "" : String(v).slice(0, max));
const numOr = (v: unknown, d: number | null = null) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const bool = (v: unknown) => v === true;

export interface DeviceEventIn { kind: DeviceEventKind; at: Date; dedupe: string; data: Record<string, unknown> }

/**
 * One event from the agent → a clean row, or null when it is malformed. Only the fields the dashboard shows are kept
 * (the agent never needs to send more), every string is length-capped, and the time must be plausible.
 */
export function normalizeEvent(raw: unknown, now = Date.now()): DeviceEventIn | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind as DeviceEventKind;
  if (!EVENT_KINDS.includes(kind)) return null;
  const at = numOr(r.at);
  if (at == null || at < now - 45 * 86_400_000 || at > now + 10 * 60_000) return null;
  const d = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
  let data: Record<string, unknown>;
  switch (kind) {
    case "notification":
      data = { app: str(d.app, 120), appName: str(d.appName, 60), title: str(d.title, 200), text: str(d.text, 2000), removed: bool(d.removed) };
      break;
    case "call": {
      const type = str(d.type, 12);
      data = { number: str(d.number, 32), name: str(d.name, 80), type: ["incoming", "outgoing", "missed", "rejected", "blocked"].includes(type) ? type : "other", durationSec: Math.max(0, Math.round(numOr(d.durationSec, 0)!)) };
      break;
    }
    case "location": {
      const lat = numOr(d.lat), lng = numOr(d.lng);
      if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      data = { lat, lng, accuracy: numOr(d.accuracy), provider: str(d.provider, 16) };
      break;
    }
    case "health":
      data = { battery: numOr(d.battery), charging: bool(d.charging), network: str(d.network, 16) };
      break;
    case "alert":
      data = { type: str(d.type, 40), detail: str(d.detail, 300) };
      break;
  }
  const dedupe = str(r.key, 120) || `${kind}:${at}`;
  return { kind, at: new Date(at), dedupe, data };
}

export interface DeviceStateIn {
  battery: number | null; charging: boolean; network: string; simOperator: string; simCount: number | null;
  deviceOwner: boolean; kiosk: boolean; perms: Record<string, boolean>; screenOn: boolean;
}
const PERMS = ["notifications", "location", "backgroundLocation", "callLog", "contacts", "media"];
export function normalizeState(raw: unknown): DeviceStateIn {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const p = (r.perms && typeof r.perms === "object" ? r.perms : {}) as Record<string, unknown>;
  return {
    battery: numOr(r.battery), charging: bool(r.charging), network: str(r.network, 16), simOperator: str(r.simOperator, 40),
    simCount: numOr(r.simCount), deviceOwner: bool(r.deviceOwner), kiosk: bool(r.kiosk), screenOn: bool(r.screenOn),
    perms: Object.fromEntries(PERMS.map((k) => [k, bool(p[k])])),
  };
}

/** Phone-side alerts the agent raises, in words for the bell / team alert. */
const ALERT_TEXT: Record<string, string> = {
  boot: "phone was switched on / restarted",
  shutdown: "phone is being switched off",
  sim_changed: "SIM card changed or removed",
  notification_access_lost: "notification access was turned off — WhatsApp notifications are no longer copied",
  location_off: "location was turned off",
  airplane_on: "airplane mode turned on",
  owner_lost: "the agent is no longer Device Owner — the phone is not protected",
  kiosk_exit: "left the company-apps lock",
};
export function alertTitle(deviceName: string, type: string, detail = ""): string {
  const what = ALERT_TEXT[type] ?? type.replace(/_/g, " ");
  return `📱 ${deviceName}: ${what}${detail ? ` (${detail})` : ""}`.slice(0, 200);
}
/** High-priority alerts (also sent to the team's phones); the rest only go to the bell. */
export const URGENT_ALERTS = new Set(["sim_changed", "notification_access_lost", "owner_lost", "shutdown", "location_off", "airplane_on"]);

/** "+91 98…" digits as stored for matching with CRM leads (last 10 digits). */
export const phoneKey = (n: string) => n.replace(/\D/g, "").slice(-10);
