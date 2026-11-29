import { describe, expect, it } from "vitest";
import { waLink } from "./channels";

describe("waLink — click-to-WhatsApp only for numbers that can have WhatsApp", () => {
  it.each([
    ["9942000413", "919942000413"], ["+91 99420 00413", "919942000413"], ["09942000413", "919942000413"],
  ])("Indian mobile %s → wa.me/%s", (input, out) => {
    expect(waLink(input, "hi")).toBe(`https://wa.me/${out}?text=hi`);
  });
  it.each(["011 2345 6789", "+91 22 2345 6789", "2345678"])("clear landline / short %s → no link", (input) => {
    expect(waLink(input, "hi")).toBeNull();
  });
  it("lets an ambiguous number through (e.g. Patna 0612… looks like a 6-series mobile) — WhatsApp itself reports if it isn't registered", () => {
    expect(waLink("0612 2345678", "hi")).not.toBeNull();
  });
});

import { waE164, waChatUrl } from "@/lib/phone/whatsapp";
describe("waE164", () => {
  it("normalizes Indian mobiles and rejects landlines", () => {
    expect(waE164("098123 45678")).toBe("+919812345678");
    expect(waE164("+91 98123-45678")).toBe("+919812345678");
    expect(waE164("011 2345 6789")).toBeNull(); // Delhi landline
    expect(waE164("12")).toBeNull();
    expect(waChatUrl("98123 45678", "Hi")).toBe("https://wa.me/919812345678?text=Hi");
  });
});
