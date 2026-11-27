/**
 * Write a DOCX review copy of a document (docs/redesign/DOCX_ROUNDTRIP.md, milestone 1).
 *
 * - `flow`: one language as a normal document. `table`: languages side by side, one table row per row.
 * - Every variant in the file is wrapped in a hidden bookmark (`_T…`): the row anchors.
 * - The stamp (ids, revisions, exported text) goes into a custom XML part; the export id also into
 *   a document property and the footer.
 *
 * Framework-free: returns bytes; the caller downloads them.
 */

import { getLanguageInfo, MONO_LANG, type LangCode } from "../languages";
import { delimOf, depthOf, formatOf, listLabel, listNumbers, ownLetters, withDelim } from "../lists";
import type { DocumentRecord, ListFormat, Segment, SegmentKind, Variant } from "../types";
import { commentsExtendedXml, commentsXml, numberComments, type ExportComment } from "./comments";
import { bodyParagraphs, isBreak, type Inline, type TextRun } from "./inline";
import { languageLabel } from "./labels";
import {
  APP_PROPS,
  contentTypes,
  coreProps,
  customProps,
  customXmlItemProps,
  footerXml,
  numberingXml,
  type WordLevel,
  R_NS,
  REL,
  relationshipsXml,
  SETTINGS,
  STYLES,
  W_NS,
  type Relationship,
} from "./parts";
import { escapeXml, stampToXml, type ReviewLayout, type ReviewStamp, type StampRow, type StampVariant } from "./stamp";
import { zip } from "./zip";

/** What the writer reads: a loaded document (`LoadedDocument` from the data layer fits). */
export interface ExportableDocument extends DocumentRecord {
  name: string;
  segments: Array<Segment & { variants: Record<LangCode, Variant> }>;
}

export interface ReviewExportInput {
  doc: ExportableDocument;
  layout: ReviewLayout;
  exportId: string;
  exportedBy: { id: string | null; name: string };
  exportedAt?: Date;
  /** Font family per language (from the admin font list); unset languages use the app's default. */
  fonts?: Record<LangCode, string>;
  /** Deflate the parts (default true) */
  compress?: boolean;
  /** The document's comments: open threads on rows in the copy are written as Word comments. */
  comments?: ExportComment[];
  /** Page orientation; by default landscape for three or more languages side by side, else portrait. */
  orientation?: PageOrientation;
}

export type PageOrientation = "portrait" | "landscape";

/** The orientation a copy gets when none is asked for: landscape for three or more columns. */
export const defaultOrientation = (layout: ReviewLayout): PageOrientation => (layout.kind === "table" && layout.langs.length >= 3 ? "landscape" : "portrait");

export interface ReviewExport {
  bytes: Uint8Array;
  stamp: ReviewStamp;
  fileName: string;
}

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// A4, 2 cm margins, in twentieths of a point.
const PAGE = { short: 11906, long: 16838, margin: 1134 };

const NO_PROOF_SCRIPTS = new Set(["Zyyy", "Zxxx"]);
const EAST_ASIAN_SCRIPTS = new Set(["Hani", "Hans", "Hant", "Hira", "Kana", "Jpan", "Hang", "Kore"]);
const SIMPLE_SCRIPTS = new Set(["Latn", "Cyrl", "Grek"]);

interface LangStyle {
  lang: LangCode;
  rtl: boolean;
  font: string | undefined;
  /** `<w:lang …/>`, or "" for language-neutral text */
  langTag: string;
}

class Writer {
  private rels: Relationship[] = [];
  private hyperlinks = new Map<string, string>();
  private nums: Array<{ numId: number; levels?: Array<WordLevel | undefined> }> = [];
  private bookmarkId = 0;
  private langStyles = new Map<LangCode, LangStyle>();

  /** Word comment ids per `${segmentId}\u0000${lang}` */
  commentsAt = new Map<string, string[]>();

  constructor(private fonts: Record<LangCode, string>) {}

  rel(type: string, target: string, external = false): string {
    const id = `rId${this.rels.length + 1}`;
    this.rels.push({ id, type, target, external });
    return id;
  }

