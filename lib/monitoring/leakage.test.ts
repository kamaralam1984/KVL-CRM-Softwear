import { describe, it, expect } from "vitest";
import { detectLeakage } from "./leakage";

const kinds = (t: string, allowed: string[] = []) => detectLeakage(t, allowed).map((h) => h.kind);

describe("detectLeakage", () => {
  it("ignores normal sales talk", () => {
    expect(detectLeakage("Sir price list bhej raha hoon, kal 11 baje call karein? Order #123456789 confirm.")).toEqual([]);
    expect(detectLeakage("Our office: 2nd floor, call 9942000413 anytime", ["9942000413"])).toEqual([]);
  });
  it("flags a phone number that isn't a company line or the customer's own", () => {
    expect(kinds("Mujhe 98765 43210 pe call karo")).toEqual(["phone_number"]);
    expect(detectLeakage("call +91-9876543210")).toEqual([{ kind: "phone_number", match: "+91-9876543210" }]);
    expect(kinds("aapka number 9812345678 save kar liya", ["+919812345678"])).toEqual([]);
  });
  it("does not read long order/invoice digit runs as phone numbers", () => {
    expect(kinds("Invoice 1234567890123 and ref 999876543210")).toEqual([]);
  });
  it("flags UPI ids but not e-mail addresses", () => {
    expect(detectLeakage("payment rahul.sharma@okaxis pe kar do")).toEqual([{ kind: "upi_id", match: "rahul.sharma@okaxis" }]);
    expect(kinds("9876543210@ybl")).toContain("upi_id");
    expect(kinds("mail me at sales@kvlbusinesssolutions.com")).toEqual([]);
  });
  it("flags bank details and payment links", () => {
    expect(kinds("IFSC HDFC0001234, A/c no 123456789012")).toEqual(["bank_details", "bank_details"]);
    expect(kinds("pay here https://razorpay.me/@rahul")).toEqual(["payment_link"]);
    expect(kinds("upi://pay?pa=x@ybl&am=500")).toContain("payment_link");
  });
  it("flags personal-contact phrases in English and Hinglish", () => {
    for (const t of ["Save my personal number", "mera dusra number le lo", "is number pe call karo", "company ke bahar deal kar lete hain", "cash me de dena", "contact me directly", "doosre number pe whatsapp karo"]) {
      expect(kinds(t)).toContain("personal_contact");
    }
  });
});
