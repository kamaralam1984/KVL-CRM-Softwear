import { describe, it, expect } from "vitest";
import { isNumberLike, cleanName, bestName, mayAutoRename } from "./contactNames";

describe("contact names", () => {
  it("treats numbers and the chat's own phone as no name", () => {
    expect(isNumberLike("+91 98765 43210")).toBe(true);
    expect(isNumberLike("")).toBe(true);
    expect(isNumberLike("Rahul 9876543210", "+919876543210")).toBe(false);
    expect(isNumberLike("Rahul")).toBe(false);
  });
  it("cleans WhatsApp names", () => {
    expect(cleanName("  Rahul​  Sharma ")).toBe("Rahul Sharma");
    expect(cleanName("~")).toBeNull();
    expect(cleanName("9876543210", "+919876543210")).toBeNull();
    expect(cleanName("Rahul 🙏")).toBe("Rahul 🙏");
  });
  it("prefers the phone's saved name, then the CRM lead, then the WhatsApp profile", () => {
    expect(bestName({ saved: "Rahul Plot Jaipur", lead: "Rahul S", profile: "R 🙏" })).toBe("Rahul Plot Jaipur");
    expect(bestName({ saved: "", lead: "Rahul S", profile: "R 🙏" })).toBe("Rahul S");
    expect(bestName({ saved: null, lead: null, profile: "R 🙏" })).toBe("R 🙏");
    expect(bestName({ saved: "+91 98765 43210", profile: "", phone: "+919876543210" })).toBeNull();
  });
  it("never overwrites a name a person typed", () => {
    expect(mayAutoRename("+919876543210", null, "+919876543210")).toBe(true); // still the number
    expect(mayAutoRename("R 🙏", "R 🙏")).toBe(true);                         // our own earlier pick
    expect(mayAutoRename("Rahul (VIP)", "R 🙏")).toBe(false);                 // edited by a person
    expect(mayAutoRename("Rahul (VIP)", null)).toBe(false);
  });
});
