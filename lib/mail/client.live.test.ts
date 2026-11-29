// Live network check against a real mail server. Skipped unless MAIL_LIVE=1.
import { describe, it, expect } from "vitest";
import { testConnection } from "./client";
import type { MailAccountSecret } from "./accounts";

const live = process.env.MAIL_LIVE === "1";

describe.skipIf(!live)("mail client (live)", () => {
  it("reaches imap.hostinger.com and reports a wrong password clearly", async () => {
    const acc: MailAccountSecret = {
      id: "", label: "", email: "nobody@example-kvl-test.com", fromName: "", username: "nobody@example-kvl-test.com",
      imapHost: "imap.hostinger.com", imapPort: 993, imapSecure: true, smtpHost: "smtp.hostinger.com", smtpPort: 465, smtpSecure: true,
      signature: "", passwordHint: "", password: "definitely-wrong-password",
    };
    const r = await testConnection(acc);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.where).toBe("imap");
      expect(r.error).toMatch(/rejected the email or password/);
    }
  }, 40_000);
});
