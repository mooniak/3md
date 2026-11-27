import { describe, expect, it } from "vitest";
import { diffReview, oversizedText, wordDiff, type CurrentRow, type ReviewChange } from "./diff";
import { openReviewDocx, readReviewRows, type ReadResult } from "./read";
import type { ReviewLayout, ReviewStamp } from "./stamp";
import { sampleDocument, SAMPLES } from "./testing";
import { writeReviewDocx, type ExportableDocument } from "./write";

const doc = sampleDocument(SAMPLES.letters);

/** The document as the app has it, straight after the export. */
function currentOf(d: ExportableDocument): CurrentRow[] {
  return d.segments.map((s) => ({
    id: s.id,
    kind: s.kind,
    attrs: s.attrs,
    variants: Object.fromEntries(Object.entries(s.variants).map(([l, v]) => [l, { body: v.body, revision: v.revision, omitted: v.omitted }])),
  }));
}

async function setup(layout: ReviewLayout) {
  const { bytes } = await writeReviewDocx({ doc, layout, exportId: "ex-abcdefghij", exportedBy: { id: null, name: "E" } });
  const file = await openReviewDocx(bytes);
  const stamp = file.stamp!;
  const read = readReviewRows(file, stamp);
  let n = 0;
  const diff = (r: ReadResult = read, current: CurrentRow[] = currentOf(doc)) => diffReview({ stamp, read: r, current, newId: () => `new-${n++}` }).changes;
  return { stamp, read, diff };
}

const clone = <T>(x: T): T => structuredClone(x);
const paragraphIndex = (stamp: ReviewStamp, lang: string) => stamp.rows.findIndex((r) => r.kind === "paragraph" && r.variants[lang]?.body && !r.variants[lang].body.includes("\n\n"));
const types = (changes: ReviewChange[]) => changes.map((c) => c.type);

