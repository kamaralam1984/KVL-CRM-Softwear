// Blocked clients + contact names on a REAL Postgres (nothing is sent anywhere):
//   TEST_DATABASE_URL=postgresql://… npx vitest run lib/monitoring/blocks.integration   (skipped otherwise)
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("blocked clients + contact names (Postgres)", () => {
  const stamp = String(Date.now()).slice(-8);
  const a = `9198${stamp}`, b = `9197${stamp}`, c = `9196${stamp}`; // digits with country code
  let db: import("@/lib/db/query").Db;
  let blocks: typeof import("./blocks");
  let names: typeof import("@/lib/whatsapp/contactSync");
  const conv: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url; process.env.AUTH_JWT_SECRET = "test-secret-blocks";
    for (const k of ["TEAM_ALERT_WHATSAPP", "TEAM_ALERT_EMAIL", "WHATSAPP_QR_URL"]) delete process.env[k];
    db = (await import("@/lib/db")).getDb();
    blocks = await import("./blocks");
    names = await import("@/lib/whatsapp/contactSync");
    for (const [n, name] of [[a, `+${a}`], [b, `+${b}`], [c, "Typed By Sales Head"]]) {
      const { rows } = await db.sql<{ id: string }>("insert into conversations (channel, contact_phone, contact_name, wa_line, last_message_at) values ('whatsapp', $1, $2, 19, now()) returning id", [`+${n}`, name]);
      conv[n] = rows[0].id;
    }
    await db.sql("insert into messages (conversation_id, direction, body, sent_by) values ($1, 'inbound', 'sir 500 rs final?', '')", [conv[b]]);
  });
  afterAll(async () => {
    await db.sql("delete from wa_monitor_events where line = 19 or conversation_id = any($1::uuid[])", [Object.values(conv)]);
    await db.sql("delete from wa_blocks where line = 19");
    await db.sql("delete from wa_contacts where phone = any($1)", [[a, b, c]]);
    await db.sql("delete from conversations where id = any($1::uuid[])", [Object.values(conv)]);
    await (await import("@/lib/db")).closeDb();
  });

  const events = async (kind: string) => (await db.sql<{ title: string; body: string }>("select title, body from wa_monitor_events where line = 19 and kind = $1 order by id", [kind])).rows;
  const blockedAt = async (n: string) => (await db.sql<{ wa_blocked_at: string | null }>("select wa_blocked_at from conversations where id = $1", [conv[n]])).rows[0].wa_blocked_at;

  it("stores the first full block list quietly (already blocked before monitoring)", async () => {
    expect(await blocks.onBlocklist(19, "set", [a])).toEqual({ blocked: 1, unblocked: 0 });
    expect(await blockedAt(a)).not.toBeNull();
    expect(await events("blocked")).toEqual([]);
    expect((await events("blocklist_synced"))[0].title).toMatch(/1 contact was already blocked/);
  });

  it("alerts on a live block with the last message, once", async () => {
    expect(await blocks.onBlocklist(19, "add", [b])).toEqual({ blocked: 1, unblocked: 0 });
    expect(await blocks.onBlocklist(19, "add", [b])).toEqual({ blocked: 0, unblocked: 0 }); // repeat: no second alert
    const ev = await events("blocked");
    expect(ev).toHaveLength(1);
    expect(ev[0].title).toMatch(new RegExp(`salesperson blocked \\+${b}`));
    expect(ev[0].body).toContain('"sir 500 rs final?"');
    expect(await blockedAt(b)).not.toBeNull();
  });

  it("catches a block/unblock missed while offline when the full list is compared", async () => {
    // phone now has b + c blocked, a unblocked
    expect(await blocks.onBlocklist(19, "set", [b, c])).toEqual({ blocked: 1, unblocked: 1 });
    expect(await blockedAt(a)).toBeNull();
    expect((await events("unblocked"))[0].title).toMatch(new RegExp(`unblocked \\+${a}`));
    const list = await blocks.currentlyBlocked([19]);
    expect(list.map((x) => x.phone).sort()).toEqual([b, c].sort());
  });

  it("an incomplete list (blocked contacts without a known number) never closes a block", async () => {
    expect(await blocks.onBlocklist(19, "set", [c], new Date(), 5)).toEqual({ blocked: 0, unblocked: 0 }); // b missing, but list incomplete
    expect((await blocks.currentlyBlocked([19])).map((x) => x.phone).sort()).toEqual([b, c].sort());
  });

  it("fills names: saved name beats profile name, never over a name a person typed", async () => {
    await names.upsertContactNames(19, [{ phone: a, profileName: "Rahul 🙏" }, { phone: b, savedName: "Sunil Plot Jaipur", profileName: "Sunil" }, { phone: c, savedName: "Should Not Win" }]);
    expect(await names.applyContactNames([a, b, c])).toBe(2);
    const n = async (x: string) => (await db.sql<{ contact_name: string }>("select contact_name from conversations where id = $1", [conv[x]])).rows[0].contact_name;
    expect(await n(a)).toBe("Rahul 🙏");
    expect(await n(b)).toBe("Sunil Plot Jaipur");
    expect(await n(c)).toBe("Typed By Sales Head");
    // later the phone saves a name for a → it replaces the CRM's own earlier pick
    await names.upsertContactNames(19, [{ phone: a, savedName: "Rahul Sharma Plot" }]);
    expect(await names.applyContactNames([a])).toBe(1);
    expect(await n(a)).toBe("Rahul Sharma Plot");
    // an empty field never erases a known name
    await names.upsertContactNames(19, [{ phone: b, profileName: "S" }]);
    const { rows } = await db.sql<{ saved_name: string }>("select saved_name from wa_contacts where line = 19 and phone = $1", [b]);
    expect(rows[0].saved_name).toBe("Sunil Plot Jaipur");
  });
});
