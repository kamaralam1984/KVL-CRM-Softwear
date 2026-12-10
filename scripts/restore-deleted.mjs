#!/usr/bin/env node
// Brings back WhatsApp inbox data that was deleted (from the deleted_records archive — see lib/db/schema.sql).
//
//   node --env-file=.env.local scripts/restore-deleted.mjs list [--table messages|conversations|wa_media] [--since 2026-12-01] [--phone 98123] [--limit 50]
//   node --env-file=.env.local scripts/restore-deleted.mjs restore <archive id> [<archive id> …]
//   node --env-file=.env.local scripts/restore-deleted.mjs restore-conversation <conversation uuid>
//        (the conversation + every message deleted with it or from it)
//
// Restoring never overwrites: a row whose id exists again is skipped. All restores of one run happen in ONE
// transaction (all or nothing). The archive row stays, so a restore can be checked and repeated safely.
// Never prints the connection string.
import pg from "pg";

const ORDER = ["conversations", "messages", "wa_media"]; // parents before children (messages → conversations FK)
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set (use --env-file=.env.local)."); process.exit(1); }
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
const UUID = /^[0-9a-f-]{36}$/i;

const client = new pg.Client({ connectionString: url, ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: false } : undefined });

function summary(r) {
  const d = r.data || {};
  const what = r.table_name === "messages" ? `${d.direction ?? ""} ${String(d.body ?? "").replace(/\s+/g, " ").slice(0, 60)}`
    : r.table_name === "conversations" ? `${d.contact_name ?? ""} ${d.contact_phone ?? ""} (line ${d.wa_line ?? "-"})`
    : `${d.mime ?? ""} ${d.filename ?? ""} ${d.size ?? ""} bytes`;
  return `#${r.id}  ${new Date(r.deleted_at).toISOString().replace("T", " ").slice(0, 19)}  ${r.table_name.padEnd(13)} ${String(r.record_id).slice(0, 8)}  ${what.trim()}`;
}

/** Inserts archived rows back (parents first), skipping ids that exist. Returns counts per table. */
async function restoreRows(rows) {
  const done = {};
  rows.sort((a, b) => ORDER.indexOf(a.table_name) - ORDER.indexOf(b.table_name) || Number(a.id) - Number(b.id));
  await client.query("begin");
  try {
    for (const r of rows) {
      if (!ORDER.includes(r.table_name)) throw new Error(`unsupported table ${r.table_name}`);
      // Table name comes from the allowlist above, never from user input.
      const res = await client.query(
        `insert into ${r.table_name} select * from jsonb_populate_record(null::${r.table_name}, $1::jsonb) on conflict (id) do nothing`,
        [JSON.stringify(r.data)],
      );
      done[r.table_name] = (done[r.table_name] ?? 0) + res.rowCount;
    }
    await client.query("commit");
  } catch (err) { await client.query("rollback"); throw err; }
  return done;
}

try {
  await client.connect();
  if (cmd === "list") {
    const where = [], args = [];
    const table = flag("table"), since = flag("since"), phone = flag("phone");
    if (table) { if (!ORDER.includes(table)) throw new Error(`--table must be one of ${ORDER.join(", ")}`); args.push(table); where.push(`table_name = $${args.length}`); }
    if (since) { args.push(since); where.push(`deleted_at >= $${args.length}::timestamptz`); }
    if (phone) { args.push(`%${phone.replace(/\D/g, "")}%`); where.push(`(data->>'contact_phone' like $${args.length} or data->>'conversation_id' in (select record_id from deleted_records where table_name = 'conversations' and data->>'contact_phone' like $${args.length}))`); }
    args.push(Math.min(Number(flag("limit") ?? 50) || 50, 1000));
    // wa_media rows carry the file itself — list them without it.
    const { rows } = await client.query(
      `select id, table_name, record_id, deleted_at, case when table_name = 'wa_media' then data - 'data_b64' else data end as data
         from deleted_records ${where.length ? `where ${where.join(" and ")}` : ""} order by deleted_at desc limit $${args.length}`, args);
    if (!rows.length) console.log("Nothing deleted matches.");
    for (const r of rows) console.log(summary(r));
  } else if (cmd === "restore") {
    const ids = rest.filter((x) => /^\d+$/.test(x));
    if (!ids.length) throw new Error("give one or more archive ids (the #numbers from `list`)");
    const { rows } = await client.query("select id, table_name, record_id, data from deleted_records where id = any($1::bigint[])", [ids]);
    if (rows.length !== ids.length) throw new Error(`only ${rows.length} of ${ids.length} archive ids exist`);
    console.log("Restored:", await restoreRows(rows));
  } else if (cmd === "restore-conversation") {
    const conv = rest[0];
    if (!UUID.test(String(conv ?? ""))) throw new Error("give the conversation id (uuid)");
    const { rows } = await client.query(
      `select distinct on (table_name, record_id) id, table_name, record_id, data from deleted_records
        where (table_name = 'conversations' and record_id = $1) or (table_name = 'messages' and data->>'conversation_id' = $1)
        order by table_name, record_id, deleted_at desc`, [conv]);
    if (!rows.length) throw new Error("nothing archived for that conversation");
    const exists = (await client.query("select 1 from conversations where id = $1", [conv])).rowCount > 0;
    if (!exists && !rows.some((r) => r.table_name === "conversations")) throw new Error("the conversation itself is not archived and does not exist — restore it first");
    console.log("Restored:", await restoreRows(rows));
  } else {
    console.log("usage: restore-deleted.mjs list [--table t] [--since date] [--phone digits] [--limit n] | restore <id…> | restore-conversation <uuid>");
    process.exitCode = 2;
  }
} catch (err) {
  console.error("Failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
