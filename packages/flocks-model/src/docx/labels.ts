import { getLanguageInfo, type LangCode } from "../languages";

/** Column header for a language: "සිංහල · Sinhala", or just the name when both are the same. */
export function languageLabel(lang: LangCode): string {
  const info = getLanguageInfo(lang);
  return info.nativeName && info.nativeName !== info.name ? `${info.nativeName} · ${info.name}` : info.name;
}
