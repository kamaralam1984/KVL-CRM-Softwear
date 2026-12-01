#!/usr/bin/env node
// Pulls a WhatsApp chat's history from the phone into the CRM, as far back as the phone still has it.
// Runs on the server next to the CRM, for a QR line that imports history (a receive-only / monitoring line):
//
//   node --env-file=.env.local scripts/wa-backfill-chat.mjs <phone digits> [line=3] [lid]
//
// Pass `lid` when the phone ignores the request (it keeps that chat under its @lid JID).
//
// Each round asks the phone (POST <line>/history) for up to 200 messages older than the OLDEST one the CRM has for
// that chat, waits until they have been imported, and repeats until a round brings nothing older. Never sends
// anything to the contact. Never prints secrets.
import pg from "pg";

const phone = String(process.argv[2] || "").replace(/\D/g, "");
const line = Number(process.argv[3] || 3);
const useLid = process.argv[4] === "lid";
if (!/^\d{8,15}$/.test(phone)) { console.error("usage: wa-backfill-chat.mjs <phone digits> [line]"); process.exit(1); }
const urls = [process.env.WHATSAPP_QR_URL, ...String(process.env.WHATSAPP_QR_BACKUP_URLS || "").split(",")].map((u) => (u || "").trim()).filter(Boolean);
const lineUrl = urls[line - 1];
const secret = process.env.WHATSAPP_QR_SECRET;
if (!lineUrl || !secret || !process.env.DATABASE_URL) { console.error("needs DATABASE_URL, WHATSAPP_QR_SECRET and the line URL in the env"); process.exit(1); }

const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function oldest() {
  const { rows } = await db.query(
    `select m.provider_message_id id, m.direction, m.sent_by, m.created_at
       from messages m join conversations c on c.id = m.conversation_id
      where c.channel = 'whatsapp' and regexp_replace(c.contact_phone, '\\D', '', 'g') = $1
        and m.provider_message_id ~ '^[A-Za-z0-9]{6,64}$'
      order by m.created_at asc limit 1`, [phone]);
  return rows[0] || null;
}
const count = async () => Number((await db.query(
  `select count(*) n from messages m join conversations c on c.id = m.conversation_id
    where c.channel = 'whatsapp' and regexp_replace(c.contact_phone, '\\D', '', 'g') = $1`, [phone])).rows[0].n);

let idle = 0;
for (let round = 1; idle < 2; round++) {
  const anchor = await oldest();
  if (!anchor) { console.log("no message from this chat in the CRM yet — wait for the first sync after linking"); break; }
  const before = await count();
  const res = await fetch(`${lineUrl}/history`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    body: JSON.stringify({ to: phone, id: anchor.id, fromMe: anchor.direction === "outbound", ts: new Date(anchor.created_at).getTime(), count: 200, lid: useLid }),
  }).then((r) => r.json()).catch((e) => ({ ok: false, error: String(e) }));
  if (!res.ok) { console.log(`round ${round}: line said ${res.error || "error"}`); break; }
  // wait until the import settles (the line forwards ~100 messages/min)
  let last = before, still = 0;
  for (let t = 0; t < 40 && still < 3; t++) { await sleep(10_000); const n = await count(); still = n === last ? still + 1 : 0; last = n; }
  const after = await oldest();
  const added = last - before;
  console.log(`round ${round}: +${added} messages, oldest now ${after ? new Date(after.created_at).toISOString() : "?"}`);
  idle = added > 0 && after?.id !== anchor.id ? 0 : idle + 1;
}
console.log(`done — ${await count()} messages in the CRM for ${phone}`);
await db.end();
