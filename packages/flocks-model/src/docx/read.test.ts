import { describe, expect, it } from "vitest";
import { bodyParagraphs, isBreak, type Inline } from "./inline";
import { inlinesToMarkdown, paragraphsToBody } from "./markdown";
import { openReviewDocx, readReviewRows, ReviewFileError } from "./read";
import type { ReviewLayout } from "./stamp";
import { sampleDocument, SAMPLES } from "./testing";
import { writeReviewDocx, type ExportableDocument } from "./write";
import { unzip, zip } from "./zip";

const BY = { id: "u1", name: "Editor" };
const decoder = new TextDecoder();

async function exported(doc: ExportableDocument, layout: ReviewLayout) {
  const { bytes, stamp } = await writeReviewDocx({ doc, layout, exportId: "ex-abcdefghij", exportedBy: BY });
  return { bytes, stamp };
}

/** Rewrite parts of a .docx (as a word processor would on save). */
async function edit(bytes: Uint8Array, change: (files: Map<string, string>) => void): Promise<Uint8Array> {
  const parts = await unzip(bytes);
  const files = new Map([...parts].map(([k, v]) => [k, decoder.decode(v)]));
  change(files);
  return zip([...files].map(([name, data]) => ({ name, data })));
}

const editDocument = (bytes: Uint8Array, change: (xml: string) => string) =>
  edit(bytes, (files) => files.set("word/document.xml", change(files.get("word/document.xml")!)));

async function read(bytes: Uint8Array) {
  const file = await openReviewDocx(bytes);
  if (!file.stamp) throw new Error("no stamp");
  return readReviewRows(file, file.stamp);
}

/** The paragraph (`<w:p>…</w:p>`) holding a bookmark. */
function paragraphWith(xml: string, anchor: string): string {
  const at = xml.indexOf(`w:name="${anchor}"`);
  const start = xml.lastIndexOf("<w:p>", at);
  const end = xml.indexOf("</w:p>", at) + 6;
  return xml.slice(start, end);
}

const strip = (items: Inline[]) => items.map((i) => (isBreak(i) ? i : { ...i }));

describe("runs back to CommonMark", () => {
  it("escapes text that would read as markup", () => {
    expect(inlinesToMarkdown([{ text: "# not *a* [heading] <b> 1. x \\ `y`" }])).toBe("\\# not \\*a\\* \\[heading\\] \\<b\\> 1. x \\\\ \\`y\\`");
    expect(inlinesToMarkdown([{ text: "1. first" }])).toBe("1\\. first");
    expect(inlinesToMarkdown([{ text: "- dash" }, { break: true }, { text: "+ plus" }])).toBe("\\- dash\\\n\\+ plus");
  });

  it("keeps whitespace outside emphasis and nests marks", () => {
    expect(inlinesToMarkdown([{ text: "a" }, { text: " bold ", bold: true }, { text: "b" }])).toBe("a **bold** b");
    expect(inlinesToMarkdown([{ text: "x", bold: true }, { text: "y", bold: true, italic: true }])).toBe("**x*y***");
    expect(inlinesToMarkdown([{ text: "see ", href: "https://e.org/a_(b)" }, { text: "here", href: "https://e.org/a_(b)", bold: true }])).toBe(
      "[see **here**](<https://e.org/a_(b)>)"
    );
    expect(inlinesToMarkdown([{ text: "a`b", code: true }])).toBe("``a`b``");
  });

  it("reads back as the same runs for every body in the samples", () => {
    for (const text of Object.values(SAMPLES)) {
      for (const segment of sampleDocument(text).segments) {
        for (const v of Object.values(segment.variants)) {
          const paragraphs = bodyParagraphs(v.body, segment.kind);
          const body = paragraphsToBody(paragraphs, segment.kind);
          expect(bodyParagraphs(body, segment.kind).map(strip)).toEqual(paragraphs.map(strip));
          expect(paragraphsToBody(bodyParagraphs(body, segment.kind), segment.kind)).toBe(body);
        }
      }
    }
  });
});

