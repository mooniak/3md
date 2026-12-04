/**
 * Build `insert_segments` payloads from a Multilingual Markdown document, for loading converted
 * legacy content into the database. Pure: no Supabase, no I/O.
 *
 * Choices made here:
 * - Ranks are spread evenly over the whole document, so chunking never changes order.
 * - Every non-empty translation is imported as in sync with its source (`basis` 0 =
 *   the source's first revision; the database starts every imported variant at
 *   revision 0), unless the file flags it `stale`. Legacy content never does.
 */

import { ranksBetween } from "./rank";
import type { TrimdDocument } from "./trimd/types";
import type { SegmentAttrs, SegmentKind } from "./types";

export interface InsertVariantInput {
  body: string;
  omitted: boolean;
  workflow: string;
  origin: string;
  basis?: number;
}

export interface InsertSegmentInput {
  id: string;
  rank: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
  variants: Record<string, InsertVariantInput>;
}

export function buildInsertSegments(doc: TrimdDocument): InsertSegmentInput[] {
  const ranks = ranksBetween(null, null, doc.segments.length);
  return doc.segments.map((segment, i) => ({
    id: segment.id,
    rank: ranks[i],
    kind: segment.kind,
    attrs: segment.attrs,
    variants: Object.fromEntries(
      Object.entries(segment.variants).map(([lang, v]) => {
        const input: InsertVariantInput = {
          body: v.body,
          omitted: v.omitted,
          workflow: v.workflow,
          origin: v.origin,
        };
        // A translation flagged stale gets no basis, so it reads as behind the source.
        if (lang !== "zxx" && lang !== doc.sourceLang && v.body !== "" && !v.stale) input.basis = 0;
        return [lang, input];
      })
    ),
  }));
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