  relationships() {
    return this.rels;
  }

  numbering() {
    return numberingXml(this.nums);
  }

  /** A new list; numbered lists pass their (still empty) levels, which the caller fills in as it goes. */
  newList(levels?: Array<WordLevel | undefined>): number {
    const numId = this.nums.length + 1;
    this.nums.push({ numId, levels });
    return numId;
  }

  style(lang: LangCode): LangStyle {
    let s = this.langStyles.get(lang);
    if (s) return s;
    const info = getLanguageInfo(lang);
    let langTag = "";
    if (lang !== MONO_LANG && !NO_PROOF_SCRIPTS.has(info.script)) {
      const tag = escapeXml(lang);
      if (EAST_ASIAN_SCRIPTS.has(info.script)) langTag = `<w:lang w:val="${tag}" w:eastAsia="${tag}"/>`;
      else if (SIMPLE_SCRIPTS.has(info.script)) langTag = `<w:lang w:val="${tag}"/>`;
      else langTag = `<w:lang w:val="${tag}" w:bidi="${tag}"/>`;
    }
    s = { lang, rtl: info.dir === "rtl", font: this.fonts[lang], langTag };
    this.langStyles.set(lang, s);
    return s;
  }

  private hyperlinkRel(href: string): string {
    let id = this.hyperlinks.get(href);
    if (!id) {
      id = this.rel(REL.hyperlink, href, true);
      this.hyperlinks.set(href, id);
    }
    return id;
  }

  run(run: TextRun, s: LangStyle, literal: boolean): string {
    let rPr = "";
    if (run.href) rPr += `<w:rStyle w:val="Hyperlink"/>`;
    else if (run.code) rPr += `<w:rStyle w:val="InlineCode"/>`;
    if (s.font && !run.code && !literal) {
      const f = escapeXml(s.font);
      rPr += `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`;
    }
    if (run.bold) rPr += `<w:b/><w:bCs/>`;
    if (run.italic) rPr += `<w:i/><w:iCs/>`;
    if (run.sub) rPr += `<w:vertAlign w:val="subscript"/>`;
    else if (run.sup) rPr += `<w:vertAlign w:val="superscript"/>`;
    if (s.rtl) rPr += `<w:rtl/>`;
    rPr += s.langTag;
    const text = run.text
      .split("\t")
      .map((part) => (part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : ""))
      .join("<w:tab/>");
    const r = `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}${text}</w:r>`;
    return run.href ? `<w:hyperlink r:id="${this.hyperlinkRel(run.href)}" w:history="1">${r}</w:hyperlink>` : r;
  }

  inlines(items: Inline[], s: LangStyle, literal: boolean): string {
    return items.map((i) => (isBreak(i) ? `<w:r><w:br/></w:r>` : this.run(i, s, literal))).join("");
  }

