#!/usr/bin/env node
// Re-asks the phone for messages the CRM stored as "[message]" / "[unsupported message …]" (types an older line
// couldn't read), so the line — which reads them now — sends them again and the CRM fills in the real text
// (lib/actions/conversations.ts recordHistoryMessage repairs a placeholder on a duplicate).
// Runs on the server next to the CRM:
//
//   node --env-file=.env.local scripts/wa-repair-placeholders.mjs [line]      (no line = every connected line)
//
// For each chat it walks its placeholders newest → oldest and asks for the 50 messages before the message right
// after one (both the phone-number and the @lid form of the chat); one request covers nearby placeholders too.
// Never sends anything to a contact. Never prints secrets or message text.
import pg from "pg";

const only = process.argv[2] ? Number(process.argv[2]) : null;
const urls = [process.env.WHATSAPP_QR_URL, ...String(process.env.WHATSAPP_QR_BACKUP_URLS || "").split(",")].map((u) => (u || "").trim()).filter(Boolean);
const secret = process.env.WHATSAPP_QR_SECRET;
if (!secret || !process.env.DATABASE_URL || !urls.length) { console.error("needs DATABASE_URL, WHATSAPP_QR_SECRET and WHATSAPP_QR_URL in the env"); process.exit(1); }
const PLACEHOLDER = String.raw`^(\[message\]( \(.*\))?|\[unsupported message[^\]]*\])$`;
const WINDOW = 50;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const placeholders = async () => Number((await db.query("select count(*) n from messages where btrim(body) ~ $1", [PLACEHOLDER])).rows[0].n);

const lineState = new Map();
async function connected(line) {
  if (!lineState.has(line)) {
    const st = await fetch(`${urls[line - 1]}/status`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(8_000) })
      .then((r) => r.json()).catch(() => ({}));
    lineState.set(line, st.state === "open");
  }
  return lineState.get(line);
}
const ask = (line, phone, a, lid) => fetch(`${urls[line - 1]}/history`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
  body: JSON.stringify({ to: phone, id: a.provider_message_id, fromMe: a.direction === "outbound", ts: new Date(a.created_at).getTime(), count: WINDOW, lid }),
}).then((r) => r.json()).catch((e) => ({ ok: false, error: String(e) }));

const chats = (await db.query(
  `select distinct v.id, v.contact_phone, coalesce(v.wa_line, 1) line from conversations v join messages m on m.conversation_id = v.id
    where v.channel = 'whatsapp' and btrim(m.body) ~ $1 and v.contact_phone ~ '^\\+?\\d{8,15}$'`, [PLACEHOLDER])).rows
  .filter((c) => !only || Number(c.line) === only);
const before = await placeholders();
console.log(`${before} placeholders; ${chats.length} chats to ask${only ? ` (line ${only})` : ""}`);

let requests = 0;
for (const c of chats) {
  const line = Number(c.line), phone = c.contact_phone.replace(/\D/g, "");
  if (!urls[line - 1] || !(await connected(line))) { console.log(`${phone}: line ${line} not connected — skipped`); continue; }
  const msgs = (await db.query(
    `select provider_message_id, direction, created_at, btrim(body) ~ $2 ph from messages
      where conversation_id = $1 order by created_at desc`, [c.id, PLACEHOLDER])).rows;
  let coveredDownTo = Infinity; // index (newest = 0) the last request reached
  let asked = 0;
  for (let i = 0; i < msgs.length; i++) {
    if (!msgs[i].ph || i <= coveredDownTo && coveredDownTo !== Infinity) continue;
    // anchor: the nearest newer message with a WhatsApp id (the request returns messages before it)
    let j = i - 1;
    while (j >= 0 && !/^[A-Za-z0-9]{6,64}$/.test(msgs[j].provider_message_id || "")) j--;
    if (j < 0) continue; // the newest message itself — nothing newer to anchor on
    await ask(line, phone, msgs[j], false);
    await ask(line, phone, msgs[j], true);
    requests += 2; asked++;
    coveredDownTo = j + WINDOW;
    await sleep(4_000);
  }
  if (asked) console.log(`${phone} (line ${line}): ${asked} request(s)`);
}
console.log(`asked ${requests} times; waiting for the lines to send the messages back…`);
let last = before;
for (let t = 0, still = 0; t < 30 && still < 3; t++) { await sleep(20_000); const n = await placeholders(); still = n === last ? still + 1 : 0; last = n; }
console.log(`done — placeholders ${before} → ${last}`);
await db.end();
