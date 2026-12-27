export type InputLanguage = "fa" | "en";

const PERSIAN_OR_ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_LETTER = /[A-Za-z]/;

/** Windows input locale identifiers sent in the RDP Client Info keyboard layout field. */
export const RDP_KEYBOARD_LAYOUT: Record<InputLanguage, number> = {
  en: 0x0409,
  fa: 0x0429,
};

export function keyboardLayoutId(language: InputLanguage): number {
  return RDP_KEYBOARD_LAYOUT[language];
}

export function otherInputLanguage(language: InputLanguage): InputLanguage {
  return language === "fa" ? "en" : "fa";
}

export function inputLanguageFromCharacter(value: string | null | undefined): InputLanguage | null {
  if (!value || value.length !== 1) return null;
  if (PERSIAN_OR_ARABIC.test(value)) return "fa";
  if (LATIN_LETTER.test(value)) return "en";
  return null;
}

export function inputLanguageFromLayoutMap(
  map: { get(key: string): string | undefined } | null | undefined,
): InputLanguage | null {
  try {
    return inputLanguageFromCharacter(map?.get("KeyA"));
  } catch {
    return null;
  }
}

export async function detectInputLanguageFromBrowser(): Promise<InputLanguage | null> {
  try {
    const nav = navigator as Navigator & {
      keyboard?: { getLayoutMap?: () => Promise<{ get(key: string): string | undefined }> };
    };
    if (!nav.keyboard?.getLayoutMap) return null;
    return inputLanguageFromLayoutMap(await nav.keyboard.getLayoutMap());
  } catch {
    return null;
  }
}

export function inputLanguageLabel(language: InputLanguage): string {
  return language === "fa" ? "فارسی" : "English";
}
