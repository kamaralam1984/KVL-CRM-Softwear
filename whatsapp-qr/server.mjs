// KVL CRM — WhatsApp QR service (linked-device, like WhatsApp Web).
// Standalone always-on Node process (VPS/PM2/Docker) — NOT for Vercel/serverless.
//
//   GET  /?key=SECRET        → HTML page: scan the QR with WhatsApp ▸ Linked devices
//   GET  /qr                 → { state, qr: <data-URL PNG | null>, ... }  (Bearer — used by CRM ▸ WhatsApp Setup)
//   GET  /status             → { state: "open"|"connecting"|"qr"|"closed", sentToday, ... }   (Bearer)
//   POST /send {to, body}    → queue a message (Bearer)  — human-like pacing + daily cap
//   POST /delete {to, id}    → delete one of our own sent messages for everyone (Bearer)
//   POST /history {to,id,fromMe,ts} → ask the phone for older messages of a chat (receive-only lines) (Bearer)
//   POST /logout             → unlink the number (Bearer)
//   receive-only / manual-only lines: keeps Last seen / Online visible (privacy guard below) and alerts the CRM when they're hidden
//   inbound messages         → POST <CRM_URL>/api/whatsapp/qr/inbound (Bearer)
//
// ⚠ Unofficial: WhatsApp can ban numbers that send bulk/unsolicited messages. The pacing and
// daily cap below reduce — not remove — that risk. Use a number you can afford to lose, or
// use the official Cloud API mode instead.

import http from "node:http";
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import pino from "pino";
import QRCode from "qrcode";
import { createOutbox } from "./outbox.mjs";
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion, downloadMediaMessage, normalizeMessageContent, extractMessageContent } from "@whiskeysockets/baileys";

const PORT = Number(process.env.WHATSAPP_QR_PORT || 4002);
const SECRET = process.env.WHATSAPP_QR_SECRET;
const CRM_URL = (process.env.CRM_URL || "").replace(/\/$/, "");
const AUTH_DIR = process.env.WHATSAPP_QR_AUTH_DIR || "./auth";
const DAILY_CAP = Number(process.env.WHATSAPP_QR_DAILY_CAP || 200);
// Which line this instance is (1 = main number; 2, 3… = backups run as separate instances with their own
// port + auth dir). Sent with every event so the CRM can tell the numbers apart.
const LINE = String(process.env.WHATSAPP_QR_LINE || "1");
// Receive-only: this number's chats are mirrored into the CRM, but the CRM can never send (or delete-for-everyone) from it.
const RECEIVE_ONLY = /^(1|true|yes|on)$/i.test(String(process.env.WHATSAPP_QR_RECEIVE_ONLY || ""));
const RECEIVE_ONLY_ERROR = "receive-only line — the CRM never sends from this number";
// Manual-only: a monitored number (history import, privacy guard, like receive-only) that DOES send — but only
// messages a person typed in the CRM (the CRM marks those `manual: true`). Anything automatic is refused.
const MANUAL_ONLY = !RECEIVE_ONLY && /^(1|true|yes|on)$/i.test(String(process.env.WHATSAPP_QR_MANUAL_ONLY || ""));
const MANUAL_ONLY_ERROR = "manual-only line — only replies typed in the CRM are sent from this number";
const MONITORED = RECEIVE_ONLY || MANUAL_ONLY;
const MIN_GAP_MS = Number(process.env.WHATSAPP_QR_MIN_GAP_MS || 4000);
const MAX_GAP_MS = Number(process.env.WHATSAPP_QR_MAX_GAP_MS || 9000);

// Warm-up: a freshly linked number that suddenly sends hundreds a day gets flagged. The cap ramps up with the
// days since first link (WHATSAPP_QR_WARMUP=off disables; the plain DAILY_CAP always applies as the ceiling).
const WARMUP = process.env.WHATSAPP_QR_WARMUP !== "off";
const META_FILE = `${AUTH_DIR}/kvl-meta.json`;
function loadMeta() { try { return JSON.parse(readFileSync(META_FILE, "utf8")); } catch { return {}; } }
function saveMeta(m) { try { mkdirSync(AUTH_DIR, { recursive: true }); writeFileSync(META_FILE, JSON.stringify(m)); } catch {} }
const meta = loadMeta();
function warmupCap() {
  if (!WARMUP || !meta.firstLinkedAt) return Infinity;
  const days = (Date.now() - meta.firstLinkedAt) / 86_400_000;
  return days < 2 ? 30 : days < 4 ? 60 : days < 7 ? 100 : days < 14 ? 150 : Infinity;
}
const effectiveCap = () => Math.min(DAILY_CAP, warmupCap());

if (!SECRET || SECRET.length < 16) {
  console.error("[wa-qr] Set WHATSAPP_QR_SECRET (min 16 chars). Exiting.");
  process.exit(1);
}

const log = pino({ level: process.env.LOG_LEVEL || "info" });
const state = { conn: "connecting", qr: null, me: null, sentToday: 0, day: new Date().toDateString() };
let sock = null;

const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const authed = (req, url) => same(req.headers.authorization || "", `Bearer ${SECRET}`) || same(url.searchParams.get("key") || "", SECRET);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Durable outbox (outbox.mjs): an event the CRM can't take right now is saved to disk and re-sent every 30 s until
// it is accepted — no message is lost while the CRM is down. Kept next to (not inside) the auth dir, because a
// logout wipes the auth dir.
const SPOOL_DIR = process.env.WHATSAPP_QR_SPOOL_DIR || `${AUTH_DIR.replace(/\/+$/, "")}-spool`;
const outbox = createOutbox({
  dir: SPOOL_DIR, log,
  post: async (payload) => {
    if (!CRM_URL) return 0;
    try {
      const res = await fetch(`${CRM_URL}/api/whatsapp/qr/inbound`, {
        method: "POST", headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(60_000),
      });
      return res.status;
    } catch { return 0; }
  },
});
setInterval(() => { outbox.flush(); }, 30_000).unref();
setTimeout(() => { outbox.flush(); }, 5_000).unref(); // anything left from before a restart
const deliver = (payload) => outbox.deliver(payload);

async function forwardInbound(from, body, id, media, fromMe = false, extra = {}) {
  await deliver({ from, body, id, media, line: LINE, ...(fromMe ? { fromMe: true } : {}), ...extra });
}

