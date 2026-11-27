import { describe, expect, it } from "vitest";
import type { ExportComment } from "./comments";
import { diffReview, type CurrentComment, type ReviewChange } from "./diff";
import { openReviewDocx, readReviewRows } from "./read";
import type { ReviewLayout } from "./stamp";
import { sampleDocument, SAMPLES } from "./testing";
import { writeReviewDocx } from "./write";
import { unzip, zip } from "./zip";

const doc = sampleDocument(SAMPLES.letters);
const decoder = new TextDecoder();

const COMMENTS: ExportComment[] = [
  { id: "c-root", parentId: null, segmentId: "seg-1", lang: "en", authorName: "Olive Owner", body: "Is Brahmi right here?", createdAt: "2026-11-20T10:00:00Z", resolvedAt: null },
  { id: "c-reply", parentId: "c-root", segmentId: "seg-1", lang: "en", authorName: "Tara Tamil", body: "Yes, it is.\nSee the chart.", createdAt: "2026-11-20T11:00:00Z", resolvedAt: null },
  { id: "c-row", parentId: null, segmentId: "seg-3", lang: null, authorName: "Olive Owner", body: "Whole-row note", createdAt: "2026-11-20T12:00:00Z", resolvedAt: null },
  { id: "c-ta", parentId: null, segmentId: "seg-3", lang: "ta", authorName: "Olive Owner", body: "Tamil only", createdAt: "2026-11-20T13:00:00Z", resolvedAt: null },
  { id: "c-done", parentId: null, segmentId: "seg-4", lang: "en", authorName: "Olive Owner", body: "Old thread", createdAt: "2026-11-20T09:00:00Z", resolvedAt: "2026-11-21T09:00:00Z" },
];
const current: CurrentComment[] = COMMENTS.map(({ id, parentId, segmentId, lang, resolvedAt }) => ({ id, parentId, segmentId, lang, resolvedAt }));

async function copy(layout: ReviewLayout) {
  const { bytes, stamp } = await writeReviewDocx({ doc, layout, exportId: "ex-abcdefghij", exportedBy: { id: null, name: "E" }, comments: COMMENTS });
  return { bytes, stamp };
}

async function parts(bytes: Uint8Array) {
  return new Map([...(await unzip(bytes))].map(([k, v]) => [k, decoder.decode(v)]));
}

async function edit(bytes: Uint8Array, change: (files: Map<string, string>) => void) {
  const files = await parts(bytes);
  change(files);
  return zip([...files].map(([name, data]) => ({ name, data })));
}

async function changesOf(bytes: Uint8Array) {
  const file = await openReviewDocx(bytes);
  const stamp = file.stamp!;
  const read = readReviewRows(file, stamp);
  const rows = stamp.rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    attrs: r.attrs,
    variants: Object.fromEntries(Object.entries(r.variants).map(([l, v]) => [l, { body: v.body, revision: v.revision, omitted: v.omitted }])),
  }));
  let n = 0;
  return { read, changes: diffReview({ stamp, read, current: rows, currentComments: current, newId: () => `n${n++}` }).changes };
}

const onlyComments = (changes: ReviewChange[]) => changes.filter((c) => c.type === "comment" || c.type === "resolve");