  /** `pPr` holds properties that come before `w:bidi` in the schema; `after` those that come after it (spacing). */
  paragraph(pPr: string, content: string, s: LangStyle | null, bookmark?: { start?: string; end?: string }, after = ""): string {
    const props = pPr + (s?.rtl ? "<w:bidi/>" : "") + after;
    return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${bookmark?.start ?? ""}${content}${bookmark?.end ?? ""}</w:p>`;
  }

  /** The paragraphs of one variant, wrapped in its anchor bookmark (and the ranges of its comments). */
  variant(segmentId: string, kind: SegmentKind, pPr: string, body: string, lang: LangCode, anchor: string, inCell = false): string {
    const literal = kind === "code" || kind === "raw";
    // Code and raw rows are source text: always left to right.
    const s = literal ? { ...this.style(lang), rtl: false } : this.style(lang);
    const paragraphs = bodyParagraphs(body, kind);
    const id = this.bookmarkId++;
    // In a table cell, a heading needs no space above: the row border separates it.
    const after = inCell && kind === "heading" ? `<w:spacing w:before="0"/>` : "";
    const comments = this.commentsAt.get(`${segmentId}\u0000${lang}`) ?? [];
    const rangeStarts = comments.map((c) => `<w:commentRangeStart w:id="${c}"/>`).join("");
    const rangeEnds = comments
      .map((c) => `<w:commentRangeEnd w:id="${c}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${c}"/></w:r>`)
      .join("");
    return paragraphs
      .map((items, i) =>
        this.paragraph(pPr, this.inlines(items, s, literal), s, {
          start: i === 0 ? `<w:bookmarkStart w:id="${id}" w:name="${anchor}"/>${rangeStarts}` : undefined,
          end: i === paragraphs.length - 1 ? `${rangeEnds}<w:bookmarkEnd w:id="${id}"/>` : undefined,
        }, after)
      )
      .join("");
  }
}

/** A heading's level as a whole number 1–6, whatever the stored attribute holds. */
function headingLevel(attrs: Segment["attrs"]): number {
  const level = Math.round(Number(attrs.level ?? 1));
  return Number.isFinite(level) ? Math.min(6, Math.max(1, level)) : 1;
}

/** Paragraph properties of a row kind. `numId` only for list items. */
function kindPPr(segment: Segment, numId?: number): string {
  switch (segment.kind) {
    case "heading":
      return `<w:pStyle w:val="Heading${headingLevel(segment.attrs)}"/>`;
    case "list_item":
      return `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${depthOf(segment.attrs)}"/><w:numId w:val="${numId}"/></w:numPr>`;
    case "quote":
      return `<w:pStyle w:val="Quote"/>`;
    case "code":
      return `<w:pStyle w:val="Code"/>`;
    case "raw":
      return `<w:pStyle w:val="Raw"/>`;
    default:
      return "";
  }
}

/** Word's number formats for the app's (letters in a language's own script are written as fixed text). */
const WORD_FORMATS: Record<ListFormat, string> = {
  decimal: "decimal",
  "lower-alpha": "lowerLetter",
  "upper-alpha": "upperLetter",
  "lower-roman": "lowerRoman",
  "upper-roman": "upperRoman",
};

interface OpenList {
  numId: number;
  /** Numbered lists: each level's definition (set when first used) and Word's count so far */
  levels?: Array<WordLevel | undefined>;
  counts?: number[];
}

/**
 * Numbered and bulleted lists per column: a list continues while rows are list items.
 *
 * Word numbers a list itself, so each numbered item is checked against what Word would show next
 * (its count per level, restarting deeper levels at their start). Where that differs from the app's
 * number (`listNumbers`: a restart, a list carried on, a change of format), a new Word list starts
 * there, with its levels starting at the app's numbers. Word has no Sinhala or Tamil letter formats,
 * so those labels are written as fixed text, one Word list per item.
 */
class Lists {
  private open = new Map<string, OpenList>();
  constructor(
    private writer: Writer,
    private numbers: Map<string, number>
  ) {}

  numId(column: string, segment: Segment, lang: LangCode): number {
    const ordered = !!segment.attrs.ordered;
    const key = `${column}\u0000${ordered}`;
    let list = this.open.get(key);
    if (!ordered) {
      if (!list) {
        list = { numId: this.writer.newList() };
        this.open.set(key, list);
      }
      return list.numId;
    }
    const n = this.numbers.get(segment.id) ?? 1;
    const depth = depthOf(segment.attrs);
    const format = formatOf(segment.attrs);
    const fixed = (format === "lower-alpha" || format === "upper-alpha") && !segment.attrs.latin && !!ownLetters(lang);
    const level: WordLevel = {
      format: WORD_FORMATS[format],
      text: fixed ? listLabel(n, segment.attrs, lang) : withDelim(`%${depth + 1}`, delimOf(segment.attrs)),
      start: n,
    };
    const had = list?.levels?.[depth];
    const fits = list && (!had || (!fixed && had.format === level.format && had.text === level.text && list.counts![depth] + 1 === n));
    if (!fits) {
      const levels: Array<WordLevel | undefined> = [];
      list = { numId: this.writer.newList(levels), levels, counts: Array(9).fill(0) };
      this.open.set(key, list);
    }
    if (!list!.levels![depth]) list!.levels![depth] = level;
    const counts = list!.counts!;
    counts[depth] = n;
    // Word restarts the deeper levels at their start values.
    for (let k = depth + 1; k < counts.length; k++) counts[k] = (list!.levels![k]?.start ?? 1) - 1;
    return list!.numId;
  }