// Delivery / read receipts for messages WE sent → CRM (so broadcast reports show delivered / read in QR mode too).
async function forwardStatus(id, status) {
  if (!CRM_URL || !id) return;
  try {
    await fetch(`${CRM_URL}/api/whatsapp/qr/inbound`, { method: "POST", headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ type: "status", id, status, line: LINE }) });
  } catch (err) { log.error({ err: String(err) }, "forwarding status failed"); }
}
// Connection health → CRM (in-app alert). "closed" is debounced so a quick auto-reconnect doesn't page anyone.
let closedTimer = null, alerted = false;
async function forwardState(st, reason = "") {
  if (!CRM_URL) return;
  try {
    // Through the outbox: a "logged out" alert must not be lost because the CRM was restarting at that moment.
    await deliver({ type: "state", state: st, reason, line: LINE, ...(MONITORED ? { monitored: true } : {}) });
  } catch (err) { log.error({ err: String(err) }, "forwarding state failed"); }
}
function onConnectionState(st, reason = "") {
  clearTimeout(closedTimer);
  if (st === "open") { if (alerted) { alerted = false; forwardState("open"); } return; }
  const fire = () => { alerted = true; forwardState(st, reason); };
  if (st === "logged_out") fire(); else closedTimer = setTimeout(fire, 90_000);
}
// ── Privacy guard (receive-only / monitoring lines) ──────────────────────────
// A company sales number must keep "Last seen" and "Online" visible to the company. Every PRIVACY_CHECK_S this
// linked device reads the account's privacy settings; if someone set Last seen to "Nobody" (or "My contacts
// except…") on the phone, it sets it back to WHATSAPP_QR_PRIVACY_LAST_SEEN and alerts the CRM (bell + team alert
// contacts). Online is "Everyone" or "Same as last seen" — both show online wherever last seen is visible.
// Only privacy settings are changed: no message is ever sent. WHATSAPP_QR_PRIVACY_GUARD=off disables it.
const PRIVACY_GUARD = MONITORED && !/^(0|false|no|off)$/i.test(String(process.env.WHATSAPP_QR_PRIVACY_GUARD || ""));
const PRIVACY_LAST_SEEN = process.env.WHATSAPP_QR_PRIVACY_LAST_SEEN === "all" ? "all" : "contacts";
const LAST_SEEN_OK = new Set(PRIVACY_LAST_SEEN === "all" ? ["all"] : ["all", "contacts"]);
const ONLINE_OK = new Set(["all", "match_last_seen"]);
const PRIVACY_CHECK_MS = Math.max(60, Number(process.env.WHATSAPP_QR_PRIVACY_CHECK_S || 300)) * 1000;
const privacy = { last: null, online: null, checkedAt: null, lastFixAt: null, error: null };
let privacyBusy = false;
async function checkPrivacy() {
  if (!PRIVACY_GUARD || state.conn !== "open" || !sock || privacyBusy) return;
  privacyBusy = true;
  try {
    let p = await sock.fetchPrivacySettings(true);
    const changes = [];
    if (p?.last && !LAST_SEEN_OK.has(p.last)) { await sock.updateLastSeenPrivacy(PRIVACY_LAST_SEEN); changes.push({ setting: "last", from: p.last, to: PRIVACY_LAST_SEEN }); }
    if (p?.online && !ONLINE_OK.has(p.online)) { await sock.updateOnlinePrivacy("match_last_seen"); changes.push({ setting: "online", from: p.online, to: "match_last_seen" }); }
    if (changes.length) {
      p = await sock.fetchPrivacySettings(true); // read back: did WhatsApp accept the change?
      for (const c of changes) c.restored = p?.[c.setting] === c.to;
      privacy.lastFixAt = Date.now();
      log.warn({ changes }, "privacy changed on the phone — restored");
      forwardEvent({ type: "privacy", changes });
    }
    Object.assign(privacy, { last: p?.last ?? null, online: p?.online ?? null, checkedAt: Date.now(), error: null });
  } catch (err) {
    privacy.error = String(err?.message || err);
    log.warn({ err: privacy.error }, "privacy check failed");
  } finally { privacyBusy = false; }
}
if (PRIVACY_GUARD) setInterval(() => { checkPrivacy(); }, PRIVACY_CHECK_MS).unref();
async function forwardEvent(payload) { await deliver({ ...payload, line: LINE }); }

// ── Presence watch: "online" / "last seen" of other numbers, like the WhatsApp app shows it ─────────────────────
// WHATSAPP_QR_WATCH_PRESENCE = digits, comma-separated (e.g. the receive-only sales number). This line subscribes to
// their presence (what WhatsApp does when you open a chat — nothing is sent to them) and exposes it on /status, so
// the CRM can show "online" / "typing…" / "last seen …". Visible only while their Last seen & Online privacy allows
// this number to see it (the privacy guard on the watched line keeps it on).
// WhatsApp mostly delivers presence to clients that are themselves online, so by default this line goes "online"
// for a few seconds every PRESENCE_PULSE_S to refresh, then offline again (the phone keeps its notifications).
// WHATSAPP_QR_PRESENCE_MODE=passive only subscribes (never shows this line online).
const WATCH = String(process.env.WHATSAPP_QR_WATCH_PRESENCE || "").split(",").map((n) => n.replace(/\D/g, "")).filter((n) => /^\d{8,15}$/.test(n));
const PRESENCE_PULSE = process.env.WHATSAPP_QR_PRESENCE_MODE !== "passive";
const PRESENCE_PULSE_MS = Math.max(30, Number(process.env.WHATSAPP_QR_PRESENCE_PULSE_S || 60)) * 1000;
const watched = Object.fromEntries(WATCH.map((n) => [n, { presence: "unknown", lastSeen: null, at: null }]));
const watchJids = new Map(); // subscribed jid (@s.whatsapp.net and its @lid) → digits
async function refreshPresence() {
  if (!WATCH.length || state.conn !== "open" || !sock) return;
  try {
    if (PRESENCE_PULSE) await sock.sendPresenceUpdate("available");
    for (const n of WATCH) {
      const pn = `${n}@s.whatsapp.net`;
      watchJids.set(pn, n);
      const lid = await sock.signalRepository?.lidMapping?.getLIDForPN(pn).catch(() => null);
      if (lid) watchJids.set(String(lid).replace(/:\d+@/, "@"), n);
      await sock.presenceSubscribe(pn);
      if (lid) await sock.presenceSubscribe(String(lid).replace(/:\d+@/, "@")); // LID-addressed accounts may only answer this one
    }
    if (PRESENCE_PULSE) { await sleep(4000); await sock.sendPresenceUpdate("unavailable"); }
  } catch (err) { log.warn({ err: String(err) }, "presence refresh failed"); }
}
// This number's own phone activity, seen from this linked device: a chat opened (its read receipt reaches every
// device of the number) or a message typed on the phone. Shown as "last seen" when the watching line gets no
// presence — WhatsApp often stops pushing presence between two numbers for hours. Saved in kvl-meta (≤ 1 write/min).
let phoneSavedAt = 0;
function notePhoneActive(at) {
  if (!Number.isFinite(at) || at > Date.now() + 60_000 || at <= (meta.phoneActiveAt ?? 0)) return;
  meta.phoneActiveAt = at;
  if (Date.now() - phoneSavedAt > 60_000) { phoneSavedAt = Date.now(); saveMeta(meta); }
}
const presenceSeen = { events: 0, lastAt: null, lastUnmatched: null }; // on /status — shows whether WhatsApp still pushes presence at all
/** The watched number a presence JID belongs to: subscribed JIDs first, then any number / LID pair learnt since. */
function watchedNumber(jid) {
  const j = String(jid || "").replace(/:\d+@/, "@");
  const known = watchJids.get(j);
  if (known) return known;
  const n = j.endsWith("@s.whatsapp.net") ? j.split("@")[0] : j.endsWith("@lid") ? lidToPn.get(j) : null;
  if (n && watched[n]) { watchJids.set(j, n); return n; }
  return null;
}
function onPresence({ id, presences }) {
  presenceSeen.events++; presenceSeen.lastAt = Date.now();
  for (const [jid, p] of Object.entries(presences || {})) {
    const n = watchedNumber(jid) ?? watchedNumber(id);
    if (!n || !watched[n]) { presenceSeen.lastUnmatched = String(jid); continue; }
    const kind = p?.lastKnownPresence;
    const w = watched[n];
    w.presence = kind === "available" ? "online" : kind === "composing" ? "typing" : kind === "recording" ? "recording" : kind === "unavailable" ? "offline" : w.presence;
    if (p?.lastSeen) w.lastSeen = Number(p.lastSeen) * 1000;
    w.at = Date.now();
  }
}
if (WATCH.length) setInterval(() => { refreshPresence(); }, PRESENCE_PULSE_MS).unref();

