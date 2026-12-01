import { describe, expect, it } from "vitest";
import { displayName, downloadUrl, mediaOf, viewKind } from "./media";

const stored = "/api/whatsapp/media/3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d?sig=abc";

describe("mediaOf", () => {
  it("reads media_url and strips the [kind] label from the caption", () => {
    const i = mediaOf({ media_url: stored, body: "[image] New stock", media_mime: "image/jpeg", media_name: "a.jpg", media_size: 2048 });
    expect(i).toMatchObject({ url: stored, mime: "image/jpeg", caption: "New stock", size: 2048 });
  });
  it("reads the legacy \"[media] <url>\" line from older replies and broadcasts", () => {
    const i = mediaOf({ body: "Our brochure\n[media] https://cdn.example.com/brochure.pdf" });
    expect(i).toMatchObject({ url: "https://cdn.example.com/brochure.pdf", caption: "Our brochure" });
  });
  it("returns null for a plain text message", () => {
    expect(mediaOf({ body: "hello" })).toBeNull();
  });
});

describe("viewKind", () => {
  const k = (m: Record<string, unknown>) => viewKind(mediaOf(m)!);
  it("trusts the stored mime type first", () => {
    expect(k({ media_url: stored, body: "[document]", media_mime: "image/png" })).toBe("image");
    expect(k({ media_url: stored, body: "[video]", media_mime: "video/mp4" })).toBe("video");
    expect(k({ media_url: stored, body: "[voice note]", media_mime: "audio/ogg; codecs=opus" })).toBe("audio");
    expect(k({ media_url: stored, body: "[document]", media_mime: "application/pdf" })).toBe("document");
    expect(k({ media_url: stored, body: "[image]", media_mime: "image/heic" })).toBe("document"); // browsers can't show HEIC
    expect(k({ media_url: stored, body: "[sticker]", media_mime: "image/webp" })).toBe("sticker");
  });
  it("falls back to the label, then the URL extension", () => {
    expect(k({ media_url: stored, body: "[video] look" })).toBe("video");
    expect(k({ media_url: stored, body: "[voice note]" })).toBe("audio");
    expect(k({ media_url: "https://x.example/a.MP4?x=1", body: "" })).toBe("video");
    expect(k({ media_url: "https://x.example/a.docx", body: "" })).toBe("document");
    expect(k({ media_url: stored, body: "" })).toBe("unknown");
  });
});

describe("downloadUrl / displayName", () => {
  it("adds dl=1 only to our own stored media", () => {
    expect(downloadUrl(stored)).toBe(`${stored}&dl=1`);
    expect(downloadUrl("/api/whatsapp/media/3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d")).toMatch(/\?dl=1$/);
    expect(downloadUrl("https://cdn.example.com/a.pdf")).toBe("https://cdn.example.com/a.pdf");
  });
  it("names files from the stored name, the URL, or the kind", () => {
    expect(displayName(mediaOf({ media_url: stored, body: "[document]", media_name: "Quote.pdf" })!, "document")).toBe("Quote.pdf");
    expect(displayName(mediaOf({ media_url: "https://x.example/files/Price%20List.pdf", body: "" })!, "document")).toBe("Price List.pdf");
    expect(displayName(mediaOf({ media_url: stored, body: "[voice note]" })!, "audio")).toBe("Voice note");
  });
});

describe("missing files", () => {
  it("flags an attachment whose stored file is gone", () => {
    expect(mediaOf({ media_url: stored, body: "", media_missing: true })?.missing).toBe(true);
    expect(mediaOf({ media_url: stored, body: "[image]", media_mime: "image/jpeg" })?.missing).toBe(false);
  });
});