describe("openReviewDocx", () => {
  it("refuses files that aren't Word documents", async () => {
    await expect(openReviewDocx(new TextEncoder().encode("hello"))).rejects.toBeInstanceOf(ReviewFileError);
    const notWord = await zip([{ name: "a.txt", data: "x" }]);
    await expect(openReviewDocx(notWord)).rejects.toBeInstanceOf(ReviewFileError);
  });

  it("finds the export id in the stamp, else the document properties, else the footer", async () => {
    const doc = sampleDocument(SAMPLES.basic);
    const { bytes } = await exported(doc, { kind: "flow", lang: "en" });
    expect((await openReviewDocx(bytes)).exportId).toBe("ex-abcdefghij");

    const noStamp = await edit(bytes, (f) => {
      for (const k of [...f.keys()]) if (k.startsWith("customXml/")) f.delete(k);
    });
    const a = await openReviewDocx(noStamp);
    expect(a.stamp).toBeNull();
    expect(a.exportId).toBe("ex-abcdefghij");
    expect(a.documentId).toBe("doc-1");

    const footerOnly = await edit(noStamp, (f) => f.delete("docProps/custom.xml"));
    const b = await openReviewDocx(footerOnly);
    expect(b.exportId).toBe("ex-abcdefghij");
    expect(b.documentId).toBeNull();
  });
});

describe("readReviewRows: an untouched copy", () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    const doc = sampleDocument(text);
    const layouts: ReviewLayout[] = [...doc.langs.map((lang): ReviewLayout => ({ kind: "flow", lang })), { kind: "table", langs: doc.langs }];
    // Some of the languages side by side (the first and the last, skipping the ones between).
    if (doc.langs.length >= 3) layouts.push({ kind: "table", langs: [doc.langs[0], doc.langs[doc.langs.length - 1]] });
    for (const layout of layouts) {
      it(`reads ${name} (${layout.kind === "flow" ? layout.lang : `table: ${layout.langs.join(", ")}`}) back exactly as exported`, async () => {
        const { bytes, stamp } = await exported(doc, layout);
        if (layout.kind === "table") expect(stamp.layout).toEqual(layout);
        const result = await read(bytes);
        expect(result.warnings).toEqual([]);
        expect(result.title).toBeTruthy();
        expect(result.rows.map((r) => r.segmentIds)).toEqual(stamp.rows.map((r) => [r.id]));
        result.rows.forEach((row, i) => {
          const s = stamp.rows[i];
          expect(row.kind).toBe(s.kind);
          expect(row.attrs).toEqual(s.attrs);
          const expected = Object.fromEntries(Object.entries(s.variants).filter(([, v]) => v.anchor).map(([l, v]) => [l, v.body]));
          expect(row.variants).toEqual(expected);
        });
      });
    }
  }
});