const MAX_MEDIA = 16 * 1024 * 1024; // keep in step with lib/whatsapp/media.ts MAX_MEDIA_BYTES
let fullSyncRefused = false;

// Failover: while the VPS is down a standby server runs this same WhatsApp session. One session connected from two
// places makes WhatsApp kick them in turn (and can log the device out), so this instance stays disconnected while
// HOLD_FILE exists (the standby sets it as soon as it sees this server again, copies its newer session back, then
// removes it), and for BOOT_GRACE_S after a reboot (time for the standby to notice and set the hold).
const HOLD_FILE = process.env.WHATSAPP_QR_HOLD_FILE ?? "/etc/kvl-wa/failover.hold";
const BOOT_GRACE_S = Number(process.env.WHATSAPP_QR_BOOT_GRACE_S ?? 240);
function heldReason() {
  if (HOLD_FILE && existsSync(HOLD_FILE)) return "failover hold";
  try { if (Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]) < BOOT_GRACE_S) return "boot grace"; } catch {}
  return null;
}
setInterval(() => {
  if (sock && state.conn !== "held" && HOLD_FILE && existsSync(HOLD_FILE)) {
    log.warn("failover hold set — disconnecting (the standby server has this session)");
    try { sock.end(undefined); } catch {}
  }
}, 5000).unref();

// WhatsApp Web client version to log in with. WhatsApp rejects outdated versions with 405 on every login (it did on
// 2026-12-01 for 2.3000.1043857760, which is what fetchLatestBaileysVersion still returned), so use the newest of: the
// version Baileys publishes, the known-good floor below, and WHATSAPP_QR_WA_VERSION ("2,3000,NNN") for hot fixes.
const WA_VERSION_FLOOR = [2, 3000, 1056491763];
async function waVersion() {
  const fetched = await fetchLatestBaileysVersion().then((r) => r.version).catch(() => null);
  const env = String(process.env.WHATSAPP_QR_WA_VERSION || "").split(/[.,]/).map(Number);
  const candidates = [fetched, WA_VERSION_FLOOR, env.length === 3 && env.every(Number.isFinite) ? env : null].filter(Boolean);
  return candidates.reduce((a, b) => (b[0] - a[0] || b[1] - a[1] || b[2] - a[2]) > 0 ? b : a);
}

