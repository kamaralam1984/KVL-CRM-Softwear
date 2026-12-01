import { describe, expect, it } from "vitest";
import { looksLike, safeMediaName, storedMediaId } from "./media";
import { UPLOAD_TYPES } from "./uploadTypes";

const ID = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

describe("storedMediaId", () => {
  it("finds the id in relative, named and absolute stored-media URLs", () => {
    expect(storedMediaId(`/api/whatsapp/media/${ID}?sig=abc`)).toBe(ID);
    expect(storedMediaId(`/api/whatsapp/media/${ID}/quote.pdf?sig=abc`)).toBe(ID);
    expect(storedMediaId(`https://crm.example.com/api/whatsapp/media/${ID.toUpperCase()}`)).toBe(ID);
  });
  it("ignores other links", () => {
    expect(storedMediaId("https://cdn.example.com/a.jpg")).toBeNull();
    expect(storedMediaId(`/api/whatsapp/media/${ID}x`)).toBeNull();
    expect(storedMediaId("")).toBeNull();
  });
});

describe("looksLike", () => {
  const head = (...b: number[]) => Uint8Array.from([...b, ...Array(16).fill(0)].slice(0, 16));
  it("accepts files whose first bytes match the declared type", () => {
    expect(looksLike("image/jpeg", head(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(looksLike("image/png", head(0x89, 0x50, 0x4e, 0x47))).toBe(true);
    expect(looksLike("image/webp", head(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe(true);
    expect(looksLike("video/mp4", head(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70))).toBe(true);
    expect(looksLike("application/pdf", head(0x25, 0x50, 0x44, 0x46))).toBe(true);
    expect(looksLike("application/vnd.openxmlformats-officedocument.wordprocessingml.document", head(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(looksLike("text/plain", Uint8Array.from(Buffer.from("hello there, all", "utf8")))).toBe(true);
  });
  it("refuses a renamed file", () => {
    expect(looksLike("image/jpeg", head(0x4d, 0x5a))).toBe(false); // "MZ" = Windows executable
    expect(looksLike("application/pdf", head(0x50, 0x4b, 0x03, 0x04))).toBe(false);
    expect(looksLike("text/csv", head(0x00, 0x01))).toBe(false);
  });
});

describe("safeMediaName", () => {
  it("keeps a readable name with the type's extension", () => {
    expect(safeMediaName("Price List (Nov).PDF", "pdf")).toBe("Price-List-_Nov.pdf");
    expect(safeMediaName("IMG_2041.heic.jpg", "jpg")).toBe("IMG_2041_heic.jpg");
  });
  it("never lets a path or script through", () => {
    expect(safeMediaName("../../etc/passwd", "txt")).not.toMatch(/[/\\]/);
    expect(safeMediaName("<script>.pdf", "pdf")).toBe("script.pdf");
    expect(safeMediaName("", "png")).toBe("file.png");
  });
  it("every uploadable type maps to an extension the providers understand", () => {
    expect(UPLOAD_TYPES["image/jpeg"]).toBe("jpg");
    expect(UPLOAD_TYPES["video/mp4"]).toBe("mp4");
    expect(UPLOAD_TYPES["application/x-msdownload"]).toBeUndefined();
  });
});
