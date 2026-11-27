/**
 * Paragraph alignment inside a segment.
 *
 * A segment is the unit of alignment, usually one paragraph in every
 * language (1:1). When languages diverge (e.g. Sinhala uses three paragraphs
 * where English uses two), the segment simply holds a different number of
 * paragraphs per language (n:m). Nothing is forced to line up that doesn't.
 */

import type { LangCode } from "./languages";

const BLANK_LINE = /\n[ \t]*\n/;

/** Split a paragraph-kind body into its paragraphs (blank-line separated). */
export function splitParagraphs(body: string): string[] {
  return body
    .split(BLANK_LINE)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

export function joinParagraphs(paragraphs: string[]): string {
  return paragraphs.join("\n\n");
}

export function paragraphCount(body: string): number {
  return splitParagraphs(body).length;
}

type BodyInput = { body: string; omitted?: boolean };

/** Paragraph count per language, skipping omitted and empty variants. */
export function paragraphCounts(variants: Record<LangCode, BodyInput>): Record<LangCode, number> {
  const counts: Record<LangCode, number> = {};
  for (const [lang, v] of Object.entries(variants)) {
    if (v.omitted) continue;
    const n = paragraphCount(v.body);
    if (n > 0) counts[lang] = n;
  }
  return counts;
}

export type AlignmentShape =
  /** Every written language has exactly one paragraph */
  | { type: "one-to-one" }
  /** Every written language has the same number k > 1 of paragraphs: can be split into k aligned segments */
  | { type: "splittable"; count: number }
  /** Paragraph counts differ between languages */
  | { type: "grouped"; counts: Record<LangCode, number> };

export function alignmentShape(variants: Record<LangCode, BodyInput>): AlignmentShape {
  const counts = paragraphCounts(variants);
  const values = new Set(Object.values(counts));
  if (values.size === 0) return { type: "one-to-one" };
  if (values.size > 1) return { type: "grouped", counts };
  const [count] = values;
  return count === 1 ? { type: "one-to-one" } : { type: "splittable", count };
}

/**
 * Split equally-sized multi-paragraph bodies into aligned groups, one per
 * paragraph. Returns null when counts differ (keep the segment grouped).
 * Languages that are empty or omitted get '' in every group.
 *
 * Used by the data migration and the editor's "split into aligned rows".
 */
export function splitAligned(
  variants: Record<LangCode, BodyInput>
): Array<Record<LangCode, string>> | null {
  const shape = alignmentShape(variants);
  if (shape.type === "grouped") return null;
  const count = shape.type === "splittable" ? shape.count : 1;

  const groups: Array<Record<LangCode, string>> = Array.from({ length: count }, () => ({}));
  for (const [lang, v] of Object.entries(variants)) {
    const paragraphs = v.omitted ? [] : splitParagraphs(v.body);
    groups.forEach((group, i) => {
      group[lang] = paragraphs[i] ?? "";
    });
  }
  return groups;
}