  end(column?: string) {
    for (const key of [...this.open.keys()]) if (column === undefined || key.startsWith(`${column}\u0000`)) this.open.delete(key);
  }
}

const isMono = (segment: { variants: Record<LangCode, Variant> }) => MONO_LANG in segment.variants;

function stampVariant(v: Variant | undefined, anchor: string | null): StampVariant {
  return {
    anchor,
    body: v?.body ?? "",
    omitted: v?.omitted ?? false,
    revision: v ? v.revision : null,
    basis: v?.basis ?? null,
    workflow: v?.workflow ?? "draft",
    locked: v?.locked ?? false,
    origin: v?.origin ?? "human",
  };
}

function anchorName(doc: ExportableDocument, rowIndex: number, lang: LangCode): string {
  return `_T${rowIndex.toString(36)}_${lang === MONO_LANG ? "z" : doc.langs.indexOf(lang)}`;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** When a copy was made, in local time, as file names can carry it: `2026-11-26 at 18.30.15`. */
export function fileTimestamp(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} at ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
}

/**
 * A file name that keeps Sinhala, Tamil and any other script, without characters file systems refuse.
 * It says which languages the copy has and when it was made, so copies don't replace each other.
 */
export function reviewFileName(name: string, layout: ReviewLayout, at: Date): string {
  const langs = layout.kind === "flow" ? [layout.lang] : layout.langs;
  // eslint-disable-next-line no-control-regex
  let base = name.replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, "-").replace(/\s+/g, " ").trim();
  // Trailing dots and spaces (Windows drops them). A loop: /[. ]+$/ is quadratic on long runs of them.
  let end = base.length;
  while (end > 0 && (base[end - 1] === "." || base[end - 1] === " ")) end--;
  base = base.slice(0, end);
  const chars = Array.from(base);
  if (chars.length > 100) base = chars.slice(0, 100).join("").trim();
  return `${base || "document"} (${langs.join(", ")}) ${fileTimestamp(at)}.docx`;
}

