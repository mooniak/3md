/**
 * Language registry.
 *
 * Languages are identified by lowercase BCP-47 tags (`si`, `ta`, `en`, `pt-br`).
 * Any valid tag is accepted; the registry only adds display metadata for the
 * languages we know well, and falls back to Intl for the rest.
 */

export type LangCode = string;

/** ISO 639 "no linguistic content": used for language-neutral (mono) segments. */
export const MONO_LANG: LangCode = "zxx";

export type TextDirection = "ltr" | "rtl";

export interface LanguageInfo {
  code: LangCode;
  /** English name */
  name: string;
  /** Name in the language itself */
  nativeName: string;
  /** ISO 15924 script code */
  script: string;
  dir: TextDirection;
}

const KNOWN: Record<string, Omit<LanguageInfo, "code">> = {
  si: { name: "Sinhala", nativeName: "සිංහල", script: "Sinh", dir: "ltr" },
  ta: { name: "Tamil", nativeName: "தமிழ்", script: "Taml", dir: "ltr" },
  en: { name: "English", nativeName: "English", script: "Latn", dir: "ltr" },
  hi: { name: "Hindi", nativeName: "हिन्दी", script: "Deva", dir: "ltr" },
  dv: { name: "Dhivehi", nativeName: "ދިވެހި", script: "Thaa", dir: "rtl" },
  ar: { name: "Arabic", nativeName: "العربية", script: "Arab", dir: "rtl" },
  ur: { name: "Urdu", nativeName: "اردو", script: "Arab", dir: "rtl" },
  he: { name: "Hebrew", nativeName: "עברית", script: "Hebr", dir: "rtl" },
  zxx: { name: "Language-neutral", nativeName: "—", script: "Zyyy", dir: "ltr" },
};

const RTL_SCRIPTS = new Set(["Arab", "Hebr", "Thaa", "Syrc", "Nkoo", "Adlm"]);

/** Legacy column-style names used by the prototype schema. */
const LEGACY_NAMES: Record<string, LangCode> = {
  sinhala: "si",
  tamil: "ta",
  english: "en",
};

const TAG_PATTERN = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;

/** True if `code` is a lowercase BCP-47 tag we accept. */
export function isValidLangCode(code: string): boolean {
  return TAG_PATTERN.test(code);
}

/**
 * Normalise user or legacy input to a language code: lowercases, converts `_`
 * to `-`, and maps the prototype's `sinhala`/`tamil`/`english` names.
 * Returns null if the result isn't a valid tag.
 */
export function normalizeLangCode(input: string): LangCode | null {
  const lowered = input.trim().toLowerCase().replace(/_/g, "-");
  const mapped = LEGACY_NAMES[lowered] ?? lowered;
  return isValidLangCode(mapped) ? mapped : null;
}

function intlName(code: string, displayLocale: string): string | undefined {
  try {
    return new Intl.DisplayNames([displayLocale], { type: "language" }).of(code) ?? undefined;
  } catch {
    return undefined;
  }
}

function intlScript(code: string): string | undefined {
  try {
    return new Intl.Locale(code).maximize().script ?? undefined;
  } catch {
    return undefined;
  }
}

/** Display metadata for a language. Never throws; unknown tags get best-effort values. */
export function getLanguageInfo(code: LangCode): LanguageInfo {
  const known = KNOWN[code] ?? KNOWN[code.split("-")[0]];
  if (known) return { code, ...known };

  const script = intlScript(code) ?? "Zyyy";
  return {
    code,
    name: intlName(code, "en") ?? code,
    nativeName: intlName(code, code) ?? code,
    script,
    dir: RTL_SCRIPTS.has(script) ? "rtl" : "ltr",
  };
}
