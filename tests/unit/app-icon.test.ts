import { describe, expect, it } from "vitest";
import { normalizeAppIcon } from "../../apps/web/src/lib/appIcon.js";

describe("published application icon validation", () => {
  it("accepts https image URLs", () => {
    expect(normalizeAppIcon("https://cdn.example.test/icons/charmap.png")).toBe(
      "https://cdn.example.test/icons/charmap.png",
    );
  });

  it("accepts base64 PNG/JPEG/WebP data URLs", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    expect(normalizeAppIcon(png)).toBe(png);
    expect(normalizeAppIcon("  data:image/jpeg;base64,/9j/4AAQ  ")).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(normalizeAppIcon("data:image/webp;base64,UklGRg==")).toBe("data:image/webp;base64,UklGRg==");
  });

  it("rejects script, SVG and plain HTTP values", () => {
    expect(normalizeAppIcon("javascript:alert(1)")).toBeNull();
    expect(normalizeAppIcon("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(normalizeAppIcon("data:text/html;base64,PGgxPg==")).toBeNull();
    expect(normalizeAppIcon("http://insecure.example.test/icon.png")).toBeNull();
    expect(normalizeAppIcon("not a url")).toBeNull();
    expect(normalizeAppIcon("")).toBeNull();
    expect(normalizeAppIcon(null)).toBeNull();
    expect(normalizeAppIcon(undefined)).toBeNull();
  });
});
