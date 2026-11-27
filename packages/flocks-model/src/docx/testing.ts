/** Test helpers for the DOCX module: the app's sample documents as loaded documents. Tests only. */
import HARBOUR_ALMANAC from "../__fixtures__/samples/stress-test.3md?raw";
import LETTERS_OF_THE_ISLAND from "../__fixtures__/samples/letters-of-the-island.3md?raw";
import BASIC from "../__fixtures__/samples/basic.3md?raw";
import { buildInsertSegments } from "../importPayload";
import { parse3md } from "../trimd";
import type { Variant } from "../types";
import type { ExportableDocument } from "./write";

export const SAMPLES = { harbour: HARBOUR_ALMANAC, letters: LETTERS_OF_THE_ISLAND, basic: BASIC };

export function sampleDocument(text: string): ExportableDocument {
  const { document } = parse3md(text);
  const segments = buildInsertSegments(document).map((s, i) => ({ ...s, id: `seg-${i}` }));
  return {
    id: "doc-1",
    projectId: "proj-1",
    name: document.title[document.sourceLang] ?? "Sample",
    langs: document.langs,
    sourceLang: document.sourceLang,
    title: document.title,
    segments: segments.map((s) => ({
      id: s.id,
      documentId: "doc-1",
      rank: s.rank,
      kind: s.kind,
      attrs: s.attrs,
      variants: Object.fromEntries(
        Object.entries(s.variants).map(([lang, v], i): [string, Variant] => [
          lang,
          {
            segmentId: s.id,
            lang,
            body: v.body,
            omitted: v.omitted,
            revision: i + 1,
            basis: v.basis ?? null,
            workflow: v.workflow as Variant["workflow"],
            origin: v.origin as Variant["origin"],
            locked: false,
            updatedBy: null,
            updatedAt: null,
          },
        ])
      ),
    })),
  };
}