describe("readReviewRows: edits made in a word processor", () => {
  const doc = sampleDocument(SAMPLES.letters);
  const flow: ReviewLayout = { kind: "flow", lang: "en" };

  async function flowCopy() {
    const { bytes, stamp } = await exported(doc, flow);
    const anchorOf = (i: number) => stamp.rows[i].variants.en?.anchor ?? stamp.rows[i].variants.zxx.anchor!;
    const paragraphRow = stamp.rows.findIndex((r) => r.kind === "paragraph" && r.variants.en && r.variants.en.body.split("\n\n").length === 1 && !r.variants.en.body.includes("]("));
    return { bytes, stamp, anchorOf, paragraphRow };
  }

  it("ignores how Word splits runs, revision ids and proofing marks", async () => {
    const { bytes, stamp } = await flowCopy();
    const noisy = await editDocument(bytes, (xml) =>
      xml
        .replace(/<w:p>/g, '<w:p w:rsidR="00A1B2C3" w:rsidRDefault="00A1B2C3">')
        .replace(/<w:r>/g, '<w:proofErr w:type="spellStart"/><w:r w:rsidRPr="00D4E5F6">')
        .replace(/<w:t xml:space="preserve">([^<]{4})([^<]+)<\/w:t>/g, '<w:t xml:space="preserve">$1</w:t></w:r><w:r><w:t xml:space="preserve">$2</w:t>')
    );
    const result = await read(noisy);
    expect(result.rows.map((r) => r.segmentIds[0])).toEqual(stamp.rows.map((r) => r.id));
    for (const [i, row] of result.rows.entries()) {
      const s = stamp.rows[i];
      // Splitting a run inside formatting drops the formatting of the split-off part; plain rows stay exact.
      if (!/[*`[<]/.test(Object.values(s.variants)[0].body)) expect(row.variants).toEqual(Object.fromEntries(Object.entries(s.variants).map(([l, v]) => [l, v.body])));
    }
  });

  it("reads changed text and bold, leaving other rows as they were", async () => {
    const { bytes, stamp, anchorOf, paragraphRow } = await flowCopy();
    const anchor = anchorOf(paragraphRow);
    const edited = await editDocument(bytes, (xml) => {
      const p = paragraphWith(xml, anchor);
      const changed = p.replace(/<w:r>(<w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr>)?<w:t xml:space="preserve">([^<]*)<\/w:t><\/w:r>/, (_m, rPr: string | undefined, text: string) => {
        const props = (rPr ?? "<w:rPr></w:rPr>").replace("<w:rPr>", "<w:rPr><w:b/>");
        return `<w:r>${props}<w:t xml:space="preserve">Changed ${text}</w:t></w:r>`;
      });
      return xml.replace(p, changed);
    });
    const result = await read(edited);
    const row = result.rows.find((r) => r.segmentIds[0] === stamp.rows[paragraphRow].id)!;
    expect(row.variants.en).toMatch(/^\*\*Changed /);
    const others = result.rows.filter((r) => r !== row);
    for (const r of others) {
      const s = stamp.rows.find((x) => x.id === r.segmentIds[0])!;
      expect(Object.values(r.variants)[0]).toBe(Object.values(s.variants)[0].body);
    }
  });

  it("drops a deleted row and keeps the rest", async () => {
    const { bytes, stamp, anchorOf, paragraphRow } = await flowCopy();
    const edited = await editDocument(bytes, (xml) => xml.replace(paragraphWith(xml, anchorOf(paragraphRow)), ""));
    const result = await read(edited);
    expect(result.rows.map((r) => r.segmentIds[0])).toEqual(stamp.rows.filter((_, i) => i !== paragraphRow).map((r) => r.id));
  });

  it("keeps a paragraph added with Enter in the same row, and a new heading as a new row", async () => {
    const { bytes, stamp, anchorOf, paragraphRow } = await flowCopy();
    const edited = await editDocument(bytes, (xml) => {
      const p = paragraphWith(xml, anchorOf(paragraphRow));
      return xml.replace(
        p,
        `${p}<w:p><w:r><w:t>Another paragraph.</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>A new section</w:t></w:r></w:p>`
      );
    });
    const result = await read(edited);
    const at = result.rows.findIndex((r) => r.segmentIds[0] === stamp.rows[paragraphRow].id);
    expect(result.rows[at].variants.en).toBe(`${stamp.rows[paragraphRow].variants.en.body}\n\nAnother paragraph.`);
    expect(result.rows[at + 1]).toEqual({ segmentIds: [], kind: "heading", attrs: { level: 2 }, variants: { en: "A new section" } });
    expect(result.rows[at + 2].segmentIds).toEqual([stamp.rows[paragraphRow + 1].id]);
  });

  it("reads two rows joined in the file as one row anchored to both", async () => {
    const { bytes, stamp, anchorOf } = await flowCopy();
    const i = stamp.rows.findIndex((r, k) => r.kind === "paragraph" && stamp.rows[k + 1]?.kind === "paragraph" && r.variants.en && stamp.rows[k + 1].variants.en);
    const edited = await editDocument(bytes, (xml) => {
      const a = paragraphWith(xml, anchorOf(i));
      const b = paragraphWith(xml, anchorOf(i + 1));
      const joined = a.slice(0, -"</w:p>".length) + b.replace(/^<w:p>(<w:pPr>(?:(?!<\/w:pPr>).)*<\/w:pPr>)?/, "");
      return xml.replace(a + b, joined);
    });
    const result = await read(edited);
    expect(result.rows.find((r) => r.segmentIds.length === 2)?.segmentIds).toEqual([stamp.rows[i].id, stamp.rows[i + 1].id]);
  });

  it("handles a bookmark end that Word moved to the start of the next paragraph", async () => {
    const { bytes, stamp, anchorOf, paragraphRow } = await flowCopy();
    const edited = await editDocument(bytes, (xml) => {
      const p = paragraphWith(xml, anchorOf(paragraphRow));
      const end = /<w:bookmarkEnd w:id="\d+"\/>/.exec(p)![0];
      const after = xml.indexOf(p) + p.length;
      const next = xml.indexOf("<w:p>", after);
      // Right after the next paragraph's properties, before its text.
      const pPr = /^<w:p>(<w:pPr>(?:(?!<\/w:pPr>)[\s\S])*<\/w:pPr>)?/.exec(xml.slice(next))![0];
      const at = next + pPr.length;
      expect(xml.slice(at, at + 4)).toMatch(/^<w:(r|b)/);
      const moved = xml.slice(0, at) + end + xml.slice(at);
      return moved.replace(p, p.replace(end, ""));
    });
    const result = await read(edited);
    expect(result.rows.map((r) => r.segmentIds)).toEqual(stamp.rows.map((r) => [r.id]));
  });

  it("reads tracked changes as accepted, with a warning", async () => {
    const { bytes, stamp, anchorOf, paragraphRow } = await flowCopy();
    const edited = await editDocument(bytes, (xml) => {
      const p = paragraphWith(xml, anchorOf(paragraphRow));
      const changed = p.replace(/<w:bookmarkEnd/, '<w:ins w:id="90" w:author="Ed"><w:r><w:t xml:space="preserve"> Added.</w:t></w:r></w:ins><w:del w:id="91" w:author="Ed"><w:r><w:delText>Gone</w:delText></w:r></w:del><w:bookmarkEnd');
      return xml.replace(p, changed);
    });
    const result = await read(edited);
    const row = result.rows.find((r) => r.segmentIds[0] === stamp.rows[paragraphRow].id)!;
    expect(row.variants.en).toBe(`${stamp.rows[paragraphRow].variants.en.body} Added.`);
    expect(result.warnings.map((w) => w.code)).toContain("tracked-changes");
  });

  it("reads files whose writer used other namespace prefixes", async () => {
    const { bytes, stamp } = await flowCopy();
    const renamed = await editDocument(bytes, (xml) =>
      xml.replace(/<(\/?)w:/g, "<$1ns0:").replace(/ w:/g, " ns0:").replace('xmlns:ns0="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', "").replace("<ns0:document ", '<ns0:document xmlns:ns0="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ')
    );
    const result = await read(renamed);
    expect(result.rows.map((r) => r.segmentIds[0])).toEqual(stamp.rows.map((r) => r.id));
  });
});

describe("readReviewRows: side by side", () => {
  const doc = sampleDocument(SAMPLES.letters);

  it("reads a changed cell for its language only, and a new table row as a new row", async () => {
    const layout: ReviewLayout = { kind: "table", langs: doc.langs };
    const { bytes, stamp } = await exported(doc, layout);
    const i = stamp.rows.findIndex((r) => r.kind === "paragraph" && r.variants.ta?.anchor && !r.variants.ta.body.includes("\n\n"));
    const taAnchor = stamp.rows[i].variants.ta.anchor!;
    const edited = await editDocument(bytes, (xml) => {
      const p = paragraphWith(xml, taAnchor);
      const changed = p.replace(/(<w:bookmarkStart[^>]*\/>)[\s\S]*(<w:bookmarkEnd)/, '$1<w:r><w:t>புதிய உரை</w:t></w:r>$2');
      const cells = doc.langs.map((l) => `<w:tc><w:p><w:r><w:t>new ${l}</w:t></w:r></w:p></w:tc>`).join("");
      return xml.replace(p, changed).replace("</w:tbl>", `<w:tr>${cells}</w:tr></w:tbl>`);
    });
    const result = await read(edited);
    const row = result.rows.find((r) => r.segmentIds[0] === stamp.rows[i].id)!;
    expect(row.variants.ta).toBe("புதிய உரை");
    for (const lang of doc.langs.filter((l) => l !== "ta")) if (stamp.rows[i].variants[lang]?.anchor) expect(row.variants[lang]).toBe(stamp.rows[i].variants[lang].body);
    expect(result.rows[result.rows.length - 1]).toEqual({
      segmentIds: [],
      kind: "paragraph",
      attrs: {},
      variants: Object.fromEntries(doc.langs.map((l) => [l, `new ${l}`])),
    });
  });
});