async function start() {
  const held = heldReason();
  if (held) {
    if (state.conn !== "held") log.warn({ held }, "not connecting while held");
    state.conn = "held"; state.qr = null;
    setTimeout(start, 5000);
    return;
  }
  const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const version = await waVersion();
  const triedFullSync = IMPORT_HISTORY && !fullSyncRefused && !auth.creds?.registered && !auth.creds?.me;
  // Browser identity: a session keeps the one it was linked with (kvl-meta.json). A fresh full-history link uses
  // "Chrome": with the "Desktop" identities WhatsApp now refuses requireFullSync with 428 before showing a QR.
  const browser = meta.browser || (triedFullSync ? Browsers.macOS("Chrome") : Browsers.macOS("Desktop"));
  sock = makeWASocket({
    auth, version, browser, logger: pino({ level: process.env.WHATSAPP_QR_BAILEYS_LOG || "silent" }), markOnlineOnConnect: false,
    // Monitoring lines (receive-only / manual-only) ask the phone for its full chat history when they are (re)linked, like WhatsApp Web does.
    // Only on a FRESH link: changing this flag on an already-linked session makes WhatsApp drop the connection (428).
    // If WhatsApp still refuses the full-sync link with 428 before any QR appears, fullSyncRefused makes every
    // later attempt a normal link (recent history still arrives) instead of looping.
    syncFullHistory: triedFullSync,
    ...(IMPORT_HISTORY ? { shouldSyncHistoryMessage: () => true } : {}),
  });
  sock.ev.on("creds.update", saveCreds);
  if (WATCH.length) sock.ev.on("presence.update", onPresence);
  sock.ev.on("contacts.upsert", (list) => { queueContacts(list).catch(() => {}); });
  sock.ev.on("contacts.update", (list) => { queueContacts(list).catch(() => {}); });
  if (MONITORED) sock.ev.on("blocklist.update", ({ blocklist, type }) => {
    if (type !== "add" && type !== "remove") return;
    blockNumbers(blocklist).then((numbers) => numbers.length && forwardEvent({ type: "blocklist", mode: type, numbers })).catch(() => {});
  });
  let sawQr = false;

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) { sawQr = true; state.qr = qr; state.conn = "qr"; log.info("QR ready — open /?key=… and scan"); }
    if (connection === "open") {
      state.conn = "open"; state.qr = null; state.me = sock.user?.id ?? null; log.info({ me: state.me }, "WhatsApp connected");
      if (!meta.firstLinkedAt) { meta.firstLinkedAt = Date.now(); saveMeta(meta); }
      if (!meta.browser && browser[1] !== "Desktop") { meta.browser = browser; saveMeta(meta); }
      onConnectionState("open");
      if (PRIVACY_GUARD) setTimeout(() => { checkPrivacy(); }, 15_000); // once right after (re)connecting, then every PRIVACY_CHECK_MS
      if (WATCH.length) setTimeout(() => { refreshPresence(); }, 10_000);
      if (MONITORED) setTimeout(() => { sendBlocklist(); }, 20_000);
      setTimeout(() => { syncContactsDaily(); }, 45_000);
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      state.conn = "closed";
      if (code === DisconnectReason.loggedOut) {
        // Unlinked from the phone (or a half-finished pairing): drop the dead session and start a fresh one so a new QR / pairing code appears on its own.
        log.warn("Logged out — clearing saved session and starting a fresh link");
        onConnectionState("logged_out", "WhatsApp logged this device out — re-link with a QR or pairing code");
        try { rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
        meta.firstLinkedAt = undefined; meta.browser = undefined; state.me = null; state.qr = null;
        setTimeout(start, 2000);
        return;
      }
      if (triedFullSync && !sawQr && code === DisconnectReason.connectionClosed) {
        fullSyncRefused = true;
        log.warn("WhatsApp refused the full-history link (428) — linking without full history");
      }
      if (!heldReason()) onConnectionState("closed", `connection lost (code ${code ?? "?"})`);
      log.warn({ code }, "connection closed — reconnecting in 5s");
      setTimeout(start, 5000);
    }
  });

  // Baileys status: 3 = DELIVERY_ACK, 4 = READ, 5 = PLAYED, 0 = ERROR
  sock.ev.on("messages.update", (updates) => {
    for (const u of updates) {
      // READ on a message we received = this number's own phone (another of its devices) opened that chat.
      if (!u.key?.fromMe) {
        const st = u.update?.status;
        if (st === 4 || st === 5) notePhoneActive(Number(u.update?.messageTimestamp ?? 0) * 1000 || Date.now());
        continue;
      }
      const st = u.update?.status;
      const mapped = st === 3 ? "delivered" : st === 4 || st === 5 ? "read" : st === 0 ? "failed" : null;
      if (mapped) forwardStatus(u.key.id, mapped);
    }
  });

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    // "notify" = live. fromMe + "notify" = typed on the phone (or another linked device) — mirrored into the CRM chat.
    // "append" = delivered while this service was offline (restart / reconnect), or the echo of our own sends.
    // Appends are handled a few seconds later so our own sends are in sentIds by then (the CRM also dedupes by id),
    // and only when recent — so a reconnect never loses messages, but old ones aren't replayed.
    for (const m of messages) {
      if (type === "notify" && MONITORED && reportDeleteOrEdit(m)) continue;
      if (type === "notify" && m.key.fromMe && !sentIds.has(m.key.id)) notePhoneActive(Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) * 1000 || Date.now());
      if (type === "notify") { if (!(m.key.fromMe && sentIds.has(m.key.id))) mirror(m).catch((err) => log.warn({ err: String(err) }, "mirror failed")); continue; }
      if (type !== "append") continue;
      const ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) * 1000;
      if (!ts || Date.now() - ts > 3 * 86_400_000) continue;
      setTimeout(() => { if (!sentIds.has(m.key.id)) mirror(m).catch((err) => log.warn({ err: String(err) }, "mirror failed")); }, 5_000);
    }
  });

  // Live calls → one CRM line per call when it ends (answered + duration, missed, declined). Mirrored only, never placed.
  sock.ev.on("call", (calls) => {
    for (const c of calls) {
      if (c.isGroup) continue;
      if (c.status === "offer") { liveCalls.set(c.id, { isVideo: Boolean(c.isVideo), at: c.date?.getTime?.() || Date.now() }); continue; }
      const k = liveCalls.get(c.id) || { isVideo: Boolean(c.isVideo), at: c.date?.getTime?.() || Date.now() };
      if (c.status === "accept") { liveCalls.set(c.id, { ...k, acceptedAt: Date.now() }); continue; }
      if (!["timeout", "reject", "terminate"].includes(c.status)) continue;
      liveCalls.delete(c.id);
      const what = c.status === "reject" ? "Declined" : k.acceptedAt ? `Answered · ${fmtDuration((Date.now() - k.acceptedAt) / 1000)}` : "Missed";
      const msg = { key: { remoteJid: c.from, remoteJidAlt: c.callerPn, id: `CALL${String(c.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 40)}`, fromMe: false },
        messageTimestamp: Math.floor(k.at / 1000), message: { conversation: `📞 Incoming ${k.isVideo ? "video" : "voice"} call · ${what}` } };
      mirror(msg).catch((err) => log.warn({ err: String(err) }, "call mirror failed"));
    }
  });

  // Chat history from the phone (on link, or on demand via POST /history). Only imported on receive-only
  // (monitoring) lines, or when WHATSAPP_QR_IMPORT_HISTORY=1 — a sending line's whole history is not wanted.
  sock.ev.on("messaging-history.set", ({ messages = [], contacts = [], syncType }) => {
    if (contacts.length) queueContacts(contacts).catch(() => {});
    if (!IMPORT_HISTORY || !messages.length) return;
    log.info({ count: messages.length, syncType }, "history received — importing (newest first)");
    messages = [...messages].sort((a, b) => Number(b.messageTimestamp ?? 0) - Number(a.messageTimestamp ?? 0));
    historyQueue = historyQueue.then(async () => {
      let n = 0;
      // Paced (~100/min) to stay under the CRM inbound endpoint's rate limit.
      for (const m of messages) { if (await mirror(m, { history: true }).catch(() => false)) { n++; await sleep(650); } }
      log.info({ imported: n }, "history imported");
    });
  });
}

const IMPORT_HISTORY = MONITORED || /^(1|true|yes|on)$/i.test(String(process.env.WHATSAPP_QR_IMPORT_HISTORY || ""));
const HISTORY_DAYS = Number(process.env.WHATSAPP_QR_HISTORY_DAYS || 180);       // older history messages are skipped
const HISTORY_MEDIA_DAYS = Number(process.env.WHATSAPP_QR_HISTORY_MEDIA_DAYS || 30); // older ones keep a label, no download
// Chats whose media is always downloaded, however old (digits, comma-separated), e.g. a customer under review.
const FULL_MEDIA = new Set(String(process.env.WHATSAPP_QR_FULL_MEDIA_NUMBERS || "").split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean));

