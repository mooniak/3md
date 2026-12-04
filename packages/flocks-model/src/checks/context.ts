/**
 * The prepared view of one segment that every rule reads.
 */

import { alignmentShape, type AlignmentShape } from "../alignment";
import { getLanguageInfo, MONO_LANG, type LangCode } from "../languages";
import type { SegmentKind } from "../types";
import { parseBody, type ParsedBody } from "./markdown";
import type { CheckAttrs, CheckVariant, SegmentCheckInput } from "./types";

export interface CheckContext {
  kind: SegmentKind;
  attrs: CheckAttrs;
  sourceLang: LangCode;
  /** True if the segment is language-neutral (has a `zxx` variant). */
  mono: boolean;
  /** Languages taking part: document languages minus `zxx` and omitted variants, in column order. */
  langs: LangCode[];
  /** Languages with text, reference language first, then column order. */
  filled: LangCode[];
  /** Languages taking part but not written yet. */
  empty: LangCode[];
  /** The language others are compared against: `sourceLang` if written, else the first written language. */
  reference: LangCode | null;
  /** Normalised variants (all supplied languages). */
  variants: Record<LangCode, CheckVariant>;
  /** Paragraph alignment shape across `langs`. */
  shape: AlignmentShape;
  parsed(lang: LangCode): ParsedBody;
  /** Display name for messages, e.g. "Sinhala". */
  name(lang: LangCode): string;
}

function normalise(v: CheckVariant | string): CheckVariant {
  return typeof v === "string" ? { body: v } : v;
}

export function buildContext(input: SegmentCheckInput): CheckContext {
  const variants: Record<LangCode, CheckVariant> = {};
  for (const [lang, v] of Object.entries(input.variants)) variants[lang] = normalise(v);

  const mono = MONO_LANG in variants;
  const langs = mono
    ? []
    : input.langs.filter((l) => l !== MONO_LANG && !variants[l]?.omitted);
  const hasText = (l: LangCode) => (variants[l]?.body ?? "").trim() !== "";
  const written = langs.filter(hasText);
  const reference = written.includes(input.sourceLang) ? input.sourceLang : (written[0] ?? null);
  const filled = reference ? [reference, ...written.filter((l) => l !== reference)] : [];
  const empty = langs.filter((l) => !hasText(l));

  const shapeInput: Record<LangCode, { body: string }> = {};
  for (const l of langs) shapeInput[l] = { body: variants[l]?.body ?? "" };

  const cache = new Map<LangCode, ParsedBody>();
  const parsed = (lang: LangCode) => {
    let p = cache.get(lang);
    if (!p) {
      p = parseBody(variants[lang]?.body ?? "", input.kind);
      cache.set(lang, p);
    }
    return p;
  };

  return {
    kind: input.kind,
    attrs: input.attrs ?? {},
    sourceLang: input.sourceLang,
    mono,
    langs,
    filled,
    empty,
    reference,
    variants,
    shape: alignmentShape(shapeInput),
    parsed,
    name: (lang) => getLanguageInfo(lang).name,
  };
}
