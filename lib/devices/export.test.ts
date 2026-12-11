import { describe, expect, it } from "vitest";
import { csvCell, buildCsv, kindsFor } from "./export";

describe("csvCell", () => {
  it("escapes quotes, commas and newlines", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });
  it("neutralises formula-leading values (CSV injection)", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+91999")).toBe("'+91999");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("@user")).toBe("'@user");
  });
});

describe("kindsFor", () => {
  it("maps export kinds to event kinds", () => {
    expect(kindsFor("calls")).toEqual(["call"]);
    expect(kindsFor("whatsapp")).toEqual(["notification"]);
    expect(kindsFor("all")).toContain("alert");
  });
});

describe("buildCsv", () => {
  const calls = [{ kind: "call", at: "2026-12-11T10:00:00.000Z", data: { type: "outgoing", number: "+919876543210", name: "Client", durationSec: 65 } }];
  it("builds a calls CSV with a header and a BOM", () => {
    const csv = buildCsv("calls", calls);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("Direction");
    expect(csv).toContain("Client");
    expect(csv).toContain("'+919876543210"); // phone number escaped so Excel doesn't treat + as a formula
  });
  it("messages CSV keeps WhatsApp text", () => {
    const csv = buildCsv("whatsapp", [{ kind: "notification", at: "2026-12-11T10:00:00.000Z", data: { app: "com.whatsapp", appName: "WhatsApp", title: "Ravi", text: "order ready" } }]);
    expect(csv).toContain("WhatsApp");
    expect(csv).toContain("order ready");
  });
});