// Calls. History has "missed call" stubs (no message body) and, from newer phones, call-log messages.
const CALL_STUBS = { 40: "Missed voice call", 41: "Missed video call", 45: "Missed group voice call", 46: "Missed group video call" };
const CALL_OUTCOMES = ["Connected", "Missed", "Failed", "Rejected", "Answered on another device", "Ongoing", "Silenced (Do Not Disturb)", "Silenced (unknown caller)"];
const fmtDuration = (s) => { s = Math.round(Number(s) || 0); return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
function callLogText(c) {
  const outcome = CALL_OUTCOMES[Number(c.callOutcome ?? 0)] || "Call";
  const dur = Number(c.durationSecs?.toNumber?.() ?? c.durationSecs ?? 0);
  return `📞 ${c.isVideo ? "Video" : "Voice"} call · ${outcome}${dur > 0 ? ` · ${fmtDuration(dur)}` : ""}`;
}
// Message content keys that carry nothing to show in a chat: album containers (their photos arrive as their own
// messages), pins, keep-in-chat, poll votes, encrypted reactions, key exchange and bare context info.
const SILENT_TYPES = new Set(["messageContextInfo", "senderKeyDistributionMessage", "albumMessage", "pinInChatMessage", "keepInChatMessage",
  "pollUpdateMessage", "encReactionMessage", "reactionMessage", "protocolMessage", "encEventResponseMessage", "eventResponseMessage",
  "secretEncryptedMessage", "botInvokeMessage", "placeholderMessage", "messageHistoryBundle", "messageHistoryNotice", "deviceSentMessage"]);
const mapsLink = (l) => (l?.degreesLatitude != null && l?.degreesLongitude != null ? ` https://maps.google.com/?q=${l.degreesLatitude},${l.degreesLongitude}` : "");
const bullet = (opts) => (opts || []).map((o) => `• ${o.optionName ?? o.title ?? o}`).join("\n");

/** Readable text for a message's content, null when it carries nothing worth showing (see SILENT_TYPES).
 *  Media types return their "[image]"-style label; the caller adds the caption and downloads the file. */
function describe(msg) {
  const poll = msg.pollCreationMessage || msg.pollCreationMessageV2 || msg.pollCreationMessageV3 || msg.pollCreationMessageV5;
  const loc = msg.locationMessage || msg.liveLocationMessage;
  // Business templates: newer ones wrap an interactive message (header / body / footer + buttons) instead of the
  // hydrated template that extractMessageContent already unwraps.
  const im = msg.interactiveMessage || msg.templateMessage?.interactiveMessageTemplate;
  const ht = msg.templateMessage?.hydratedTemplate || msg.templateMessage?.hydratedFourRowTemplate || msg.templateMessage?.fourRowTemplate;
  const text = msg.conversation || msg.extendedTextMessage?.text
    || msg.buttonsResponseMessage?.selectedDisplayText || msg.listResponseMessage?.title || msg.templateButtonReplyMessage?.selectedDisplayText
    || msg.interactiveResponseMessage?.body?.text
    || (im ? [im.header?.title, im.body?.text, im.footer?.text].filter(Boolean).join("\n") : "")
    || (ht ? [ht.hydratedTitleText, ht.hydratedContentText || ht.contentText, ht.hydratedFooterText].filter(Boolean).join("\n") : "")
    || (msg.listMessage ? [msg.listMessage.title, msg.listMessage.description].filter(Boolean).join("\n") : "")
    || (msg.callLogMesssage ? callLogText(msg.callLogMesssage) : "")
    || (poll ? `📊 Poll: ${poll.name || ""}\n${bullet(poll.options)}`.trim() : "")
    || (msg.eventMessage ? `📅 Event: ${msg.eventMessage.name || ""}${msg.eventMessage.description ? `\n${msg.eventMessage.description}` : ""}` : "")
    || (msg.productMessage ? `🛍 ${msg.productMessage.product?.title || "Product"}${msg.productMessage.body ? `\n${msg.productMessage.body}` : ""}` : "")
    || (msg.orderMessage ? `🧾 Order · ${msg.orderMessage.itemCount ?? ""} item(s)${msg.orderMessage.message ? `\n${msg.orderMessage.message}` : ""}` : "")
    || (msg.groupInviteMessage ? `[group invite] ${msg.groupInviteMessage.groupName || ""}`.trim() : "")
    || (msg.requestPaymentMessage || msg.sendPaymentMessage ? "[payment]" : "")
    || (msg.contactsArrayMessage ? `[contacts] ${(msg.contactsArrayMessage.contacts || []).map((c) => c.displayName).filter(Boolean).join(", ")}`.trim() : "");
  if (text) return text;
  if (msg.imageMessage) return "[image]";
  if (msg.audioMessage) return "[voice note]";
  if (msg.documentMessage) return "[document]";
  if (msg.videoMessage || msg.ptvMessage) return "[video]";
  if (msg.stickerMessage) return "[sticker]";
  if (msg.stickerPackMessage) return "[sticker pack]";
  if (loc) return `📍 ${msg.liveLocationMessage ? "Live location" : "Location"}${loc.name ? ` · ${loc.name}` : ""}${loc.address ? ` · ${loc.address}` : ""}${mapsLink(loc)}`;
  if (msg.contactMessage) return `[contact] ${msg.contactMessage.displayName || ""}`.trim();
  const types = Object.keys(msg).filter((k) => !SILENT_TYPES.has(k));
  if (!types.length) return null;
  log.info({ types }, "unsupported message type"); // type names only, never content
  return "[unsupported message — see the phone]";
}

// Monitored lines: "delete for everyone" (protocol REVOKE = 0) and edits (MESSAGE_EDIT = 14) in a 1:1 chat → the CRM
// raises an alert quoting the original (which it keeps). Returns true when `m` was such a protocol message.
function reportDeleteOrEdit(m) {
  const pm = normalizeMessageContent(m.message)?.protocolMessage;
  if (!pm || (pm.type !== 0 && pm.type !== 14) || !pm.key?.id) return false;
  (async () => {
    const jid = await chatJid(m.key);
    if (!jid) return; // group / broadcast / unresolvable
    let text;
    if (pm.type === 14 && pm.editedMessage) { const em = normalizeMessageContent(pm.editedMessage) || pm.editedMessage; text = describe(em) ?? undefined; }
    await forwardEvent({ type: "monitor", event: pm.type === 0 ? "deleted" : "edited", chat: jid.split("@")[0], id: String(pm.key.id), fromMe: Boolean(m.key.fromMe), ...(text ? { text } : {}) });
  })().catch((err) => log.warn({ err: String(err) }, "delete/edit report failed"));
  return true;
}

// ── Contact names → CRM ──────────────────────────────────────────────────────────────────────────────────────────
// The name saved in this phone's contacts (`name`) and the contact's own WhatsApp name (`notify`) arrive through
// contacts.upsert / contacts.update / history sync. They are batched and sent as {type:"contacts"} so the inbox can
// show names instead of numbers. Once a day per line the contact list is re-read from WhatsApp (app-state resync)
// so names saved before this feature existed arrive too. WHATSAPP_QR_CONTACT_SYNC=off disables the daily re-read.
const CONTACT_SYNC = !/^(0|false|no|off)$/i.test(String(process.env.WHATSAPP_QR_CONTACT_SYNC || ""));
const pendingContacts = new Map(); // digits → { phone, name?, notify? }
let contactsTimer = null;
const lidToPn = new Map(); // "…@lid" → digits, learnt from contact events (WhatsApp lists many contacts only by LID)
const bareJid = (j) => String(j).replace(/:\d+@/, "@");
async function contactPhone(c) {
  for (const j of [c.phoneNumber, c.id, c.jid]) if (typeof j === "string" && j.endsWith("@s.whatsapp.net")) return j.split("@")[0].split(":")[0];
  for (const j of [c.id, c.lid]) {
    if (typeof j === "string" && j.endsWith("@lid")) {
      const known = lidToPn.get(bareJid(j));
      if (known) return known;
      try { const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(j); if (pn) return String(pn).split("@")[0].split(":")[0]; } catch {}
    }
  }
  return "";
}
/** A contact event that names both its LID and its phone number teaches us (and Baileys' mapping store) the pair. */
async function learnLid(c) {
  const lid = [c.lid, c.id].find((j) => typeof j === "string" && j.endsWith("@lid"));
  const pnJid = [c.phoneNumber, c.id, c.jid].find((j) => typeof j === "string" && j.endsWith("@s.whatsapp.net"));
  if (!lid || !pnJid || lidToPn.has(bareJid(lid))) return;
  lidToPn.set(bareJid(lid), pnJid.split("@")[0].split(":")[0]);
  try { await sock?.signalRepository?.lidMapping?.storeLIDPNMappings?.([{ lid: bareJid(lid), pn: bareJid(pnJid) }]); } catch {}
}
async function queueContacts(list) {
  for (const c of list || []) {
    if (c) await learnLid(c);
    const name = typeof c?.name === "string" ? c.name.trim() : "", notify = typeof (c?.notify ?? c?.verifiedName) === "string" ? String(c.notify ?? c.verifiedName).trim() : "";
    if (!name && !notify) continue;
    const phone = await contactPhone(c);
    if (!/^\d{8,15}$/.test(phone)) continue;
    const prev = pendingContacts.get(phone) || { phone };
    pendingContacts.set(phone, { ...prev, ...(name ? { name: name.slice(0, 120) } : {}), ...(notify ? { notify: notify.slice(0, 120) } : {}) });
  }
  if (pendingContacts.size && !contactsTimer) contactsTimer = setTimeout(flushContacts, 3000);
}
async function flushContacts() {
  contactsTimer = null;
  const items = [...pendingContacts.values()];
  pendingContacts.clear();
  for (let i = 0; i < items.length; i += 500) await forwardEvent({ type: "contacts", items: items.slice(i, i + 500) });
  if (items.length) log.info({ contacts: items.length }, "contact names sent to the CRM");
  // New LID ↔ number pairs may resolve blocked contacts that had no number before.
  if (MONITORED && items.length) { clearTimeout(blockResendTimer); blockResendTimer = setTimeout(() => { sendBlocklist(); }, 15_000); }
}
let blockResendTimer = null;
async function syncContactsDaily() {
  if (!CONTACT_SYNC || state.conn !== "open" || !sock?.resyncAppState) return;
  if (meta.contactsFullSyncAt && meta.contactsSyncedAt && Date.now() - meta.contactsSyncedAt < 86_400_000) return;
  try {
    // Contacts live in the critical_unblock_low app-state collection. The FIRST time, read it from scratch (drop the
    // stored version, exactly what a fresh link does): names saved before this feature were only in the snapshot
    // downloaded at link time, when nothing listened for them. Later days only fetch changes.
    if (!meta.contactsFullSyncAt && sock.authState?.keys) {
      await sock.authState.keys.set({ "app-state-sync-version": { critical_unblock_low: null } });
      log.info("contact list: full re-read from scratch (first time)");
    }
    await sock.resyncAppState(["critical_unblock_low"], true);
    if (!meta.contactsFullSyncAt) { meta.contactsFullSyncAt = Date.now(); saveMeta(meta); }
    meta.contactsSyncedAt = Date.now(); saveMeta(meta);
    log.info("contact list re-read from WhatsApp");
  } catch (err) { log.warn({ err: String(err) }, "contact list re-read failed — will retry tomorrow"); meta.contactsSyncedAt = Date.now(); saveMeta(meta); }
}

// ── Blocked clients (monitored lines) ────────────────────────────────────────────────────────────────────────────
// Live block / unblock from the phone (blocklist.update) plus the full list on connect and every 30 min, so a
// block made while the CRM or this service was down is still reported. Numbers only — WhatsApp gives no reason.
async function blockNumbers(jids) {
  const out = [];
  for (const j of jids || []) { const n = await contactPhone({ id: String(j) }); if (n) out.push(n); }
  return out;
}
async function sendBlocklist() {
  if (!MONITORED || state.conn !== "open" || !sock?.fetchBlocklist) return;
  try {
    const jids = await sock.fetchBlocklist();
    const numbers = await blockNumbers(jids);
    if (numbers.length < jids.length) log.warn({ blocked: jids.length, withNumber: numbers.length }, "some blocked contacts have no known number yet");
    await forwardEvent({ type: "blocklist", mode: "set", numbers, total: jids.length });
  }
  catch (err) { log.warn({ err: String(err) }, "block list fetch failed"); }
}
if (MONITORED) setInterval(() => { sendBlocklist(); }, 30 * 60_000).unref();

let historyQueue = Promise.resolve();
const liveCalls = new Map(); // call id → { isVideo, at, acceptedAt }

/** Phone-number JID of a 1:1 chat (resolving @lid), or "" for groups / broadcasts / unresolvable chats. */
async function chatJid(key) {
  // Every message that names both the chat's LID and its number teaches the pair (resolves blocked LID-only contacts).
  if (key?.remoteJid?.endsWith("@lid")) { const pn = [key.remoteJidAlt, key.participantPn].find((j) => j?.endsWith("@s.whatsapp.net")); if (pn) learnLid({ lid: key.remoteJid, phoneNumber: pn }).catch(() => {}); }
  const direct = [key.remoteJidAlt, key.participantPn, key.remoteJid].find((j) => j?.endsWith("@s.whatsapp.net"));
  if (direct) return direct;
  if (key.remoteJid?.endsWith("@lid")) {
    try { const pn = await sock.signalRepository?.lidMapping?.getPNForLID(key.remoteJid); if (pn) return String(pn).replace(/:\d+@/, "@"); } catch {}
  }
  return "";
}

/** Forwards one message (either direction) to the CRM. Returns true when forwarded. */
async function mirror(m, extra = {}) {
  if (!m?.key?.id) return false;
  if (!m.message) {
    const stub = CALL_STUBS[Number(m.messageStubType)];
    if (!stub) return false;
    m = { ...m, message: { conversation: `📞 ${stub}` } };
  }
  const jid = await chatJid(m.key);
  if (!jid) return false;
  // Unwrap disappearing / view-once / edited / template wrappers (and animated stickers) so their text and media still show.
  let msg = extractMessageContent(m.message) || normalizeMessageContent(m.message) || m.message;
  if (msg.lottieStickerMessage?.message) msg = msg.lottieStickerMessage.message;
  // Deletes ("delete for everyone"), edits and reactions are NOT forwarded: the CRM keeps the original
  // message until someone deletes it in the CRM (monitoring of the sales numbers).
  if (msg.protocolMessage || msg.reactionMessage) return false;
  const body = describe(msg);
  if (body == null) return false; // album container, pin, poll vote, key exchange… — nothing to show
  const ts = Number(m.messageTimestamp?.toNumber?.() ?? m.messageTimestamp ?? 0) * 1000;
  const ageDays = ts ? (Date.now() - ts) / 86_400_000 : 0;
  if (extra.history && ageDays > HISTORY_DAYS) return false;
  const kind = msg.imageMessage ? "image" : msg.audioMessage ? "audio" : msg.videoMessage || msg.ptvMessage ? "video" : msg.documentMessage ? "document" : msg.stickerMessage ? "sticker" : null;
  const inner = kind && (msg[`${kind}Message`] || (kind === "video" ? msg.ptvMessage : null));
  const caption = inner?.caption || "";
  let media, note = "";
  if (kind && extra.history && ageDays > HISTORY_MEDIA_DAYS && !FULL_MEDIA.has(jid.split("@")[0])) note = " (older media — see the phone)";
  else if (kind) {
    try {
      // reuploadRequest: old media has expired on WhatsApp's servers — ask the phone to upload it again.
      const buf = await downloadMediaMessage({ ...m, message: msg }, "buffer", {}, { reuploadRequest: sock.updateMediaMessage, logger: log });
      if (buf?.length && buf.length <= MAX_MEDIA) {
        media = { kind, mime: inner?.mimetype || "", filename: inner?.fileName || "", b64: buf.toString("base64") };
      } else if (buf?.length) note = ` (${(buf.length / 1048576).toFixed(1)} MB — too large to save, see the phone)`;
    } catch (err) { log.warn({ err: String(err) }, "media download failed — forwarding text only"); note = " (media no longer available)"; }
  }
  const pushName = !m.key.fromMe && typeof m.pushName === "string" && m.pushName.trim() ? m.pushName.trim().slice(0, 120) : undefined; // the customer's own WhatsApp name
  await forwardInbound(jid.split("@")[0], media ? caption : `${body}${caption && body !== caption ? ` ${caption}` : ""}${note}`, m.key.id, media, Boolean(m.key.fromMe), { ...extra, ...(ts ? { ts } : {}), ...(pushName ? { pushName } : {}) });
  return true;
}

// ── Paced send queue ─────────────────────────────────────────────────────────
let chain = Promise.resolve();
const sentIds = new Set(); // ids this service sent (bounded) — so their own echo isn't mirrored back as "sent from phone"
const rememberSent = (id) => { if (!id) return; sentIds.add(id); if (sentIds.size > 2000) sentIds.delete(sentIds.values().next().value); };
function enqueueSend(to, body, mediaUrl, mediaKind) {
  const job = chain.then(async () => {
    const today = new Date().toDateString();
    if (state.day !== today) { state.day = today; state.sentToday = 0; }
    if (state.conn !== "open") throw new Error(`WhatsApp not connected (${state.conn})`);
    const cap = effectiveCap();
    if (state.sentToday >= cap) throw new Error(`Daily cap of ${cap} reached${cap < DAILY_CAP ? " (number warm-up limit)" : ""}`);
    const [hit] = (await sock.onWhatsApp(to)) || [];
    if (!hit?.exists) throw new Error("Number is not on WhatsApp");
    const content = !mediaUrl ? { text: body }
      : mediaKind === "image" ? { image: { url: mediaUrl }, caption: body }
      : mediaKind === "video" ? { video: { url: mediaUrl }, caption: body }
      : { document: { url: mediaUrl }, caption: body, fileName: decodeURIComponent(mediaUrl.split("?")[0].split("/").pop() || "file"), mimetype: "application/octet-stream" };
    // Look human: "typing…" for a moment proportional to the message length before it lands.
    try {
      await sock.presenceSubscribe(hit.jid);
      await sock.sendPresenceUpdate("composing", hit.jid);
      await sleep(Math.min(5000, 700 + (body?.length || 20) * 35 + Math.random() * 900));
      await sock.sendPresenceUpdate("paused", hit.jid);
    } catch { /* presence is cosmetic — never block the send */ }
    const res = await sock.sendMessage(hit.jid, content);
    rememberSent(res?.key?.id);
    state.sentToday++;
    await sleep(MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS));
    return res?.key?.id;
  });
  chain = job.catch(() => {});
  return job;
}

