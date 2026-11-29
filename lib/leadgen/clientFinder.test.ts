import { describe, it, expect } from "vitest";
import { validateClientFinder, allSearches, todaysSearches, rotationDays, maskClientFinder, envDefaults } from "./clientFinder";
import { publicEmailFrom } from "./insights";

const valid = {
  enabled: true, areas: ["Patna", " patna ", "Gaya"], businessTypes: "schools\nhospitals",
  idealCustomer: "SMBs", dailyTarget: 500, searchesPerRun: 0, channels: ["email", "call", "fax"],
  sender: { senderName: "Kamar", senderCompany: "KVL", offer: "Websites", calendarLink: "" },
  email: { resendApiKey: "re_123", fromEmail: "KVL <hello@kvl.com>", replyTo: "" },
};

describe("validateClientFinder", () => {
  it("normalizes lists, clamps numbers and drops unknown channels", () => {
    const r = validateClientFinder(valid);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.areas).toEqual(["Patna", "Gaya"]);
    expect(r.value.businessTypes).toEqual(["schools", "hospitals"]);
    expect(r.value.dailyTarget).toBe(100);
    expect(r.value.searchesPerRun).toBe(3);
    expect(r.value.channels).toEqual(["email", "call"]);
  });
  it("rejects empty areas/types/channels and bad emails/links", () => {
    const r = validateClientFinder({ ...valid, areas: [], businessTypes: [], channels: [], email: { fromEmail: "nope" }, sender: { calendarLink: "http://x" } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["areas", "businessTypes", "calendarLink", "channels", "fromEmail"]);
  });
  it("tolerates garbage input", () => {
    expect(validateClientFinder(null).ok).toBe(false);
    expect(validateClientFinder("x").ok).toBe(false);
  });
});

describe("search rotation", () => {
  const cfg = { areas: ["Patna", "Gaya"], businessTypes: ["schools", "gyms", "hotels"], searchesPerRun: 4 };
  it("builds every type × area", () => {
    expect(allSearches(cfg)).toEqual(["schools in Patna", "gyms in Patna", "hotels in Patna", "schools in Gaya", "gyms in Gaya", "hotels in Gaya"]);
    expect(rotationDays(cfg)).toBe(2);
  });
  it("covers every search across consecutive days", () => {
    const all = allSearches(cfg);
    const seen = new Set<string>();
    for (let d = 0; d < 3; d++) todaysSearches(all, 2, d * 86_400_000).forEach((q) => seen.add(q));
    expect(seen.size).toBe(all.length);
    expect(todaysSearches([], 3)).toEqual([]);
    expect(todaysSearches(["a"], 5)).toEqual(["a"]);
  });
});

describe("maskClientFinder", () => {
  it("never exposes the API key", () => {
    const c = envDefaults();
    const m = maskClientFinder({ ...c, email: { ...c.email, resendApiKey: "re_secret_abcd" } });
    expect(m.email.resendApiKey).toBe("••••abcd");
  });
});

describe("publicEmailFrom", () => {
  it("prefers a mailto on the site's own domain", () => {
    const html = `<a href="mailto:someone@gmail.com">x</a> <a href="mailto:info@school.in?subject=hi">Mail</a>`;
    expect(publicEmailFrom(html, "https://www.school.in/")).toBe("info@school.in");
  });
  it("ignores image names and placeholder addresses", () => {
    expect(publicEmailFrom(`<img src="logo@2x.png"> email@example.com`, "https://a.com")).toBeUndefined();
  });
  it("decodes simple obfuscation", () => {
    expect(publicEmailFrom(`contact: office&#64;clinic.com`, "https://clinic.com")).toBe("office@clinic.com");
  });
});

describe("whatsappPerDay", () => {
  it("is clamped to 1–50 with a default of 15", () => {
    const a = validateClientFinder({ ...valid, whatsappPerDay: 500 });
    const b = validateClientFinder({ ...valid });
    expect(a.ok && a.value.whatsappPerDay).toBe(50);
    expect(b.ok && b.value.whatsappPerDay).toBe(15);
  });
});
