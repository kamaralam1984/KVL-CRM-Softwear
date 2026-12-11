# Maxness Device Agent

AirDroid-style monitoring of **company-owned** Android phones handed to field salespeople. Built because staff
unlink the company WhatsApp to hide activity (see the WhatsApp monitoring in `lib/monitoring/`); a Device-Owner
agent on a company phone cannot be uninstalled by the user and keeps reporting even after a WhatsApp unlink.

> **Lawful use only.** Company-owned devices, with the person's written knowledge, shown by a permanent on-screen
> "company device — monitored" notice. Never for a personal phone or covert surveillance.

## Server side (this repo — done)

- **Tables** (`lib/db/schema.sql`): `company_devices`, `device_events`, `device_files`, `device_commands`.
- **Pure rules + tests**: `lib/devices/core.ts`, `lib/devices/core.test.ts`.
- **DB logic**: `lib/devices/store.ts` (enrol, sync, upload, offline-watch).
- **Public device API** (device-token bearer, rate-limited — the `/api/analytics/*` model, NOT the cron secret):
  - `POST /api/devices/enroll` — `{ code, model, android, agentVersion }` → `{ token, deviceId, name }`.
  - `POST /api/devices/sync` — heartbeat `{ state, events[], acks[], agentVersion }` → `{ accepted, commands[] }`.
  - `POST /api/devices/upload` — multipart `file` + `kind` (`recording`|`screen`) + `at`, `key`, `filename`.
- **Admin dashboard**: `components/crm/sections/Devices.tsx` + `lib/actions/devices.ts` (Administration ▸ Devices).
  Release (unlock + remove) is **Super Admin only**, re-checked on the server.
- **Offline alert**: `runDeviceWatch()` runs in the follow-up cron (one alert per phone after 30 min silent).

### Enrolment flow
1. Admin → Devices → **Add phone** → gets an 8-digit code (hashed, 30-min TTL; only the sha256 is stored).
2. Agent calls `/api/devices/enroll` with the code → receives a `kvd_…` token (only its sha256 is stored).
3. Agent syncs every ~2 min with the token.

### Event kinds (agent → server, validated & length-capped in `core.ts`)
`notification` (app, title, text, removed) · `call` (number, name, type, durationSec) · `location` (lat, lng,
accuracy) · `health` (battery, charging, network) · `alert` (type, detail — boot/shutdown/sim_changed/
notification_access_lost/location_off/owner_lost/kiosk_exit…). Each row is deduped by `(device_id, kind, dedupe)`.

### Commands (server → agent, applied on next sync)
`kiosk_on` / `kiosk_off` (lock to company apps) · `locate` · `screen` (one screenshot) · `release`.

## Native agent (`device-agent/` — TODO, next phase)

Separate Capacitor/native Android app, appId `com.kvlbusinesssolutions.deviceagent` (NOT merged into the Maxness
CRM app at `android/`). Requirements:

- **Device Owner** (provisioned via QR/`dpm set-device-owner` on a factory-reset phone) → uninstall protection,
  kiosk/lock-task, and the permanent monitoring notification.
- A **foreground service** that: reads active notifications (NotificationListenerService), the call log, location,
  battery/network; batches them; and POSTs `/api/devices/sync` every ~2 min (queue + retry offline).
- **Call recordings**: upload the phone's **own** auto-recorder files (Samsung / MIUI-HyperOS / Realme-Oppo-OnePlus-
  Vivo / Motorola each have their own folder) — Android 10+ blocks app-side call recording.
- Apply `commands` from each sync response.

### Deferred (user asked to hold, 2026-12-11): live **mic**, live **camera**, live **call audio**
All WebRTC from the agent (Device Owner + foreground service). Add `mic` / `camera` / `call_audio` command kinds
and a signalling path when built.
