/**
 * Review copies saved by LibreOffice (26.8): files in __fixtures__/libreoffice, made from the sample
 * "Letters of the Island" / "The Harbour Almanac" copies (see the README there). The document "now"
 * is the stamp itself, so every change found is one made in LibreOffice.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffReview, type ReviewChange } from "./diff";
import { openReviewDocx, readReviewRows } from "./read";

async function load(name: string) {
  const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, "__fixtures__/libreoffice", name)));
  const file = await openReviewDocx(bytes);
  expect(file.stamp, "LibreOffice keeps the stamp part").not.toBeNull();
  const stamp = file.stamp!;
  const read = readReviewRows(file, stamp);
  const current = stamp.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    attrs: r.attrs,
    variants: Object.fromEntries(Object.entries(r.variants).map(([l, v]) => [l, { body: v.body, revision: v.revision, omitted: v.omitted }])),
  }));
  let n = 0;
  // The app's comments as they were when the copy was made (all threads open).
  const currentComments = (stamp.comments ?? []).map((c) => ({ id: c.id, parentId: c.parentId, segmentId: c.segmentId, lang: c.lang, resolvedAt: null }));
  const { changes } = diffReview({ stamp, read, current, currentComments, newId: () => `new-${n++}` });
  const base = (segmentId: string, lang: string) => stamp.rows.find((r) => r.id === segmentId)!.variants[lang].body;
  return { file, stamp, read, changes, base };
}

const only = <T extends ReviewChange["type"]>(changes: ReviewChange[], type: T) => changes.filter((c): c is Extract<ReviewChange, { type: T }> => c.type === type);

describe("review copies saved by LibreOffice", () => {
  it("an untouched copy reads back exactly, in both layouts", async () => {
    for (const name of ["letters-si-resaved.docx", "harbour-table-resaved.docx"]) {
      const { file, stamp, read, changes } = await load(name);
      expect(file.exportId).toMatch(/^ex-/);
      expect(read.warnings).toEqual([]);
      expect(read.rows.map((r) => r.segmentIds)).toEqual(stamp.rows.map((r) => [r.id]));
      expect(changes).toEqual([]);
    }
  });

  it("English copy: replaced and bolded words, Enter, a new heading, a removed paragraph, a heading level", async () => {
    const { changes, base } = await load("letters-en-edited.docx");
    const texts = Object.fromEntries(only(changes, "text").map((c) => [c.segmentId, c.theirs]));
    expect(Object.keys(texts).sort()).toEqual(["seg-1", "seg-28", "seg-4", "seg-5"]);
    // Replace inside italics keeps the italics. A line break comes back as CommonMark's hard break
    // (`\` + newline), as the editor writes it when it saves (it reads a soft break as a line break too).
    expect(texts["seg-1"]).toBe(base("seg-1", "en").replace("*Brahmi*", "*the Brahmi script*").replace(/(?<!\\)\n/g, "\\\n"));
    // Bold on two words (the space before them wasn't made bold).
    expect(texts["seg-4"]).toBe("Today the Sinhala script has about **50** **basic letters**.");
    // Enter at the end of a paragraph, then typing: a new paragraph in the same row.
    expect(texts["seg-5"]).toBe(`${base("seg-5", "en")}\n\nType foundries followed soon after.`);
    // The first of the row's two English paragraphs removed.
    expect(texts["seg-28"]).toBe(base("seg-28", "en").split("\n\n")[1]);
    expect(only(changes, "kind")).toEqual([expect.objectContaining({ segmentId: "seg-6", base: { kind: "heading", attrs: { level: 3 } }, theirs: { kind: "heading", attrs: { level: 2 } } })]);
    expect(only(changes, "insert")).toEqual([
      expect.objectContaining({ afterId: "seg-28", shape: { kind: "heading", attrs: { level: 2 } }, variants: { en: "Further reading" } }),
    ]);
    expect(changes.every((c) => !c.conflict)).toBe(true);
    expect(changes).toHaveLength(6);
  });

  it("Sinhala copy: a heading edited and a paragraph added with Enter", async () => {
    const { changes, base } = await load("letters-si-edited.docx");
    expect(changes).toEqual([
      expect.objectContaining({ type: "text", segmentId: "seg-2", lang: "si", theirs: "ඉතිහාසය සහ සම්ප්‍රදාය" }),
      expect.objectContaining({ type: "text", segmentId: "seg-4", lang: "si", theirs: `${base("seg-4", "si")}\n\nනව ඡේදයක්.` }),
    ]);
  });

  it("side-by-side copy: a Tamil cell edited and a table row added", async () => {
    const { changes } = await load("letters-table-edited.docx");
    expect(changes).toEqual([
      expect.objectContaining({ type: "text", segmentId: "seg-0", lang: "ta", theirs: "தீவின் அழகிய எழுத்துகள்" }),
      expect.objectContaining({ type: "insert", afterId: "seg-28", shape: { kind: "paragraph", attrs: {} }, variants: { si: "අලුත් පේළිය", ta: "புதிய வரிசை", en: "A new row" } }),
    ]);
  });

  it("comments: LibreOffice keeps the exported threads (renumbered), so an untouched copy has no changes", async () => {
    const { stamp, read, changes } = await load("letters-table-comments-resaved.docx");
    expect(stamp.comments?.length).toBe(3);
    expect(read.comments.map((c) => c.text)).toEqual(expect.arrayContaining(["Is this right?", "Yes, it is.", "Whole-row note"]));
    expect(read.comments.find((c) => c.text === "Yes, it is.")?.parentWordId).toBe(read.comments.find((c) => c.text === "Is this right?")?.wordId);
    expect(changes).toEqual([]);
  });

  it("comments: a comment added, a thread resolved and a reply made in LibreOffice", async () => {
    const { changes } = await load("letters-en-comments-edited.docx");
    expect(changes.map((c) => c.type)).toEqual(["resolve", "comment", "comment"]);
    expect(changes[0]).toMatchObject({ type: "resolve", commentId: "c-row" });
    expect(changes).toContainEqual(
      expect.objectContaining({ type: "comment", parentId: null, target: { segmentId: "seg-4" }, lang: "en", author: "Ed Itor", text: "Check this number." })
    );
    // LibreOffice didn't link a reply made through its scripting API to its thread: it comes back as a
    // new thread on the same row (nothing is lost).
    expect(changes).toContainEqual(expect.objectContaining({ type: "comment", parentId: null, target: { segmentId: "seg-1" }, author: "Ed Itor", text: "Agreed, thanks." }));
  });
});
