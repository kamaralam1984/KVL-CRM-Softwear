// Sales-line monitoring on a REAL Postgres (QR lines stubbed — no WhatsApp, nothing is sent):
//   TEST_DATABASE_URL=postgresql://… npx vitest run lib/monitoring/monitor.integration   (skipped otherwise)
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("WhatsApp sales-line monitoring (Postgres)", () => {
  const cust = `98${String(Date.now()).slice(-8)}`; // 10-digit Indian number
  let db: import("@/lib/db/query").Db;
  let engine: typeof import("./engine");
  let conv = "";
  // 15:00 IST on 2026-12-10 (inside the 9–21 alert window, before the 20:00 summary)
  const NOW = new Date("2026-12-10T15:00:00+05:30");

  beforeAll(async () => {
    process.env.DATABASE_URL = url; process.env.AUTH_JWT_SECRET = "test-secret-monitor";
    process.env.WHATSAPP_PROVIDER = "qr"; process.env.WHATSAPP_QR_SECRET = "s".repeat(20);
    process.env.WHATSAPP_QR_URL = "http://mon-l1:4002"; process.env.WHATSAPP_QR_BACKUP_URLS = "http://mon-l2:4003,http://mon-l3:4004";
    process.env.WHATSAPP_QR_MANUAL_ONLY_NUMBERS = "7488937465";
    for (const k of ["TEAM_ALERT_WHATSAPP", "TEAM_ALERT_EMAIL", "TWILIO_ACCOUNT_SID"]) delete process.env[k];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const me = u.startsWith("http://mon-l1") ? "919942000413" : u.startsWith("http://mon-l3") ? "917488937465" : "";
      return new Response(JSON.stringify({ state: me ? "open" : "qr", me: me ? `${me}:1@s.whatsapp.net` : null }));
    }));
    db = (await import("@/lib/db")).getDb();
    engine = await import("./engine");
    const { rows } = await db.sql<{ id: string }>("insert into conversations (channel, contact_phone, contact_name, wa_line, last_message_at) values ('whatsapp', $1, 'Monitor Test', 3, now()) returning id", [`+91${cust}`]);
    conv = rows[0].id;
    const at = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00+05:30`).toISOString();
    await db.sql(`insert into messages (conversation_id, direction, body, sent_by, created_at, provider_message_id) values
      ($1, 'inbound', 'price?', '', $2, 'MONTEST0001'), ($1, 'outbound', 'sir 500 rs', 'phone', $3, 'MONTEST0002'), ($1, 'inbound', 'ok, discount?', '', $4, 'MONTEST0003')`,
      [conv, at("13:00"), at("13:12"), at("14:00")]);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.sql("delete from wa_monitor_events where conversation_id = $1 or ref like 'MONTEST%' or ref = '2026-12-10'", [conv]);
    await db.sql("delete from notifications where title like '%Monitor Test%' or title like '%WhatsApp sales lines%'");
    await db.sql("delete from conversations where id = $1", [conv]);
    await (await import("@/lib/db")).closeDb();
  });

  it("finds the monitored line from the manual-only number", async () => {
    expect((await engine.monitorContext()).lines).toEqual([3]);
  });

  it("alerts once for a customer waiting > 30 min, never twice", async () => {
    expect(await engine.checkUnanswered(NOW, [3])).toBe(1);
    expect(await engine.checkUnanswered(new Date(NOW.getTime() + 5 * 60_000), [3])).toBe(0);
    const { rows } = await db.sql<{ title: string }>("select title from notifications where title like '%customer waiting%' order by created_at desc limit 1");
    expect(rows[0]?.title).toMatch(/line 3: 1 customer waiting > 30 min/);
  });

  it("stays quiet at night", async () => {
    expect(await engine.checkUnanswered(new Date("2026-12-10T23:30:00+05:30"), [3])).toBe(0);
  });

  it("flags lead leakage typed on the monitored phone, not on other lines", async () => {
    await engine.checkPhoneMessageLeakage({ line: 1, contactPhone: `+91${cust}`, text: "call 9876543210", messageId: "MONTEST0004" });
    await engine.checkPhoneMessageLeakage({ line: 3, contactPhone: `+91${cust}`, text: "mera personal number 9876543210, ya 9942000413", messageId: "MONTEST0005" });
    const { rows } = await db.sql<{ ref: string; body: string }>("select ref, body from wa_monitor_events where kind = 'leak' and conversation_id = $1", [conv]);
    expect(rows.map((r) => r.ref)).toEqual(["MONTEST0005"]);
    expect(rows[0].body).toContain("9876543210");
    expect(rows[0].body).not.toContain("9942000413,"); // company number is not a hit
  });

  it("quotes the original when a message is deleted or edited", async () => {
    await engine.onMessageDeletedOrEdited({ line: 3, event: "deleted", chat: `91${cust}`, id: "MONTEST0002", fromMe: true });
    await engine.onMessageDeletedOrEdited({ line: 3, event: "edited", chat: `91${cust}`, id: "MONTEST0002", fromMe: true, text: "sir 600 rs" });
    const { rows } = await db.sql<{ kind: string; title: string; body: string }>("select kind, title, body from wa_monitor_events where kind in ('deleted','edited') and conversation_id = $1 order by id", [conv]);
    expect(rows.map((r) => r.kind)).toEqual(["deleted", "edited"]);
    expect(rows[0].title).toMatch(/salesperson deleted a message \(chat with Monitor Test/);
    expect(rows[0].body).toContain('"sir 500 rs"');
    expect(rows[1].body).toContain('New text: "sir 600 rs"');
  });

  it("builds today's report and sends the daily summary once, after 20:00 IST", async () => {
    const [day] = await engine.todayReports(NOW, { lines: [3] });
    expect(day.report).toMatchObject({ inbound: 2, replies: 1 });
    expect(day.report.responseMinutes).toEqual([12]);
    expect(engine.summaryText(day)).toContain("First reply time: avg 12 min");
    expect(await engine.dailySummary(NOW, [3])).toBe(false); // 15:00 — too early
    const evening = new Date("2026-12-10T20:05:00+05:30");
    expect(await engine.dailySummary(evening, [3])).toBe(true);
    expect(await engine.dailySummary(new Date(evening.getTime() + 300_000), [3])).toBe(false); // once a day
  });
});