describe("comments in a review copy", () => {
  it("writes open threads as Word comments with linked replies, on the language they are about", async () => {
    const { bytes, stamp } = await copy({ kind: "table", langs: doc.langs });
    const files = await parts(bytes);
    const comments = files.get("word/comments.xml")!;
    expect(comments).toContain('w:author="Olive Owner"');
    expect(comments).toContain("Is Brahmi right here?");
    expect(comments).not.toContain("Old thread");
    expect(files.get("word/commentsExtended.xml")).toMatch(/w15:paraIdParent="[0-9A-F]{8}"/);
    expect(files.get("[Content_Types].xml")).toContain("/word/comments.xml");
    expect(files.get("word/_rels/document.xml.rels")).toContain("comments.xml");
    expect(stamp.comments?.map((c) => [c.id, c.lang])).toEqual([
      ["c-root", "en"],
      ["c-reply", "en"],
      ["c-row", null],
      ["c-ta", "ta"],
    ]);
    // The whole-row thread sits on the row's first language in the copy; the Tamil one in the Tamil cell.
    const read = readReviewRows(await openReviewDocx(bytes), stamp);
    const at = Object.fromEntries(read.comments.map((c) => [c.text.split("\n")[0], [read.rows[c.row!].segmentIds[0], c.lang]]));
    expect(at).toEqual({ "Is Brahmi right here?": ["seg-1", "en"], "Yes, it is.": ["seg-1", "en"], "Whole-row note": ["seg-3", "si"], "Tamil only": ["seg-3", "ta"] });
  });

  it("leaves out threads on languages not in the copy", async () => {
    const { bytes, stamp } = await copy({ kind: "flow", lang: "en" });
    expect(stamp.comments?.map((c) => c.id)).toEqual(["c-root", "c-reply", "c-row"]);
    expect((await parts(bytes)).get("word/comments.xml")).not.toContain("Tamil only");
  });

  it("an untouched copy brings no comment changes", async () => {
    for (const layout of [{ kind: "flow", lang: "en" }, { kind: "table", langs: doc.langs }] as ReviewLayout[]) {
      const { bytes } = await copy(layout);
      const { read, changes } = await changesOf(bytes);
      expect(read.warnings).toEqual([]);
      expect(changes).toEqual([]);
    }
  });

  it("reads a new comment, a reply to an app thread and a thread resolved in Word", async () => {
    const { bytes } = await copy({ kind: "flow", lang: "en" });
    const edited = await edit(bytes, (files) => {
      // A new comment on "Today the Sinhala script…" (seg-4), as Word writes it.
      const xml = files.get("word/document.xml")!;
      const at = xml.indexOf("Today the Sinhala script");
      const p = xml.lastIndexOf("<w:p>", at);
      const end = xml.indexOf("</w:p>", at);
      files.set(
        "word/document.xml",
        xml.slice(0, p) +
          xml.slice(p, end).replace(/(<w:bookmarkStart[^>]*\/>)/, '$1<w:commentRangeStart w:id="90"/>') +
          '<w:commentRangeEnd w:id="90"/><w:r><w:commentReference w:id="90"/></w:r>' +
          xml.slice(end)
      );
      const comments = files.get("word/comments.xml")!;
      const reply91 = `<w:comment w:id="91" w:author="Ed Itor" w:date="2026-11-26T10:00:00Z"><w:p w14:paraId="0000005B"><w:r><w:t>I agree.</w:t></w:r></w:p></w:comment>`;
      const new90 = `<w:comment w:id="90" w:author="Ed Itor" w:date="2026-11-26T10:00:00Z"><w:p w14:paraId="0000005A"><w:r><w:t>Check this number.</w:t></w:r></w:p></w:comment>`;
      files.set("word/comments.xml", comments.replace("</w:comments>", `${new90}${reply91}</w:comments>`));
      // The reply hangs off the app's first thread (paraId 00000001); that thread is marked done.
      const ex = files.get("word/commentsExtended.xml")!;
      files.set(
        "word/commentsExtended.xml",
        ex
          .replace('w15:paraId="00000001" w15:done="0"', 'w15:paraId="00000001" w15:done="1"')
          .replace("</w15:commentsEx>", '<w15:commentEx w15:paraId="0000005A" w15:done="0"/><w15:commentEx w15:paraId="0000005B" w15:paraIdParent="00000001" w15:done="0"/></w15:commentsEx>')
      );
      // The reply is anchored where its thread is (Word repeats the range for replies).
      const d = files.get("word/document.xml")!;
      files.set("word/document.xml", d.replace('<w:commentRangeStart w:id="0"/>', '<w:commentRangeStart w:id="0"/><w:commentRangeStart w:id="91"/>'));
    });
    const { changes } = await changesOf(edited);
    expect(onlyComments(changes)).toEqual([
      expect.objectContaining({ type: "resolve", commentId: "c-root" }),
      expect.objectContaining({ type: "comment", parentId: null, target: { segmentId: "seg-4" }, lang: "en", author: "Ed Itor", text: "Check this number." }),
      expect.objectContaining({ type: "comment", parentId: "c-root", parentIsNew: false, target: { segmentId: "seg-1" }, text: "I agree." }),
    ]);
    expect(changes.filter((c) => c.type === "text")).toEqual([]);
  });

  it("matches app comments a word processor renumbered", async () => {
    const { bytes } = await copy({ kind: "flow", lang: "en" });
    const renumbered = await edit(bytes, (files) => {
      for (const name of ["word/comments.xml", "word/document.xml"]) {
        files.set(name, files.get(name)!.replace(/w:id="(\d)"/g, (_m, n: string) => `w:id="${Number(n) + 40}"`).replace(/(commentRange(?:Start|End)|commentReference) w:id="(\d)"/g, (_m, tag: string, n: string) => `${tag} w:id="${Number(n) + 40}"`));
      }
    });
    expect((await changesOf(renumbered)).changes).toEqual([]);
  });
});
