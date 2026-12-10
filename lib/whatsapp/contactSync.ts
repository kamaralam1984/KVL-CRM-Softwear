// Stores the names the WhatsApp lines report (saved contact names, profile names) and fills them into the
// matching inbox chats. Server-only. Never throws.
import { getDb, dbConfigured } from "@/lib/db";
import { bestName, cleanName, mayAutoRename, last10 } from "./contactNames";

export interface ContactNameItem { phone: string; savedName?: string | null; profileName?: string | null }

/** Saves names reported by a line (only the fields given; an empty field never erases a known name). */
export async function upsertContactNames(line: number, items: ContactNameItem[]): Promise<number> {
  if (!dbConfigured() || !items.length) return 0;
  const rows = items
    .map((i) => ({ phone: String(i.phone ?? "").replace(/\D/g, ""), saved: cleanName(i.savedName, i.phone), profile: cleanName(i.profileName, i.phone) }))
    .filter((r) => r.phone.length >= 8 && r.phone.length <= 15 && (r.saved || r.profile));
  if (!rows.length) return 0;
  const { error } = await getDb().sql(
    `insert into wa_contacts (line, phone, saved_name, profile_name, updated_at)
       select $1, x.phone, x.saved, x.profile, now() from jsonb_to_recordset($2::jsonb) as x(phone text, saved text, profile text)
     on conflict (line, phone) do update set
       saved_name   = coalesce(excluded.saved_name, wa_contacts.saved_name),
       profile_name = coalesce(excluded.profile_name, wa_contacts.profile_name),
       updated_at   = now()`,
    [line, JSON.stringify(rows)],
  );
  if (error) { console.error("[contacts] upsert failed:", error.message); return 0; }
  return rows.length;
}

/** Fills the best known name into the WhatsApp chats of these numbers (never over a name a person typed). Returns chats renamed. */
export async function applyContactNames(phones: string[]): Promise<number> {
  if (!dbConfigured()) return 0;
  const keys = [...new Set(phones.map(last10).filter((k) => k.length === 10))];
  if (!keys.length) return 0;
  const db = getDb();
  const ten = (col: string) => `right(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), 10)`;
  const [conv, wc, leads, custs] = await Promise.all([
    db.sql<{ id: string; contact_name: string | null; contact_name_auto: string | null; contact_phone: string | null; wa_line: number | null; k: string }>(
      `select id, contact_name, contact_name_auto, contact_phone, wa_line, ${ten("contact_phone")} k from conversations where channel = 'whatsapp' and ${ten("contact_phone")} = any($1)`, [keys]),
    db.sql<{ line: number; k: string; saved_name: string | null; profile_name: string | null; updated_at: string }>(
      `select line, right(phone, 10) k, saved_name, profile_name, updated_at from wa_contacts where right(phone, 10) = any($1) order by updated_at desc`, [keys]),
    db.sql<{ k: string; name: string }>(`select ${ten("phone")} k, name from leads where ${ten("phone")} = any($1) order by created_at desc`, [keys]),
    db.sql<{ k: string; name: string }>(`select ${ten("phone")} k, name from customers where ${ten("phone")} = any($1) order by created_at desc`, [keys]),
  ]);
  if (conv.error) { console.error("[contacts] lookup failed:", conv.error.message); return 0; }
  let renamed = 0;
  for (const c of conv.rows) {
    // The chat's own line first (that phone's saved name), then any other line that knows the number.
    const known = wc.rows.filter((r) => r.k === c.k).sort((a, b) => Number(b.line === c.wa_line) - Number(a.line === c.wa_line));
    const name = bestName({
      saved: known.find((r) => r.saved_name)?.saved_name,
      lead: custs.rows.find((r) => r.k === c.k)?.name ?? leads.rows.find((r) => r.k === c.k)?.name,
      profile: known.find((r) => r.profile_name)?.profile_name,
      phone: c.contact_phone,
    });
    if (!name || name === c.contact_name || !mayAutoRename(c.contact_name, c.contact_name_auto, c.contact_phone)) continue;
    const { error } = await db.sql("update conversations set contact_name = $2, contact_name_auto = $2 where id = $1", [c.id, name]);
    if (!error) renamed++;
  }
  return renamed;
}
