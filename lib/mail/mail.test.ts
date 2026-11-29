import { describe, it, expect } from "vitest";
import { parseAddressList, prefixSubject, formatAddress, MAIL_PRESETS } from "./types";
import { folderRole, friendlyMailError } from "./client";
import { validateAccountInput } from "./accounts";
import { isSafePublicHost } from "@/lib/security/ssrfGuard";

describe("parseAddressList", () => {
  it("accepts bare and named addresses separated by , or ;", () => {
    expect(parseAddressList("a@b.com, Ravi <ravi@x.in>; c@d.org")).toEqual(["a@b.com", "Ravi <ravi@x.in>", "c@d.org"]);
    expect(parseAddressList("  ")).toEqual([]);
  });
  it("rejects any invalid entry", () => {
    expect(parseAddressList("a@b.com, not-an-email")).toBeNull();
  });
});

describe("prefixSubject", () => {
  it("adds the prefix once", () => {
    expect(prefixSubject("Re", "Re: RE: Hello")).toBe("Re: Hello");
    expect(prefixSubject("Fwd", "Fw: Quote")).toBe("Fwd: Quote");
    expect(prefixSubject("Re", "")).toBe("Re: (no subject)");
  });
});

describe("formatAddress", () => {
  it("formats with and without a name", () => {
    expect(formatAddress({ name: "Asha", address: "a@b.com" })).toBe("Asha <a@b.com>");
    expect(formatAddress({ name: "", address: "a@b.com" })).toBe("a@b.com");
  });
});

describe("folderRole", () => {
  it("prefers special-use flags, then names", () => {
    expect(folderRole("INBOX.Sent", "\\Sent")).toBe("sent");
    expect(folderRole("[Gmail]/Spam")).toBe("junk");
    expect(folderRole("INBOX")).toBe("inbox");
    expect(folderRole("INBOX.Deleted Items")).toBe("trash");
    expect(folderRole("Clients")).toBe("other");
  });
});

describe("friendlyMailError", () => {
  it("explains auth, DNS and timeout failures without leaking details", () => {
    expect(friendlyMailError({ authenticationFailed: true })).toMatch(/rejected the email or password/);
    expect(friendlyMailError({ code: "ENOTFOUND" })).toMatch(/not found/);
    expect(friendlyMailError({ code: "ETIMEDOUT" })).toMatch(/Couldn't reach/);
    expect(friendlyMailError(new Error("weird internal thing at /srv/x.js:12"))).not.toMatch(/srv/);
  });
});

describe("validateAccountInput", () => {
  it("rejects bad email, hosts, ports and a missing password", async () => {
    const r = await validateAccountInput({ email: "nope", imapHost: "bad host", smtpHost: "", imapPort: 0, smtpPort: 70000 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["email", "imapHost", "imapPort", "password", "smtpHost", "smtpPort"]);
  });
  it("never accepts internal hosts (SSRF)", async () => {
    expect(await isSafePublicHost("localhost")).toBe(false);
    expect(await isSafePublicHost("127.0.0.1")).toBe(false);
    expect(await isSafePublicHost("db.internal")).toBe(false);
    expect(await isSafePublicHost("mail.local")).toBe(false);
  });
});

describe("presets", () => {
  it("ship working Hostinger defaults first", () => {
    expect(MAIL_PRESETS[0]).toMatchObject({ key: "hostinger", imapHost: "imap.hostinger.com", imapPort: 993, smtpHost: "smtp.hostinger.com", smtpPort: 465 });
  });
});
