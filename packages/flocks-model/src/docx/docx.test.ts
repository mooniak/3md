import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { bodyParagraphs } from "./inline";
import { chooseStamp, isReviewStamp, newExportId, sameStamp, stampFromXml, stampToXml, type ReviewLayout, type ReviewStamp } from "./stamp";
import { sampleDocument, SAMPLES } from "./testing";
import { reviewFileName, writeReviewDocx } from "./write";
import { crc32, zip } from "./zip";

/** Test-side unzip: reads the central directory, checks CRCs. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const csize = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const localNameLen = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localNameLen + localExtra;
    const data = bytes.subarray(start, start + csize);
    const raw = method === 8 ? new Uint8Array(inflateRawSync(data)) : data;
    expect(crc32(raw)).toBe(crc);
    out.set(name, decoder.decode(raw));
    at += 46 + nameLen;
  }
  return out;
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const error = doc.getElementsByTagName("parsererror")[0];
  if (error) throw new Error(`XML error: ${error.textContent}`);
  return doc;
}

const BY = { id: "user-1", name: "Editor Person" };
const AT = new Date("2026-11-19T10:00:00Z");

describe("bodyParagraphs", () => {
  it("formats bold, italic, code, links, sub/sup and breaks", () => {
    const [p] = bodyParagraphs("**කොළඹ** *city* `x` [web](https://example.org) [term](term:bawa) H<sub>2</sub>O x<sup>2</sup>\\\nnext", "heading");
    expect(p).toEqual([
      { text: "කොළඹ", bold: true },
      { text: " " },
      { text: "city", italic: true },
      { text: " " },
      { text: "x", code: true },
      { text: " " },
      { text: "web", href: "https://example.org" },
      { text: " term H" },
      { text: "2", sub: true },
      { text: "O x" },
      { text: "2", sup: true },
      { break: true },
      { text: "next" },
    ]);
  });

  it("splits paragraph rows on blank lines and keeps an empty paragraph for empty text", () => {
    expect(bodyParagraphs("one\n\ntwo", "paragraph")).toHaveLength(2);
    expect(bodyParagraphs("", "paragraph")).toEqual([[]]);
  });

  it("keeps code and raw rows literal", () => {
    expect(bodyParagraphs("**a**\n  b", "code")).toEqual([[{ text: "**a**" }, { break: true }, { text: "  b" }]]);
  });
});

describe("zip", () => {
  it("round-trips stored and deflated entries with UTF-8 names", async () => {
    const text = "සිංහල தமிழ் ".repeat(200);
    for (const compress of [false, true]) {
      const files = unzip(await zip([{ name: "a.txt", data: "hello" }, { name: "දත්ත/b.txt", data: text }], { compress }));
      expect(files.get("a.txt")).toBe("hello");
      expect(files.get("දත්ත/b.txt")).toBe(text);
    }
  });
});

describe("stamp", () => {
  it("survives XML escaping", () => {
    const stamp: ReviewStamp = {
      format: "tritext-docx",
      version: 1,
      exportId: newExportId(),
      exportedAt: AT.toISOString(),
      exportedBy: BY,
      document: { id: "d", projectId: "p", name: "<A & B> ]]>", title: {}, langs: ["si"], sourceLang: "si" },
      layout: { kind: "flow", lang: "si" },
      rows: [],
    };
    expect(stampFromXml(stampToXml(stamp))).toEqual(stamp);
    expect(stampFromXml("<stamp>nope</stamp>")).toBeNull();
    expect(stamp.exportId).toMatch(/^ex-[a-z2-9]{10}$/);
  });

  const valid = (): ReviewStamp => ({
    format: "tritext-docx",
    version: 1,
    exportId: "ex-abcdefghij",
    exportedAt: AT.toISOString(),
    exportedBy: BY,
    document: { id: "d", projectId: "p", name: "Doc", title: { si: "මාතෘකාව" }, langs: ["si", "en"], sourceLang: "si" },
    layout: { kind: "table", langs: ["si", "en"] },
    rows: [
      {
        id: "r1",
        kind: "list_item",
        attrs: { ordered: true, depth: 1, format: "lower-alpha", start: "continue", limits: { chars: 40 } },
        variants: {
          si: { anchor: "_Tr1_si", body: "එක", omitted: false, revision: 3, basis: null, workflow: "draft", locked: false, origin: "human" },
          en: { anchor: null, body: "", omitted: true, revision: null, basis: 2, workflow: "approved", locked: true, origin: "machine" },
        },
      },
    ],
    comments: [{ id: "c1", parentId: null, segmentId: "r1", lang: "si", author: "A", text: "hi", wordId: "0" }],
  });

  it("reads a well-formed stamp", () => {
    expect(stampFromXml(stampToXml(valid()))).toEqual(valid());
  });

  it("refuses stamps whose shape is wrong (a hand-made or damaged part)", () => {
    const broken: Array<(s: ReviewStamp) => void> = [
      (s) => delete (s as Partial<ReviewStamp>).document,
      (s) => ((s as unknown as { exportId: number }).exportId = 7),
      (s) => (s.exportId = "EX-1"),
      (s) => (s.document.langs = ["si", "<b>"]),
      (s) => (s.document.sourceLang = "Not A Tag"),
      (s) => ((s.layout as { kind: string }).kind = "grid"),
      (s) => delete (s.rows[0] as Partial<ReviewStamp["rows"][0]>).variants,
      (s) => ((s.rows[0] as { kind: string }).kind = "script"),
      (s) => ((s.rows[0].attrs as { depth: unknown }).depth = "2"),
      (s) => ((s.rows[0].attrs as { format: unknown }).format = "disc; color: red"),
      (s) => ((s.rows[0].attrs as { limits: unknown }).limits = { chars: "x" }),
      (s) => ((s.rows[0].variants.si as { revision: unknown }).revision = "3"),
      (s) => ((s.rows[0].variants.si as { workflow: unknown }).workflow = "published"),
      (s) => ((s.rows[0].variants.si as { body: unknown }).body = { toString: 1 }),
      (s) => (s.rows[0].variants = { "../x": s.rows[0].variants.si }),
      (s) => ((s.comments![0] as { segmentId: unknown }).segmentId = null),
    ];
    for (const breakIt of broken) {
      const stamp = valid();
      breakIt(stamp);
      expect(stampFromXml(stampToXml(stamp)), JSON.stringify(stamp).slice(0, 200)).toBeNull();
    }
    // More rows than any document has (checked on the object: writing 100,000 rows as XML is slow).
    const huge = valid();
    huge.rows = Array.from({ length: 100_001 }, () => huge.rows[0]);
    expect(isReviewStamp(huge)).toBe(false);
  });
});

describe("chooseStamp", () => {
  const stamp = (name: string): ReviewStamp => ({
    format: "tritext-docx",
    version: 1,
    exportId: "ex-abcdefghij",
    exportedAt: AT.toISOString(),
    exportedBy: BY,
    document: { id: "d", projectId: "p", name, title: {}, langs: ["si"], sourceLang: "si" },
    layout: { kind: "flow", lang: "si" },
    rows: [],
  });

  it("prefers the stamp the server recorded over the one in the file", async () => {
    const asked: string[] = [];
    const chosen = await chooseStamp(stamp("from the file"), "ex-abcdefghij", async (id) => (asked.push(id), stamp("recorded")));
    expect(asked).toEqual(["ex-abcdefghij"]);
    expect(chosen).toEqual({ stamp: stamp("recorded"), source: "server" });
  });

  it("falls back to the file's stamp when the server has none", async () => {
    expect(await chooseStamp(stamp("from the file"), "ex-abcdefghij", async () => null)).toEqual({ stamp: stamp("from the file"), source: "file" });
    expect(await chooseStamp(null, "ex-abcdefghij", async () => null)).toEqual({ stamp: null, source: null });
  });

  it("doesn't use a recorded stamp that is malformed or for another export", async () => {
    const other = { ...stamp("recorded"), exportId: "ex-zzzzzzzzzz" };
    expect(await chooseStamp(stamp("file"), "ex-abcdefghij", async () => other)).toEqual({ stamp: stamp("file"), source: "file" });
    expect(await chooseStamp(null, "ex-abcdefghij", async () => ({ format: "tritext-docx" }))).toEqual({ stamp: null, source: null });
  });

  it("compares stamps by content, whatever order their keys are in (the server keeps JSONB)", () => {
    const a = stamp("same");
    const reordered = JSON.parse(
      JSON.stringify({ rows: a.rows, layout: a.layout, document: { ...a.document }, exportedBy: a.exportedBy, exportedAt: a.exportedAt, exportId: a.exportId, version: a.version, format: a.format })
    ) as ReviewStamp;
    expect(sameStamp(a, reordered)).toBe(true);
    expect(sameStamp(a, { ...a, comments: undefined })).toBe(true);
    expect(sameStamp(a, stamp("other name"))).toBe(false);
    expect(sameStamp(a, { ...a, exportedBy: { id: "someone-else", name: a.exportedBy.name } })).toBe(false);
  });

  it("doesn't look up an export id that isn't one", async () => {
    let asked = false;
    await chooseStamp(null, "../../etc", async () => ((asked = true), null));
    expect(asked).toBe(false);
  });
});

describe("writeReviewDocx", () => {
  const doc = sampleDocument(SAMPLES.harbour);

  async function exportParts(layout: ReviewLayout) {
    const result = await writeReviewDocx({ doc, layout, exportId: "ex-testmnpqrs", exportedBy: BY, exportedAt: AT, fonts: { si: "Noto Sans Sinhala" } });
    return { ...result, files: unzip(result.bytes) };
  }

  it("writes a well-formed package in both layouts", async () => {
    const layouts: ReviewLayout[] = [{ kind: "flow", lang: "si" }, { kind: "table", langs: doc.langs }];
    for (const layout of layouts) {
      const { files } = await exportParts(layout);
      expect([...files.keys()][0]).toBe("[Content_Types].xml");
      for (const [name, xml] of files) if (name.endsWith(".xml") || name.endsWith(".rels")) parseXml(xml);
    }
  });

  it("anchors every exported variant with a unique, balanced bookmark listed in the stamp", async () => {
    const layouts: ReviewLayout[] = [{ kind: "flow", lang: "ta" }, { kind: "table", langs: doc.langs }];
    for (const layout of layouts) {
      const { files, stamp } = await exportParts(layout);
      const xml = files.get("word/document.xml")!;
      const names = [...xml.matchAll(/<w:bookmarkStart w:id="(\d+)" w:name="([^"]+)"\/>/g)];
      const ends = [...xml.matchAll(/<w:bookmarkEnd w:id="(\d+)"\/>/g)].map((m) => m[1]);
      expect(names.map((m) => m[1]).sort()).toEqual([...ends].sort());
      const anchors = stamp.rows.flatMap((r) => Object.values(r.variants).map((v) => v.anchor)).filter(Boolean);
      expect(names.map((m) => m[2])).toEqual(anchors);
      expect(new Set(anchors).size).toBe(anchors.length);
      for (const a of anchors) expect(a!.length).toBeLessThanOrEqual(40);
    }
  });

  it("stores the stamp in the file, and the export id in a property and the footer", async () => {
    const { files, stamp } = await exportParts({ kind: "table", langs: ["si", "en"] });
    expect(stampFromXml(files.get("customXml/item1.xml")!)).toEqual(stamp);
    expect(files.get("docProps/custom.xml")).toContain("ex-testmnpqrs");
    expect(files.get("word/footer1.xml")).toContain("ex-testmnpqrs");
    expect(stamp.document.id).toBe("doc-1");
    expect(stamp.layout).toEqual({ kind: "table", langs: ["si", "en"] });
    const row = stamp.rows.find((r) => r.variants.si);
    expect(row?.variants.si.revision).toBeGreaterThan(0);
  });

  it("leaves omitted variants out of a flowing copy, and keeps them as empty cells in a table", async () => {
    const omitted = doc.segments.find((s) => Object.entries(s.variants).some(([l, v]) => l !== "zxx" && v.omitted))!;
    const lang = Object.entries(omitted.variants).find(([, v]) => v.omitted)![0];
    const flow = await exportParts({ kind: "flow", lang });
    expect(flow.stamp.rows.some((r) => r.id === omitted.id)).toBe(false);
    const table = await exportParts({ kind: "table", langs: doc.langs });
    expect(table.stamp.rows.find((r) => r.id === omitted.id)?.variants[lang]).toMatchObject({ anchor: null, omitted: true });
  });

  it("lays pages out as asked, else landscape for three or more languages side by side", async () => {
    const page = async (layout: ReviewLayout, orientation?: "portrait" | "landscape") => {
      const result = await writeReviewDocx({ doc, layout, exportId: "ex-testmnpqrs", exportedBy: BY, exportedAt: AT, orientation });
      return unzip(result.bytes).get("word/document.xml")!.match(/<w:pgSz [^>]*\/>/)![0];
    };
    expect(doc.langs.length).toBeGreaterThanOrEqual(3);
    expect(await page({ kind: "table", langs: doc.langs })).toContain(`w:orient="landscape"`);
    expect(await page({ kind: "table", langs: doc.langs }, "portrait")).not.toContain("landscape");
    expect(await page({ kind: "flow", lang: "si" })).not.toContain("landscape");
    expect(await page({ kind: "flow", lang: "si" }, "landscape")).toContain(`w:orient="landscape"`);
  });

  it("maps row kinds, lists, links, fonts, languages and right-to-left text", async () => {
    const { files } = await exportParts({ kind: "table", langs: doc.langs });
    const xml = files.get("word/document.xml")!;
    expect(xml).toMatch(/<w:pStyle w:val="Heading1"\/>/);
    expect(xml).toContain(`<w:rFonts w:ascii="Noto Sans Sinhala"`);
    expect(xml).toContain(`<w:lang w:val="si" w:bidi="si"/>`);
    expect(xml).toContain("<w:rtl/>");
    expect(xml).toContain("<w:bidi/>");
    expect(xml).toContain(`w:orient="landscape"`);
    // Every list and hyperlink reference resolves.
    const numbering = files.get("word/numbering.xml")!;
    for (const [, id] of xml.matchAll(/<w:numId w:val="(\d+)"\/>/g)) expect(numbering).toContain(`<w:num w:numId="${id}">`);
    const rels = files.get("word/_rels/document.xml.rels")!;
    for (const [, id] of xml.matchAll(/<w:hyperlink r:id="([^"]+)"/g)) expect(rels).toContain(`Id="${id}"`);
    expect(xml).toMatch(/<w:numId w:val="\d+"\/>/);
  });

  it("writes whole, in-range heading levels and list levels whatever the stored attributes say", async () => {
    const odd = sampleDocument(SAMPLES.letters);
    const heading = odd.segments.find((s) => s.kind === "heading")!;
    const item = odd.segments.find((s) => s.kind === "list_item")!;
    const write = async () => unzip((await writeReviewDocx({ doc: odd, layout: { kind: "flow", lang: odd.langs[0] }, exportId: "ex-a", exportedBy: BY, exportedAt: AT })).bytes).get("word/document.xml")!;
    for (const level of ["x", 2.4, 99]) {
      heading.attrs = { ...heading.attrs, level: level as number };
      item.attrs = { ...item.attrs, depth: 2.5 };
      const xml = await write();
      expect(xml).not.toMatch(/Heading(NaN|\d*\.|[7-9]|\d\d)/);
      expect(xml).not.toMatch(/<w:ilvl w:val="[^"]*\.[^"]*"/);
    }
  });

  it("restarts numbered lists per run and per column", async () => {
    const letters = sampleDocument(SAMPLES.letters);
    const { bytes } = await writeReviewDocx({ doc: letters, layout: { kind: "table", langs: letters.langs }, exportId: "ex-a", exportedBy: BY, exportedAt: AT });
    const files = unzip(bytes);
    const used = new Set([...files.get("word/document.xml")!.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThanOrEqual(letters.langs.length);
  });

  it("refuses a layout without the document's languages", async () => {
    await expect(writeReviewDocx({ doc, layout: { kind: "flow", lang: "fr" }, exportId: "ex-a", exportedBy: BY })).rejects.toThrow();
  });
});

describe("reviewFileName", () => {
  it("keeps any script and drops characters file systems refuse", () => {
    const at = new Date(2026, 10, 26, 9, 5, 7); // local time
    expect(reviewFileName("කොළඹ: වරාය / 2026?", { kind: "flow", lang: "si" }, at)).toBe("කොළඹ- වරාය - 2026- (si) 2026-11-26 at 09.05.07.docx");
    expect(reviewFileName("  ", { kind: "table", langs: ["si", "ta"] }, at)).toBe("document (si, ta) 2026-11-26 at 09.05.07.docx");
  });

  it("drops trailing dots and spaces, quickly however many there are", () => {
    const at = new Date(2026, 10, 26, 9, 5, 7);
    const layout = { kind: "flow", lang: "en" } as const;
    expect(reviewFileName("Notes. . ..", layout, at)).toBe("Notes (en) 2026-11-26 at 09.05.07.docx");
    expect(reviewFileName("v1.2 final", layout, at)).toBe("v1.2 final (en) 2026-11-26 at 09.05.07.docx");
    const start = performance.now();
    expect(reviewFileName("a" + ".".repeat(50_000) + "x", layout, at)).toMatch(/^a\.{99} \(en\)/);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("gives copies made a second apart different names", () => {
    const layout = { kind: "flow", lang: "en" } as const;
    expect(reviewFileName("Notes", layout, new Date(2026, 0, 2, 23, 59, 58))).not.toBe(reviewFileName("Notes", layout, new Date(2026, 0, 2, 23, 59, 59)));
  });
});
