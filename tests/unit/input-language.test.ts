import { describe, expect, it } from "vitest";
import {
  inputLanguageFromCharacter,
  inputLanguageFromLayoutMap,
  inputLanguageLabel,
  keyboardLayoutId,
  otherInputLanguage,
} from "../../apps/web/src/lib/input-language.js";

describe("RDP input language indicator", () => {
  it("detects Persian and Latin characters from a keyboard layout map", () => {
    expect(inputLanguageFromCharacter("ش")).toBe("fa");
    expect(inputLanguageFromCharacter("A")).toBe("en");
    expect(inputLanguageFromCharacter("a")).toBe("en");
    expect(inputLanguageFromCharacter("1")).toBeNull();
    expect(inputLanguageFromCharacter("Shift")).toBeNull();
    expect(inputLanguageFromCharacter("")).toBeNull();
  });

  it("reads the active layout from a KeyboardLayoutMap when available", () => {
    const faMap = new Map([["KeyA", "ش"]]);
    const enMap = new Map([["KeyA", "a"]]);
    expect(inputLanguageFromLayoutMap(faMap)).toBe("fa");
    expect(inputLanguageFromLayoutMap(enMap)).toBe("en");
    expect(inputLanguageFromLayoutMap(new Map())).toBeNull();
    expect(inputLanguageFromLayoutMap(undefined)).toBeNull();
  });

  it("toggles between Persian and English and labels both", () => {
    expect(otherInputLanguage("fa")).toBe("en");
    expect(otherInputLanguage("en")).toBe("fa");
    expect(inputLanguageLabel("fa")).toBe("فارسی");
    expect(inputLanguageLabel("en")).toBe("English");
  });

  it("maps languages to Windows input locale identifiers for the RDP keyboard layout", () => {
    expect(keyboardLayoutId("en")).toBe(0x0409);
    expect(keyboardLayoutId("fa")).toBe(0x0429);
  });
});
