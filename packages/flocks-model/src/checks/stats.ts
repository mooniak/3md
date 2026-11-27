/**
 * Text stats: characters and words of a variant's plain text.
 *
 * - Characters are Unicode code points of the visible text, spaces and line
 *   breaks included, paragraph breaks not (like a word processor's
 *   "characters with spaces"). Markup (`**`, link targets) doesn't count.
 * - Words use `Intl.Segmenter` (word granularity) when the runtime has it, so
 *   Sinhala and Tamil (with ZWJ conjuncts and combining marks) count properly;
 *   otherwise whitespace-separated runs that contain a letter or digit.
 * - Paragraphs are counted separately, so words never run together across a
 *   paragraph break.
 */

import type { LangCode } from "../languages";
import type { SegmentKind } from "../types";
import { parseBody, type ParsedBody } from "./markdown";
import type { CheckVariant } from "./types";

export interface TextStats {
  characters: number;
  words: number;
  paragraphs: number;
}

interface WordSegment {
  isWordLike?: boolean;
}
interface WordSegmenter {
  segment(text: string): Iterable<WordSegment>;
}
type SegmenterCtor = new (locale?: string, options?: { granularity: "word" }) => WordSegmenter;

const Segmenter: SegmenterCtor | undefined = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
const segmenters = new Map<string, WordSegmenter>();

function segmenterFor(lang: string | undefined): WordSegmenter | null {
  if (!Segmenter) return null;
  const key = lang ?? "";
  let s = segmenters.get(key);
  if (!s) {
    try {
      s = new Segmenter(lang || undefined, { granularity: "word" });
    } catch {
      s = new Segmenter(undefined, { granularity: "word" });
    }
    segmenters.set(key, s);
  }
  return s;
}

const WORDISH = /[\p{L}\p{N}]/u;

/** Whitespace fallback: runs of non-space text containing a letter or digit. */
export function countWordsByWhitespace(text: string): number {
  return text.split(/\s+/).filter((w) => WORDISH.test(w)).length;
}

/** Count words in plain text. `lang` picks locale-specific segmentation where it exists. */
export function countWords(text: string, lang?: LangCode): number {
  if (text.trim() === "") return 0;
  const segmenter = segmenterFor(lang);
  if (!segmenter) return countWordsByWhitespace(text);
  let n = 0;
  for (const seg of segmenter.segment(text)) if (seg.isWordLike) n++;
  return n;
}

export function countCharacters(text: string): number {
  return Array.from(text).length;
}

/** Stats of a body already parsed (the checks parse each body once, `CheckContext.parsed`). */
export function statsFromParsed({ paragraphs }: Pick<ParsedBody, "paragraphs">, lang?: LangCode): TextStats {
  let characters = 0;
  let words = 0;
  for (const p of paragraphs) {
    characters += countCharacters(p.text);
    words += countWords(p.text, lang);
  }
  return { characters, words, paragraphs: paragraphs.length };
}

/** Recent results: the stats bar asks again for the same bodies on every editor update (cursor moves). */
const recent = new Map<string, TextStats>();
const RECENT_MAX = 64;

/** Stats for one CommonMark body. */
export function textStats(body: string, kind: SegmentKind = "paragraph", lang?: LangCode): TextStats {
  const key = `${kind}\u0000${lang ?? ""}\u0000${body}`;
  let stats = recent.get(key);
  if (stats) {
    recent.delete(key); // most recently used last
  } else {
    stats = statsFromParsed(parseBody(body, kind), lang);
    if (recent.size >= RECENT_MAX) recent.delete(recent.keys().next().value!);
  }
  recent.set(key, stats);
  return { ...stats };
}

/** Stats per language for a segment's variants. Omitted variants and `zxx` are included as given. */
export function variantStats(
  variants: Record<LangCode, CheckVariant | string>,
  kind: SegmentKind = "paragraph"
): Record<LangCode, TextStats> {
  const out: Record<LangCode, TextStats> = {};
  for (const [lang, v] of Object.entries(variants)) {
    const body = typeof v === "string" ? v : v.omitted ? "" : v.body;
    out[lang] = textStats(body, kind, lang);
  }
  return out;
}
