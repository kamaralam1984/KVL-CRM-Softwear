import { describe, it, expect } from "vitest";
import { detectTechnologies } from "./tech";
import { detectGaps } from "@/lib/opportunity/gaps";
import type { WebsiteAnalysis } from "./types";
import type { RawLead } from "@/lib/leadgen/types";

const KVL_LIKE = `<html lang="en"><body>
  <a href="https://wa.me/919942000413?text=Hi">WhatsApp</a>
  <a href="/book-demo">Book a Strategy Call</a>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <button aria-label="Open chat">💬</button>
  <script id="clarity-init">t.src="https://www.clarity.ms/tag/"+i</script>
</body></html>`;

describe("detectTechnologies — on-page conversion signals", () => {
  it("finds WhatsApp, Razorpay, a booking page and a chat launcher", () => {
    const t = detectTechnologies(KVL_LIKE);
    expect(t).toEqual(expect.arrayContaining(["WhatsApp", "Razorpay", "Online booking", "Live chat", "Microsoft Clarity"]));
  });

  it("does not invent them on a bare page", () => {
    const t = detectTechnologies(`<html><body><h1>Hello</h1><a href="/about">About</a></body></html>`);
    for (const x of ["WhatsApp", "Razorpay", "Online booking", "Live chat"]) expect(t).not.toContain(x);
  });

  it("feeds the Opportunity Finder so present features are not reported missing", () => {
    const analysis = { url: "https://example.in", domain: "example.in", tech: { technologies: detectTechnologies(KVL_LIKE), brokenLinks: [], accessibilityScore: 90, issues: [] } } as unknown as WebsiteAnalysis;
    const gaps = detectGaps(analysis, { name: "Example" } as RawLead);
    const missing = (k: string) => gaps.find((g) => g.key === k)?.missing;
    expect(missing("no_whatsapp")).toBe(false);
    expect(missing("no_online_payment")).toBe(false);
    expect(missing("no_booking")).toBe(false);
    expect(missing("no_chatbot")).toBe(false);
  });

  it("does not call a modern site outdated from an estimated (non-PageSpeed) speed score", () => {
    const analysis = { url: "https://example.in", domain: "example.in", performance: { speedScore: 20, mobileScore: 8, mobileFriendly: false, coreWebVitals: {}, usedRealData: false, issues: [] }, tech: { technologies: ["Next.js", "React"], brokenLinks: [], accessibilityScore: 90, issues: [] } } as unknown as WebsiteAnalysis;
    const old = detectGaps(analysis, { name: "Example" } as RawLead).find((g) => g.key === "old_website");
    expect(old?.missing).toBe(false);
  });

  it("still flags poor speed when it comes from real PageSpeed data", () => {
    const analysis = { url: "https://example.in", domain: "example.in", performance: { speedScore: 30, mobileScore: 25, mobileFriendly: false, coreWebVitals: {}, usedRealData: true, issues: [] }, tech: { technologies: ["Next.js"], brokenLinks: [], accessibilityScore: 90, issues: [] } } as unknown as WebsiteAnalysis;
    const old = detectGaps(analysis, { name: "Example" } as RawLead).find((g) => g.key === "old_website");
    expect(old?.missing).toBe(true);
  });
});