describe("diffReview", () => {
  it("finds nothing in an untouched copy", async () => {
    for (const layout of [{ kind: "flow", lang: "si" }, { kind: "table", langs: doc.langs }] as ReviewLayout[]) {
      const { diff } = await setup(layout);
      expect(diff()).toEqual([]);
    }
  });

  it("proposes text changes, and marks a conflict when the app changed the same text", async () => {
    const { stamp, read, diff } = await setup({ kind: "flow", lang: "en" });
    const i = paragraphIndex(stamp, "en");
    const r = clone(read);
    r.rows[i].variants.en = "Edited in Word.";
    const [change] = diff(r);
    expect(change).toMatchObject({ type: "text", segmentId: stamp.rows[i].id, lang: "en", theirs: "Edited in Word.", conflict: false });

    const current = currentOf(doc);
    current[i].variants.en = { ...current[i].variants.en, body: "Edited in the app.", revision: 99 };
    expect(diff(r, current)[0]).toMatchObject({ type: "text", conflict: true, ours: "Edited in the app.", base: stamp.rows[i].variants.en.body });
  });

  it("skips text the app already has", async () => {
    const { stamp, read, diff } = await setup({ kind: "flow", lang: "en" });
    const i = paragraphIndex(stamp, "en");
    const r = clone(read);
    r.rows[i].variants.en = "Same everywhere.";
    const current = currentOf(doc);
    current[i].variants.en = { ...current[i].variants.en, body: "Same everywhere.", revision: 99 };
    expect(diff(r, current)).toEqual([]);
  });

  it("places new rows after the row before them, in order", async () => {
    const { stamp, read, diff } = await setup({ kind: "flow", lang: "en" });
    const r = clone(read);
    r.rows.splice(2, 0, { segmentIds: [], kind: "heading", attrs: { level: 2 }, variants: { en: "New" } }, { segmentIds: [], kind: "paragraph", attrs: {}, variants: { en: "Also new" } });
    const changes = diff(r);
    expect(changes).toEqual([
      expect.objectContaining({ type: "insert", newId: "new-0", afterId: stamp.rows[1].id, shape: { kind: "heading", attrs: { level: 2 } }, variants: { en: "New" } }),
      expect.objectContaining({ type: "insert", newId: "new-1", afterId: "new-0", variants: { en: "Also new" } }),
    ]);
  });

  it("in a one-language copy, a removed paragraph clears that language; a row with nothing else is deleted", async () => {
    const { stamp, read, diff } = await setup({ kind: "flow", lang: "en" });
    const i = paragraphIndex(stamp, "en");
    const r = clone(read);
    r.rows.splice(i, 1);
    expect(diff(r)).toEqual([expect.objectContaining({ type: "text", segmentId: stamp.rows[i].id, lang: "en", theirs: "" })]);

    const current = currentOf(doc);
    for (const l of Object.keys(current[i].variants)) if (l !== "en") current[i].variants[l] = { ...current[i].variants[l], body: "" };
    expect(diff(r, current)).toEqual([expect.objectContaining({ type: "delete", segmentId: stamp.rows[i].id })]);
  });

  it("deletes a row removed from a side-by-side copy", async () => {
    const { stamp, read, diff } = await setup({ kind: "table", langs: doc.langs });
    const r = clone(read);
    r.rows.splice(3, 1);
    expect(types(diff(r))).toEqual(["delete"]);
    expect(diff(r)[0]).toMatchObject({ segmentId: stamp.rows[3].id });
  });

  it("proposes joins, kind changes and moves", async () => {
    const { stamp, read, diff } = await setup({ kind: "flow", lang: "en" });
    const r = clone(read);
    // Join rows 4 and 5, make row 2 a level-3 heading, move row 7 above row 6.
    r.rows[4] = { ...r.rows[4], segmentIds: [stamp.rows[4].id, stamp.rows[5].id], variants: { en: `${read.rows[4].variants.en}\n\n${read.rows[5].variants.en}` } };
    r.rows.splice(5, 1);
    r.rows[1] = { ...r.rows[1], kind: "heading", attrs: { level: 3 } };
    const [six, seven] = [r.rows[5], r.rows[6]];
    r.rows[5] = seven;
    r.rows[6] = six;
    const changes = diff(r);
    expect(changes.find((c) => c.type === "merge")).toMatchObject({ segmentIds: [stamp.rows[4].id, stamp.rows[5].id] });
    expect(changes.find((c) => c.type === "kind")).toMatchObject({ segmentId: stamp.rows[1].id, theirs: { kind: "heading", attrs: { level: 3 } } });
    expect(changes.filter((c) => c.type === "move")).toHaveLength(1);
    // Joined text equal to the rows' texts together is no text change.
    expect(changes.some((c) => c.type === "text")).toBe(false);
  });

  it("reports edits to rows the app deleted since, and offers them back as new rows", async () => {
    const { stamp, read } = await setup({ kind: "flow", lang: "en" });
    const i = paragraphIndex(stamp, "en");
    const r = clone(read);
    r.rows[i].variants.en = "Still wanted.";
    const current = currentOf(doc).filter((row) => row.id !== stamp.rows[i].id);
    const result = diffReview({ stamp, read: r, current, newId: () => "n" });
    expect(result.goneRows).toEqual([stamp.rows[i].id]);
    expect(result.changes).toEqual([expect.objectContaining({ type: "insert", conflict: true, variants: { en: "Still wanted." } })]);
  });
});

describe("wordDiff", () => {
  it("marks added and removed words", () => {
    expect(wordDiff("කොළඹ වරාය නගරය", "කොළඹ අලුත් වරාය")).toEqual([
      { op: "same", text: "කොළඹ " },
      { op: "add", text: "අලුත් " },
      { op: "same", text: "වරාය" },
      { op: "del", text: " නගරය" },
    ]);
    expect(wordDiff("", "new")).toEqual([{ op: "add", text: "new" }]);
  });

  it("shows a mostly rewritten text as old, then new", () => {
    expect(wordDiff("Write once, line it up in every language.", "Edited in Word.")).toEqual([
      { op: "del", text: "Write once, line it up in every language." },
      { op: "add", text: "Edited in Word." },
    ]);
  });
});

describe("oversizedText", () => {
  const big = "අ".repeat(400_000); // 3 bytes each in UTF-8: 1.2 MB, over the 1 MiB a row's text may hold
  it("names the languages whose text is too large to store", () => {
    expect(oversizedText({ id: "1", type: "text", conflict: false, segmentId: "s", lang: "si", base: "", theirs: big, ours: "" })).toEqual(["si"]);
    expect(oversizedText({ id: "2", type: "insert", conflict: false, newId: "n", afterId: null, shape: { kind: "paragraph", attrs: {} }, variants: { si: big, en: "ok" } })).toEqual(["si"]);
    expect(oversizedText({ id: "3", type: "text", conflict: false, segmentId: "s", lang: "en", base: "", theirs: "x".repeat(1_048_576), ours: "" })).toEqual([]);
    expect(oversizedText({ id: "4", type: "move", conflict: false, segmentId: "s", afterId: null })).toEqual([]);
  });
});