// ── HTTP ─────────────────────────────────────────────────────────────────────
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
const readJson = (req) => new Promise((resolve, reject) => {
  let d = ""; req.on("data", (c) => { d += c; if (d.length > 100_000) reject(new Error("too large")); });
  req.on("end", () => { try { resolve(JSON.parse(d || "{}")); } catch (e) { reject(e); } });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (!authed(req, url)) return json(res, 401, { ok: false, error: "unauthorized" });

    if (req.method === "GET" && url.pathname === "/") {
      const img = state.qr ? await QRCode.toDataURL(state.qr, { width: 320, margin: 1 }) : null;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv=refresh content=5>
<title>WhatsApp link</title><body style="font-family:system-ui;background:#0d1420;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center">
<div><h2>KVL WhatsApp</h2>${state.conn === "open"
  ? `<p style="color:#34d399">✅ Connected as ${state.me?.split(":")[0] ?? "your number"}</p><p>Sent today: ${state.sentToday}/${effectiveCap()}</p>`
  : img ? `<img src="${img}" width=320 height=320 style="background:#fff;padding:8px;border-radius:12px"><p>WhatsApp ▸ Settings ▸ Linked devices ▸ Link a device</p>`
  : `<p>Status: ${state.conn}… (page refreshes automatically)</p>`}</div></body>`);
    }
    if (req.method === "GET" && url.pathname === "/qr") {
      const qr = state.qr ? await QRCode.toDataURL(state.qr, { width: 280, margin: 1 }) : null;
      return json(res, 200, { ok: true, line: LINE, state: state.conn, me: state.me, qr, sentToday: state.sentToday, dailyCap: effectiveCap() });
    }
    if (req.method === "GET" && url.pathname === "/status") {
      const w = warmupCap();
      return json(res, 200, { ok: true, line: LINE, state: state.conn, me: state.me, sentToday: state.sentToday, dailyCap: effectiveCap(), maxCap: DAILY_CAP, warmup: Number.isFinite(w) && w < DAILY_CAP, linkedDays: meta.firstLinkedAt ? Math.floor((Date.now() - meta.firstLinkedAt) / 86_400_000) : null, receiveOnly: RECEIVE_ONLY, manualOnly: MANUAL_ONLY, phoneActiveAt: meta.phoneActiveAt ?? null, ...(PRIVACY_GUARD ? { privacy } : {}), ...(WATCH.length ? { watched, presenceSeen } : {}) });
    }

    if (RECEIVE_ONLY && req.method === "POST" && (url.pathname === "/send" || url.pathname === "/delete")) return json(res, 403, { ok: false, error: RECEIVE_ONLY_ERROR });
    if (req.method === "POST" && url.pathname === "/send") {
      const { to, body = "", mediaUrl, mediaKind, manual } = await readJson(req);
      if (MANUAL_ONLY && manual !== true) return json(res, 403, { ok: false, error: MANUAL_ONLY_ERROR });
      if (!/^\d{8,15}$/.test(String(to || "")) || typeof body !== "string" || (!body && !mediaUrl)) return json(res, 400, { ok: false, error: "need digits-only 'to' and 'body' (or mediaUrl)" });
      if (mediaUrl && !/^https:\/\//.test(String(mediaUrl))) return json(res, 400, { ok: false, error: "mediaUrl must be https" });
      try { return json(res, 200, { ok: true, id: await enqueueSend(to, body, mediaUrl, mediaKind) }); }
      catch (err) { return json(res, 502, { ok: false, error: String(err.message || err) }); }
    }
    if (req.method === "POST" && url.pathname === "/pair") {
      const { phone } = await readJson(req);
      const digits = String(phone || "").replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(digits)) return json(res, 400, { ok: false, error: "phone must be 8-15 digits with country code, e.g. 919812345678" });
      if (state.conn === "open") return json(res, 409, { ok: false, error: "already linked" });
      // WhatsApp only issues a code once the socket has finished its handshake (that is when a QR is offered), so wait for that.
      const ready = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (state.qr && sock) return true; await new Promise((r) => setTimeout(r, 400)); } return false; };
      let lastErr = "";
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!(await ready(12_000))) { lastErr = "WhatsApp is not reachable from the server yet — try again in a few seconds"; continue; }
        try {
          const raw = await sock.requestPairingCode(digits);
          return json(res, 200, { ok: true, code: String(raw).replace(/(.{4})(.{4})/, "$1-$2") });
        } catch (err) { lastErr = String(err.message || err); await new Promise((r) => setTimeout(r, 2500)); }
      }
      return json(res, 502, { ok: false, error: `could not get a pairing code: ${lastErr}` });
    }
    if (req.method === "POST" && url.pathname === "/delete") { // "delete for everyone" for a message this number sent
      const { to, id } = await readJson(req);
      if (!/^\d{8,15}$/.test(String(to || "")) || !/^[A-Za-z0-9]{6,64}$/.test(String(id || ""))) return json(res, 400, { ok: false, error: "need digits-only 'to' and the message id" });
      if (state.conn !== "open") return json(res, 503, { ok: false, error: `WhatsApp not connected (${state.conn})` });
      try {
        const [hit] = (await sock.onWhatsApp(String(to))) || [];
        const jid = hit?.jid || `${to}@s.whatsapp.net`;
        await sock.sendMessage(jid, { delete: { remoteJid: jid, fromMe: true, id: String(id) } });
        return json(res, 200, { ok: true });
      } catch (err) { return json(res, 502, { ok: false, error: String(err.message || err) }); }
    }
    if (req.method === "POST" && url.pathname === "/history") { // ask the phone for a chat's older messages (arrive via messaging-history.set)
      // `lid: true` asks with the chat's @lid JID instead: phones that keep a chat under its LID ignore a request
      // made with the phone-number JID.
      const { to, id, fromMe, ts, count = 100, lid = false } = await readJson(req);
      if (!/^\d{8,15}$/.test(String(to || "")) || !/^[A-Za-z0-9]{6,64}$/.test(String(id || ""))) return json(res, 400, { ok: false, error: "need digits-only 'to' and an anchor message id" });
      if (!IMPORT_HISTORY) return json(res, 403, { ok: false, error: "history import is only enabled on receive-only lines" });
      if (state.conn !== "open") return json(res, 503, { ok: false, error: `WhatsApp not connected (${state.conn})` });
      try {
        let remoteJid = `${to}@s.whatsapp.net`;
        if (lid) {
          const l = await sock.signalRepository?.lidMapping?.getLIDForPN(remoteJid).catch(() => null);
          if (!l) return json(res, 404, { ok: false, error: "no LID known for this number" });
          remoteJid = String(l).replace(/:\d+@/, "@");
        }
        await sock.fetchMessageHistory(Math.min(Math.max(Number(count) || 100, 1), 200), { remoteJid, id: String(id), fromMe: Boolean(fromMe) }, Number(ts) || Date.now());
        log.info({ remoteJid, count }, "asked the phone for older history");
        return json(res, 200, { ok: true, remoteJid });
      } catch (err) { return json(res, 502, { ok: false, error: String(err.message || err) }); }
    }
    if (req.method === "POST" && url.pathname === "/logout") { await sock?.logout().catch(() => {}); return json(res, 200, { ok: true }); }
    return json(res, 404, { ok: false, error: "not_found" });
  } catch (err) { log.error({ err: String(err) }, "request failed"); return json(res, 500, { ok: false, error: "internal_error" }); }
}).listen(PORT, () => log.info(`WhatsApp QR service on :${PORT}`));

start().catch((err) => { log.error({ err: String(err) }, "startup failed"); process.exit(1); });
