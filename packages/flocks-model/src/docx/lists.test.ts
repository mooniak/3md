/** Numbered lists in Word copies: formats, restarts and Sinhala/Tamil letters out, and back in. */
import { describe, expect, it } from "vitest";
import { delimOf, formatOf, listLabel, listNumbers } from "../lists";
import type { SegmentAttrs, Variant } from "../types";
import { openReviewDocx, readReviewRows } from "./read";
import { writeReviewDocx, type ExportableDocument } from "./write";
import { unzip } from "./zip";

const LANGS = ["si", "ta", "en"];
const decoder = new TextDecoder();

function document(items: Array<[string, SegmentAttrs | null]>): ExportableDocument {
  return {
    id: "doc-1",
    projectId: "proj-1",
    name: "Lists",
    langs: LANGS,
    sourceLang: "en",
    title: {},
    segments: items.map(([id, attrs], i) => ({
      id,
      documentId: "doc-1",
      rank: `a${String.fromCharCode(97 + i)}`,
      kind: attrs ? "list_item" : "paragraph",
      attrs: attrs ?? {},
      variants: Object.fromEntries(
        LANGS.map((lang): [string, Variant] => [
          lang,
          { segmentId: id, lang, body: `${id} ${lang}`, omitted: false, revision: 1, basis: null, workflow: "draft", origin: "human", locked: false, updatedBy: null, updatedAt: null },
        ])
      ),
    })),
  };
}

const ITEMS: Array<[string, SegmentAttrs | null]> = [
  ["a", { ordered: true, depth: 0, format: "upper-roman", delim: "paren" }],
  ["a1", { ordered: true, depth: 1, format: "lower-alpha", delim: "parens" }],
  ["a2", { ordered: true, depth: 1, format: "lower-alpha", delim: "parens" }],
  ["b", { ordered: true, depth: 0, format: "upper-roman", delim: "paren" }],
  ["p", null],
  ["c", { ordered: true, depth: 0, format: "upper-roman", delim: "paren", start: "continue" }],
  ["d", { ordered: true, depth: 0, format: "upper-roman", delim: "paren", start: 9 }],
  ["e", { ordered: true, depth: 0, format: "upper-roman", delim: "paren" }],
];

/** What Word shows for each numbered paragraph: simulates Word's numbering over numbering.xml. */
function wordLabels(documentXml: string, numberingXml: string): Map<string, string> {
  const abstracts = new Map<string, Array<{ start: number; format: string; text: string }>>();
  for (const [, id, body] of numberingXml.matchAll(/<w:abstractNum w:abstractNumId="(\d+)">(.*?)<\/w:abstractNum>/g)) {
    abstracts.set(
      id,
      [...body.matchAll(/<w:lvl w:ilvl="\d+"><w:start w:val="(\d+)"\/><w:numFmt w:val="(\w+)"\/><w:lvlText w:val="([^"]*)"\/>/g)].map(([, start, format, text]) => ({ start: Number(start), format, text }))
    );
  }
  const nums = new Map([...numberingXml.matchAll(/<w:num w:numId="(\d+)"><w:abstractNumId w:val="(\d+)"\/>/g)].map(([, num, abs]) => [num, abs]));
  const counters = new Map<string, number[]>();
  const roman = (n: number) => ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"][n];
  const show = (n: number, format: string) => (format === "upperRoman" ? roman(n) : format === "lowerLetter" ? String.fromCharCode(96 + n) : String(n));
  const out = new Map<string, string>();
  for (const [, para] of documentXml.matchAll(/<w:p>(.*?)<\/w:p>/g)) {
    const num = /<w:ilvl w:val="(\d+)"\/><w:numId w:val="(\d+)"\/>/.exec(para);
    const name = /w:name="(_T[^"]+)"/.exec(para);
    const text = [...para.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
    if (!num || !name) continue;
    const levels = abstracts.get(nums.get(num[2])!)!;
    if (levels[Number(num[1])].format === "bullet") continue;
    const c = counters.get(num[2]) ?? levels.map((l) => l.start - 1);
    const d = Number(num[1]);
    c[d] += 1;
    for (let k = d + 1; k < c.length; k++) c[k] = levels[k].start - 1;
    counters.set(num[2], c);
    out.set(text, levels[d].text.replace(/%(\d)/g, (_, k) => show(c[Number(k) - 1], levels[Number(k) - 1].format)));
  }
  return out;
}

describe("numbered lists in Word copies", () => {
  it("shows the app's numbers in every column, Sinhala and Tamil letters included", async () => {
    const doc = document(ITEMS);
    const { bytes } = await writeReviewDocx({ doc, layout: { kind: "table", langs: LANGS }, exportId: "ex-abcdefghij", exportedBy: { id: "u", name: "U" } });
    const files = await unzip(bytes);
    const labels = wordLabels(decoder.decode(files.get("word/document.xml")!), decoder.decode(files.get("word/numbering.xml")!));
    const numbers = listNumbers(doc.segments);
    for (const segment of doc.segments) {
      if (segment.kind !== "list_item") continue;
      for (const lang of LANGS) expect([segment.id, lang, labels.get(`${segment.id} ${lang}`)]).toEqual([segment.id, lang, listLabel(numbers.get(segment.id)!, segment.attrs, lang)]);
    }
    expect(labels.get("a1 si")).toBe("(අ)");
    expect(labels.get("a2 ta")).toBe("(ஆ)");
    expect(labels.get("a2 en")).toBe("(b)");
    expect(labels.get("c en")).toBe("III)");
    expect(labels.get("e en")).toBe("X)");
  });

  it("reads formats back, and keeps restarts and Latin letters from the app", async () => {
    const items: Array<[string, SegmentAttrs | null]> = [...ITEMS, ["f", { ordered: true, depth: 0, format: "lower-alpha", latin: true }]];
    const doc = document(items);
    const { bytes } = await writeReviewDocx({ doc, layout: { kind: "table", langs: LANGS }, exportId: "ex-abcdefghij", exportedBy: { id: "u", name: "U" } });
    const file = await openReviewDocx(bytes);
    const { rows } = readReviewRows(file, file.stamp!);
    const byId = new Map(rows.map((r) => [r.segmentIds[0], r]));
    // As shown: formats the depth gives anyway aren't stored.
    const shown = (a: SegmentAttrs) => ({ ordered: a.ordered, depth: a.depth, format: formatOf(a), delim: delimOf(a), latin: a.latin, start: a.start });
    for (const [id, attrs] of items) if (attrs) expect([id, shown(byId.get(id)!.attrs)]).toEqual([id, shown(attrs)]);
  });
});
