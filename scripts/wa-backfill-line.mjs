#!/usr/bin/env node
// Pulls the history of EVERY chat on a monitoring QR line from the phone into the CRM, back to <days> ago.
// Runs on the server next to the CRM:
//
//   node --env-file=.env.local scripts/wa-backfill-line.mjs [line=3] [days=90]
//
// For each 1:1 chat of that line (newest first) it asks the phone (POST <line>/history) for 200 messages older than
// the oldest one the CRM has, waits for the import to settle, and repeats until the cutoff is reached or the phone
// sends nothing older. Media inside WHATSAPP_QR_HISTORY_MEDIA_DAYS is downloaded by the line. Already-imported
// messages are skipped by the CRM (provider_message_id) — except that one stored as "[message]" (a type the line
// couldn't read then) gets its real text, so each chat's latest 200 messages are asked for once more first.
// A chat the phone keeps under its @lid id ignores a phone-number request, so an unanswered request is repeated
// with lid:true. Never sends anything to a contact. Never prints secrets.
// For one chat only, use scripts/wa-backfill-chat.mjs.
import pg from "pg";

const line = Number(process.argv[2] || 3);
const days = Number(process.argv[3] || 90);
if (!Number.isInteger(line) || line < 1 || !(days > 0)) { console.error("usage: wa-backfill-line.mjs [line] [days]"); process.exit(1); }
const urls = [process.env.WHATSAPP_QR_URL, ...String(process.env.WHATSAPP_QR_BACKUP_URLS || "").split(",")].map((u) => (u || "").trim()).filter(Boolean);
const lineUrl = urls[line - 1];
const secret = process.env.WHATSAPP_QR_SECRET;
if (!lineUrl || !secret || !process.env.DATABASE_URL) { console.error("needs DATABASE_URL, WHATSAPP_QR_SECRET and the line URL in the env"); process.exit(1); }
const cutoff = new Date(Date.now() - days * 86_400_000);

const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chats = (await db.query(
  `select id, contact_phone from conversations
    where channel = 'whatsapp' and wa_line = $1 and contact_phone ~ '^\\+?\\d{8,15}$'
    order by last_message_at desc nulls last`, [line])).rows;
const oldest = async (cid) => (await db.query(
  `select provider_message_id id, direction, created_at from messages
    where conversation_id = $1 and provider_message_id ~ '^[A-Za-z0-9]{6,64}$' order by created_at asc limit 1`, [cid])).rows[0];
const count = async (cid) => Number((await db.query("select count(*) n from messages where conversation_id = $1", [cid])).rows[0].n);
const newest = async (cid) => (await db.query(
  `select provider_message_id id, direction, created_at from messages
    where conversation_id = $1 and provider_message_id ~ '^[A-Za-z0-9]{6,64}$' order by created_at desc limit 1`, [cid])).rows[0];
const ask = (phone, a, lid) => fetch(`${lineUrl}/history`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
  body: JSON.stringify({ to: phone, id: a.id, fromMe: a.direction === "outbound", ts: new Date(a.created_at).getTime(), count: 200, lid }),
}).then((r) => r.json()).catch((e) => ({ ok: false, error: String(e) }));
/** Wait until the import settles (the line forwards ~100 messages/min); returns the chat's message count. */
async function settle(cid, from) {
  let last = from, still = 0;
  for (let t = 0; t < 40 && still < 3; t++) { await sleep(10_000); const n = await count(cid); still = n === last ? still + 1 : 0; last = n; }
  return last;
}

console.log(`line ${line}: ${chats.length} chats, back to ${cutoff.toISOString().slice(0, 10)}`);
let total = 0;
for (const c of chats) {
  const phone = c.contact_phone.replace(/\D/g, "");
  const start = await count(c.id);
  // 1. Re-read the latest 200 (both id forms) so "[message]" rows get their real text.
  const top = await newest(c.id);
  if (top) { await ask(phone, top, false); await ask(phone, top, true); await settle(c.id, start); }
  // 2. Walk back in time; when the phone ignores a request, ask again with the chat's @lid id.
  let lid = false;
  for (let idle = 0, round = 1; idle < 2 && round <= 30; round++) {
    const a = await oldest(c.id);
    if (!a || a.created_at <= cutoff) break;
    const before = await count(c.id);
    const res = await ask(phone, a, lid);
    if (!res.ok) {
      console.log(`${phone}: line said ${res.error || "error"}`);
      if (/not connected/.test(res.error || "")) { await sleep(60_000); continue; }
      break;
    }
    const last = await settle(c.id, before);
    const after = await oldest(c.id);
    if (last > before && after?.id !== a.id) idle = 0;
    else if (!lid) lid = true; // no answer → same request with the @lid id before giving up
    else idle++;
  }
  const end = await count(c.id);
  total += end - start;
  const o = await oldest(c.id);
  console.log(`${phone}: +${end - start} (now ${end}, oldest ${o ? new Date(o.created_at).toISOString().slice(0, 10) : "?"})`);
}
console.log(`done — +${total} messages across ${chats.length} chats`);
await db.end();