export async function writeReviewDocx(input: ReviewExportInput): Promise<ReviewExport> {
  const { doc, layout } = input;
  const exportedAt = input.exportedAt ?? new Date();
  const writer = new Writer(input.fonts ?? {});
  const lists = new Lists(writer, listNumbers(doc.segments));
  const langs = layout.kind === "flow" ? [layout.lang] : layout.langs.filter((l) => doc.langs.includes(l));
  if (langs.length === 0 || (layout.kind === "flow" && !doc.langs.includes(layout.lang))) {
    throw new Error("The review copy needs at least one of the document's languages.");
  }
  const landscape = (input.orientation ?? defaultOrientation(layout.kind === "table" ? { kind: "table", langs } : layout)) === "landscape";
  const pageWidth = landscape ? PAGE.long : PAGE.short;
  const textWidth = pageWidth - 2 * PAGE.margin;

  // Open comment threads, placed on the text of the language they are about (a thread about the whole
  // row goes on the row's first language in the copy). Threads on text not in the copy are left out.
  const segmentsById = new Map(doc.segments.map((sg) => [sg.id, sg]));
  const inCopy = (segment: ExportableDocument["segments"][number]): LangCode[] => {
    if (isMono(segment)) return [MONO_LANG];
    return langs.filter((l) => !segment.variants[l]?.omitted);
  };
  const numbered = numberComments(input.comments ?? [], (root) => {
    const segment = segmentsById.get(root.segmentId);
    if (!segment) return null;
    const here = inCopy(segment);
    if (root.lang === null) return here[0] ?? null;
    return here.includes(root.lang) ? root.lang : null;
  });
  writer.commentsAt = numbered.at;

  const stampRows: StampRow[] = [];
  let body = "";

  if (layout.kind === "flow") {
    const s = writer.style(layout.lang);
    const title = doc.title[layout.lang]?.trim() || doc.name;
    body += writer.paragraph(`<w:pStyle w:val="Title"/>`, writer.inlines([{ text: title }], s, false), s);

    for (const segment of doc.segments) {
      const lang = isMono(segment) ? MONO_LANG : layout.lang;
      const v = segment.variants[lang];
      if (v?.omitted) continue;
      const anchor = anchorName(doc, stampRows.length, lang);
      if (segment.kind !== "list_item") lists.end();
      const numId = segment.kind === "list_item" ? lists.numId("flow", segment, lang) : undefined;
      body += writer.variant(segment.id, segment.kind, kindPPr(segment, numId), v?.body ?? "", lang, anchor);
      stampRows.push({ id: segment.id, kind: segment.kind, attrs: segment.attrs, variants: { [lang]: stampVariant(v, anchor) } });
    }
  } else {
    body += writer.paragraph(`<w:pStyle w:val="Title"/>`, writer.inlines([{ text: doc.name }], writer.style(MONO_LANG), false), null);
    const col = Math.floor(textWidth / langs.length);
    const width = col * langs.length;
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D0D0D0"/>`;
    let table =
      `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/>` +
      `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>` +
      `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>` +
      `<w:tblLook w:val="0020" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
      `<w:tblGrid>${langs.map(() => `<w:gridCol w:w="${col}"/>`).join("")}</w:tblGrid>`;

    const cell = (content: string, span = 1, fill?: string) =>
      `<w:tc><w:tcPr><w:tcW w:w="${col * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}</w:tcPr>${content || "<w:p/>"}</w:tc>`;

    table +=
      `<w:tr><w:trPr><w:tblHeader/></w:trPr>` +
      langs
        .map((lang) => {
          const s = writer.style(lang);
          return cell(writer.paragraph(`<w:pStyle w:val="LanguageHeader"/>`, writer.inlines([{ text: languageLabel(lang) }], s, false), s), 1, "F2F2F2");
        })
        .join("") +
      `</w:tr>`;

    for (const segment of doc.segments) {
      const rowIndex = stampRows.length;
      if (isMono(segment)) {
        lists.end();
        const v = segment.variants[MONO_LANG];
        const anchor = anchorName(doc, rowIndex, MONO_LANG);
        table += `<w:tr>${cell(writer.variant(segment.id, segment.kind, kindPPr(segment), v.body, MONO_LANG, anchor, true), langs.length)}</w:tr>`;
        stampRows.push({ id: segment.id, kind: segment.kind, attrs: segment.attrs, variants: { [MONO_LANG]: stampVariant(v, anchor) } });
        continue;
      }
      const variants: Record<LangCode, StampVariant> = {};
      let cells = "";
      for (const lang of langs) {
        const v = segment.variants[lang];
        if (segment.kind !== "list_item") lists.end(lang);
        if (v?.omitted) {
          cells += cell("");
          variants[lang] = stampVariant(v, null);
          continue;
        }
        const anchor = anchorName(doc, rowIndex, lang);
        const numId = segment.kind === "list_item" ? lists.numId(lang, segment, lang) : undefined;
        cells += cell(writer.variant(segment.id, segment.kind, kindPPr(segment, numId), v?.body ?? "", lang, anchor, true));
        variants[lang] = stampVariant(v, anchor);
      }
      table += `<w:tr>${cells}</w:tr>`;
      stampRows.push({ id: segment.id, kind: segment.kind, attrs: segment.attrs, variants });
    }
    body += table + `</w:tbl><w:p/>`;
  }

  const stamp: ReviewStamp = {
    format: "tritext-docx",
    version: 1,
    exportId: input.exportId,
    exportedAt: exportedAt.toISOString(),
    exportedBy: input.exportedBy,
    document: { id: doc.id, projectId: doc.projectId, name: doc.name, title: doc.title, langs: doc.langs, sourceLang: doc.sourceLang },
    layout: layout.kind === "flow" ? layout : { kind: "table", langs },
    rows: stampRows,
    comments: numbered.list.map((c) => ({
      id: c.comment.id,
      parentId: c.comment.parentId,
      segmentId: c.comment.segmentId,
      lang: c.comment.lang,
      author: c.author,
      text: c.text,
      wordId: c.wordId,
    })),
  };
  const hasComments = numbered.list.length > 0;

  // Relationships of the main part, in a fixed order (hyperlinks were added while writing the body).
  const fixedRels: Relationship[] = [
    { id: "rIdStyles", type: REL.styles, target: "styles.xml" },
    { id: "rIdNumbering", type: REL.numbering, target: "numbering.xml" },
    { id: "rIdSettings", type: REL.settings, target: "settings.xml" },
    { id: "rIdFooter", type: REL.footer, target: "footer1.xml" },
    { id: "rIdStamp", type: REL.customXml, target: "../customXml/item1.xml" },
    ...(hasComments
      ? [
          { id: "rIdComments", type: REL.comments, target: "comments.xml" },
          { id: "rIdCommentsEx", type: REL.commentsExtended, target: "commentsExtended.xml" },
        ]
      : []),
  ];

  const pgSz = landscape ? `<w:pgSz w:w="${PAGE.long}" w:h="${PAGE.short}" w:orient="landscape"/>` : `<w:pgSz w:w="${PAGE.short}" w:h="${PAGE.long}"/>`;
  const sectPr =
    `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/>${pgSz}` +
    `<w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` + `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body}${sectPr}</w:body></w:document>`;

  const footer = `Flocks Writer review copy of “${doc.name}” · ${formatDate(exportedAt)} · ${input.exportedBy.name} · ${input.exportId} · upload it back to the document to apply your changes`;

  const files = [
    { name: "[Content_Types].xml", data: contentTypes(hasComments) },
    {
      name: "_rels/.rels",
      data: relationshipsXml([
        { id: "rId1", type: REL.officeDocument, target: "word/document.xml" },
        { id: "rId2", type: REL.core, target: "docProps/core.xml" },
        { id: "rId3", type: REL.app, target: "docProps/app.xml" },
        { id: "rId4", type: REL.custom, target: "docProps/custom.xml" },
      ]),
    },
    { name: "word/document.xml", data: documentXml },
    { name: "word/_rels/document.xml.rels", data: relationshipsXml([...fixedRels, ...writer.relationships()]) },
    { name: "word/styles.xml", data: STYLES },
    { name: "word/numbering.xml", data: writer.numbering() },
    { name: "word/settings.xml", data: SETTINGS },
    { name: "word/footer1.xml", data: footerXml(footer) },
    ...(hasComments
      ? [
          { name: "word/comments.xml", data: commentsXml(numbered.list) },
          { name: "word/commentsExtended.xml", data: commentsExtendedXml(numbered.list) },
        ]
      : []),
    { name: "customXml/item1.xml", data: stampToXml(stamp) },
    { name: "customXml/itemProps1.xml", data: customXmlItemProps(globalThis.crypto.randomUUID()) },
    { name: "customXml/_rels/item1.xml.rels", data: relationshipsXml([{ id: "rId1", type: REL.customXmlProps, target: "itemProps1.xml" }]) },
    { name: "docProps/core.xml", data: coreProps({ title: doc.name, creator: input.exportedBy.name, created: exportedAt.toISOString().replace(/\.\d+Z$/, "Z"), language: langs[0] }) },
    { name: "docProps/app.xml", data: APP_PROPS },
    {
      name: "docProps/custom.xml",
      data: customProps({ TritextExportId: input.exportId, TritextDocumentId: doc.id, TritextFormat: "tritext-docx/1" }),
    },
  ];

  const bytes = await zip(files, { compress: input.compress ?? true, date: exportedAt });
  return { bytes, stamp, fileName: reviewFileName(doc.name, layout, exportedAt) };
}
