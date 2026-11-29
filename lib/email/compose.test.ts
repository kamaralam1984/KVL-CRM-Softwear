import { describe, it, expect } from "vitest";
import { composeEmailUrl } from "./compose";

describe("composeEmailUrl", () => {
  it("builds a Gmail compose link with encoded fields", () => {
    const u = new URL(composeEmailUrl({ to: " a@b.com ", subject: "Hi & bye", body: "Line 1\nLine 2" }));
    expect(u.origin).toBe("https://mail.google.com");
    expect(u.searchParams.get("view")).toBe("cm");
    expect(u.searchParams.get("to")).toBe("a@b.com");
    expect(u.searchParams.get("su")).toBe("Hi & bye");
    expect(u.searchParams.get("body")).toBe("Line 1\nLine 2");
  });
  it("omits empty fields", () => {
    const u = new URL(composeEmailUrl({}));
    expect(u.searchParams.has("to")).toBe(false);
  });
});
