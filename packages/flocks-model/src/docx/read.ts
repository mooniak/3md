/**
 * Read a DOCX review copy back (docs/redesign/DOCX_ROUNDTRIP.md, milestone 2).
 *
 * Two steps, because the stamp may have to come from the server:
 * 1. `openReviewDocx(bytes)`: unpack, find the stamp (custom XML part) and the export id (stamp,
 *    document property, or the footer text).
 * 2. `readReviewRows(file, stamp)`: the file's text as rows. Bookmarks (`_T…`) say which stored row
 *    and language each piece of text is; text without one is new.
 *
 * The result is what the file says now, in the document's terms (kinds, CommonMark bodies). Working
 * out what changed is the diff's job. Text that reads exactly as it was exported keeps its stored
 * body, so markup a word processor can't show (`term:` links) survives an untouched row.
 */

import type { LangCode } from "../languages";
import { MONO_LANG } from "../languages";
import { formatOf } from "../lists";
import type { ListFormat, SegmentAttrs, SegmentKind } from "../types";
import { bodyParagraphs, isBreak, type Inline, type TextRun } from "./inline";
import { languageLabel } from "./labels";
import { paragraphsToBody } from "./markdown";
import { readFileComments, type FileComment } from "./comments";
import { stampFromXml, type ReviewStamp } from "./stamp";
import { child, childrenNamed, isElement, parseXml, textOf, type XmlElement } from "./xml";
import { NotAZipError, unzip, ZipLimitError } from "./zip";

// -- Results -----------------------------------------------------------------------------------

export interface ReadRow {
  /**
   * The stored rows this text is anchored to, in order. Empty: new text. Several: rows that were
   * joined in the file.
   */
  segmentIds: string[];
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /**
   * Text per language as CommonMark. Only languages present in the file: in a flowing copy, the
   * copy's language (or `zxx` for a language-neutral row).
   */
  variants: Record<LangCode, string>;
}

export type ReadWarningCode = "tracked-changes" | "images" | "notes" | "formatting" | "outside-table" | "mixed-kinds";

export interface ReadWarning {
  code: ReadWarningCode;
  message: string;
  count: number;
}

/** A comment in the copy, with the row of the result (`rows[row]`) and the language it is on. */
export interface ReadComment extends FileComment {
  /** Index into `ReadResult.rows`; null when it isn't on a row (the title, text outside the table) */
  row: number | null;
  lang: LangCode | null;
}

export interface ReadResult {
  rows: ReadRow[];
  /** The document title paragraph, if the file still has one */
  title: string | null;
  warnings: ReadWarning[];
  comments: ReadComment[];
}

export class ReviewFileError extends Error {}

export interface ReviewFile {
  /** The stamp inside the file, if a word processor kept it */
  stamp: ReviewStamp | null;
  /** From the stamp, the document properties or the footer */
  exportId: string | null;
  documentId: string | null;
  /** @internal parsed parts */
  parts: Parts;
}

interface Parts {
  document: XmlElement;
  styles: XmlElement | null;
  numbering: XmlElement | null;
  comments: Map<string, FileComment>;
  /** Relationship id → target, for the main document part */
  rels: Map<string, string>;
}

// -- Opening -----------------------------------------------------------------------------------

let utf8: TextDecoder | undefined;
const decode = (data: Uint8Array) => (utf8 ??= new TextDecoder()).decode(data);
const EXPORT_ID = /\bex-[a-z2-9]{10}\b/;

function readXml(files: Map<string, Uint8Array>, name: string): XmlElement | null {
  const data = files.get(name);
  return data ? parseXml(decode(data)) : null;
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

function relationships(files: Map<string, Uint8Array>, part: string): Array<{ id: string; type: string; target: string }> {
  const slash = part.lastIndexOf("/");
  const relsName = `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
  let rels: XmlElement | null;
  try {
    rels = readXml(files, relsName);
  } catch {
    return []; // damaged: the default part names are tried instead
  }
  if (!rels) return [];
  return rels.children.filter(isElement).map((r) => ({ id: r.attrs.Id ?? "", type: r.attrs.Type ?? "", target: r.attrs.Target ?? "" }));
}

/** The largest review copy read (the file as uploaded). Review copies are text; this leaves room for pictures. */
export const MAX_REVIEW_FILE_BYTES = 25 * 1024 * 1024;

export const REVIEW_FILE_TOO_LARGE = `This file is larger than ${MAX_REVIEW_FILE_BYTES / 1024 / 1024} MB, too large to read as a review copy. Remove pictures or other large items in Word and try again.`;

/** The parts the reader uses: the package's XML and relationships, never media, fonts or embedded files. */
const isReadPart = (name: string) => /\.(xml|rels)$/i.test(name);

export async function openReviewDocx(bytes: Uint8Array): Promise<ReviewFile> {
  if (bytes.length > MAX_REVIEW_FILE_BYTES) throw new ReviewFileError(REVIEW_FILE_TOO_LARGE);
  let files: Map<string, Uint8Array>;
  try {
    files = await unzip(bytes, { include: isReadPart });
  } catch (e) {
    if (e instanceof NotAZipError) throw new ReviewFileError("This isn't a Word (.docx) file, or it is damaged.");
    if (e instanceof ZipLimitError) throw new ReviewFileError("This file can't be read: its contents are too large once unpacked (or it isn't a real Word file).");
    throw e;
  }

  const main = relationships(files, "").find((r) => r.type.endsWith("/officeDocument"));
  const documentPath = main ? resolvePath("", main.target) : "word/document.xml";
  let document: XmlElement | null;
  try {
    document = readXml(files, documentPath);
  } catch {
    throw new ReviewFileError("The file's text can't be read (damaged document.xml).");
  }
  if (!document) throw new ReviewFileError("This isn't a Word document (no document part).");

  const docRels = relationships(files, documentPath);
  const relPath = (suffix: string) => {
    const rel = docRels.find((r) => r.type.endsWith(suffix));
    return rel ? resolvePath(documentPath, rel.target) : null;
  };
  const safeXml = (path: string | null) => {
    try {
      return path ? readXml(files, path) : null;
    } catch {
      return null;
    }
  };

  let stamp: ReviewStamp | null = null;
  for (const [name, data] of files) {
    if (!/^customXml\/item\d+\.xml$/i.test(name)) continue;
    stamp = stampFromXml(decode(data));
    if (stamp) break;
  }

  const props = new Map<string, string>();
  const custom = safeXml("docProps/custom.xml");
  for (const p of custom?.children.filter(isElement) ?? []) if (p.attrs.name) props.set(p.attrs.name, textOf(p).trim());

  let footerId: string | null = null;
  for (const [name, data] of files) {
    if (!/^word\/(footer|header)\d*\.xml$/.test(name)) continue;
    const m = EXPORT_ID.exec(decode(data).replace(/<[^>]+>/g, ""));
    if (m) {
      footerId = m[0];
      break;
    }
  }

  return {
    stamp,
    exportId: stamp?.exportId ?? props.get("TritextExportId") ?? footerId,
    documentId: stamp?.document.id ?? props.get("TritextDocumentId") ?? null,
    parts: {
      document,
      styles: safeXml(relPath("/styles") ?? "word/styles.xml"),
      numbering: safeXml(relPath("/numbering") ?? "word/numbering.xml"),
      comments: readFileComments(safeXml(relPath("/comments")), safeXml(relPath("/commentsExtended"))),
      rels: new Map(docRels.map((r) => [r.id, r.target])),
    },
  };
}

// -- Styles and numbering ----------------------------------------------------------------------

const MONO_FONTS = /^(courier( new)?|consolas|menlo|monaco|liberation mono|dejavu sans mono|source code pro|cascadia (code|mono)|sf mono|lucida console|noto sans mono|roboto mono|jetbrains mono|fira (code|mono))$/i;

interface StyleInfo {
  type: string;
  name: string;
  basedOn: string | null;
  pPr: XmlElement | undefined;
  rPr: XmlElement | undefined;
}

const on = (el: XmlElement | undefined): boolean | undefined => {
  if (!el) return undefined;
  const v = el.attrs["w:val"];
  return v === undefined || !/^(0|false|off|none)$/i.test(v);
};

interface WordLevelInfo {
  format: string;
  text: string;
}

/** Word's number formats, as the app's (others are read as plain numbers). */
const APP_FORMATS: Record<string, ListFormat> = {
  decimal: "decimal",
  decimalZero: "decimal",
  lowerLetter: "lower-alpha",
  upperLetter: "upper-alpha",
  lowerRoman: "lower-roman",
  upperRoman: "upper-roman",
};

class Styles {
  private byId = new Map<string, StyleInfo>();
  private abstractFormats = new Map<string, Map<number, WordLevelInfo>>();
  private nums = new Map<string, { abstractId: string; overrides: Map<number, WordLevelInfo> }>();

  constructor(styles: XmlElement | null, numbering: XmlElement | null) {
    for (const s of childrenNamed(styles ?? undefined, "w:style")) {
      const id = s.attrs["w:styleId"];
      if (!id) continue;
      this.byId.set(id, {
        type: s.attrs["w:type"] ?? "paragraph",
        name: (child(s, "w:name")?.attrs["w:val"] ?? id).toLowerCase(),
        basedOn: child(s, "w:basedOn")?.attrs["w:val"] ?? null,
        pPr: child(s, "w:pPr"),
        rPr: child(s, "w:rPr"),
      });
    }
    const levelInfo = (lvl: XmlElement): WordLevelInfo => ({ format: child(lvl, "w:numFmt")?.attrs["w:val"] ?? "decimal", text: child(lvl, "w:lvlText")?.attrs["w:val"] ?? "" });
    const levelFormats = (parent: XmlElement) => {
      const formats = new Map<number, WordLevelInfo>();
      for (const lvl of childrenNamed(parent, "w:lvl")) formats.set(Number(lvl.attrs["w:ilvl"] ?? 0), levelInfo(lvl));
      return formats;
    };
    for (const a of childrenNamed(numbering ?? undefined, "w:abstractNum")) this.abstractFormats.set(a.attrs["w:abstractNumId"] ?? "", levelFormats(a));
    for (const n of childrenNamed(numbering ?? undefined, "w:num")) {
      const overrides = new Map<number, WordLevelInfo>();
      for (const o of childrenNamed(n, "w:lvlOverride")) {
        const lvl = child(o, "w:lvl");
        if (lvl && child(lvl, "w:numFmt")) overrides.set(Number(o.attrs["w:ilvl"] ?? 0), levelInfo(lvl));
      }
      this.nums.set(n.attrs["w:numId"] ?? "", { abstractId: child(n, "w:abstractNumId")?.attrs["w:val"] ?? "", overrides });
    }
  }

  /** A style and the styles it is based on, nearest first. */
  private chain(id: string | undefined): StyleInfo[] {
    const out: StyleInfo[] = [];
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const s = this.byId.get(id);
      if (!s) break;
      out.push(s);
      id = s.basedOn ?? undefined;
    }
    return out;
  }

  paragraphNames(id: string | undefined): string[] {
    return this.chain(id).map((s) => s.name);
  }

  /** A paragraph property from the paragraph, else its style chain. */
  paragraphProp(pPr: XmlElement | undefined, styleId: string | undefined, name: string): XmlElement | undefined {
    return child(pPr, name) ?? this.chain(styleId).map((s) => child(s.pPr, name)).find(Boolean);
  }

  /** Bold/italic/code/sub/sup that a character style gives. */
  characterFormat(id: string | undefined): Partial<TextRun> {
    const out: Partial<TextRun> = {};
    for (const s of this.chain(id).reverse()) {
      if (/inline code|source text|html code|verbatim/.test(s.name)) out.code = true;
      Object.assign(out, runFormat(s.rPr));
    }
    return out;
  }

  /**
   * A list paragraph's shape: bulleted or numbered, and how numbers are written (only what differs
   * from the defaults for its depth). Sinhala and Tamil letters come as fixed text (see write.ts);
   * the delimiter is read from the text around the number either way.
   */
  listAttrs(numId: string, depth: number): SegmentAttrs {
    const num = this.nums.get(numId);
    const level = num?.overrides.get(depth) ?? this.abstractFormats.get(num?.abstractId ?? "")?.get(depth) ?? { format: "decimal", text: `%${depth + 1}.` };
    if (level.format === "bullet" || level.format === "none") return { ordered: false, depth };
    const attrs: SegmentAttrs = { ordered: true, depth };
    const format = APP_FORMATS[level.format] ?? "decimal";
    if (format !== formatOf({ depth })) attrs.format = format;
    const text = level.text.trim();
    if (/^\(.*\)$/.test(text)) attrs.delim = "parens";
    else if (/\)$/.test(text)) attrs.delim = "paren";
    return attrs;
  }
}

function runFormat(rPr: XmlElement | undefined): Partial<TextRun> {
  const out: Partial<TextRun> = {};
  if (!rPr) return out;
  const b = on(child(rPr, "w:b"));
  const bCs = on(child(rPr, "w:bCs"));
  if (b !== undefined || bCs !== undefined) out.bold = !!(b || bCs);
  const i = on(child(rPr, "w:i"));
  const iCs = on(child(rPr, "w:iCs"));
  if (i !== undefined || iCs !== undefined) out.italic = !!(i || iCs);
  const va = child(rPr, "w:vertAlign")?.attrs["w:val"];
  if (va === "subscript") out.sub = true;
  if (va === "superscript") out.sup = true;
  const fonts = child(rPr, "w:rFonts");
  const font = fonts?.attrs["w:ascii"] ?? fonts?.attrs["w:hAnsi"];
  if (font && MONO_FONTS.test(font.trim())) out.code = true;
  return out;
}

// -- Walking the document ----------------------------------------------------------------------

interface Para {
  inlines: Inline[];
  text: string;
  anchors: string[];
  /** Word comments whose range starts here */
  comments: string[];
  styleId: string | undefined;
  pPr: XmlElement | undefined;
}

interface Cell {
  col: number;
  span: number;
  paras: Para[];
}

interface TableRow {
  header: boolean;
  cells: Cell[];
}

type Block = { type: "p"; para: Para } | { type: "table"; rows: TableRow[] };

interface Field {
  phase: "instr" | "result";
  instr: string;
  href?: string;
}

class Walker {
  private open = new Map<string, string>();
  /** Comment ranges that start between paragraphs: they belong to the next one */
  private pendingComments: string[] = [];
  private seenComments = new Set<string>();
  private fields: Field[] = [];
  readonly counts = new Map<ReadWarningCode, number>();

  constructor(
    private styles: Styles,
    private rels: Map<string, string>
  ) {}

  warn(code: ReadWarningCode) {
    this.counts.set(code, (this.counts.get(code) ?? 0) + 1);
  }

  blocks(container: XmlElement, out: Block[] = []): Block[] {
    for (const el of container.children) {
      if (!isElement(el)) continue;
      switch (el.name) {
        case "w:p":
          out.push({ type: "p", para: this.paragraph(el) });
          break;
        case "w:tbl":
          out.push({ type: "table", rows: this.table(el) });
          break;
        case "w:sdt":
          this.blocks(child(el, "w:sdtContent") ?? el, out);
          break;
        case "w:customXml":
        case "w:ins":
        case "w:moveTo":
          if (el.name !== "w:customXml") this.warn("tracked-changes");
          this.blocks(el, out);
          break;
        case "w:del":
        case "w:moveFrom":
          this.warn("tracked-changes");
          break;
        case "w:bookmarkStart":
          this.bookmarkStart(el);
          break;
        case "w:bookmarkEnd":
          this.open.delete(el.attrs["w:id"] ?? "");
          break;
        case "w:commentRangeStart":
          if (el.attrs["w:id"] !== undefined) this.pendingComments.push(el.attrs["w:id"]);
          break;
      }
    }
    return out;
  }

  private bookmarkStart(el: XmlElement): string | null {
    const name = el.attrs["w:name"];
    if (!name || !name.startsWith("_T")) return null;
    this.open.set(el.attrs["w:id"] ?? name, name);
    return name;
  }

  private table(tbl: XmlElement): TableRow[] {
    const rows: TableRow[] = [];
    const rowEls: XmlElement[] = [];
    const collectRows = (el: XmlElement) => {
      for (const c of el.children) {
        if (!isElement(c)) continue;
        if (c.name === "w:tr") rowEls.push(c);
        else if (c.name === "w:sdt") collectRows(child(c, "w:sdtContent") ?? c);
        else if (c.name === "w:customXml") collectRows(c);
        else if (c.name === "w:bookmarkStart") this.bookmarkStart(c);
        else if (c.name === "w:bookmarkEnd") this.open.delete(c.attrs["w:id"] ?? "");
      }
    };
    collectRows(tbl);
    for (const tr of rowEls) {
      const header = !!child(child(tr, "w:trPr"), "w:tblHeader");
      const cells: Cell[] = [];
      let col = Number(child(child(tr, "w:trPr"), "w:gridBefore")?.attrs["w:val"] ?? 0);
      const cellEls: XmlElement[] = [];
      const collectCells = (el: XmlElement) => {
        for (const c of el.children) {
          if (!isElement(c)) continue;
          if (c.name === "w:tc") cellEls.push(c);
          else if (c.name === "w:sdt") collectCells(child(c, "w:sdtContent") ?? c);
          else if (c.name === "w:customXml") collectCells(c);
        }
      };
      collectCells(tr);
      for (const tc of cellEls) {
        const span = Number(child(child(tc, "w:tcPr"), "w:gridSpan")?.attrs["w:val"] ?? 1) || 1;
        // Nested tables are read as the cell's paragraphs.
        const paras: Para[] = [];
        const flatten = (blocks: Block[]) => {
          for (const b of blocks) {
            if (b.type === "p") paras.push(b.para);
            else for (const r of b.rows) for (const c of r.cells) paras.push(...c.paras);
          }
        };
        flatten(this.blocks(tc));
        cells.push({ col, span, paras });
        col += span;
      }
      rows.push({ header, cells });
    }
    return rows;
  }

  private paragraph(p: XmlElement): Para {
    const pPr = child(p, "w:pPr");
    const styleId = child(pPr, "w:pStyle")?.attrs["w:val"];
    const openAtStart = new Map(this.open);
    const started: Array<{ name: string; at: number }> = [];
    const ended: Array<{ name: string; at: number }> = [];
    const inlines: Inline[] = [];
    let textLength = 0;
    const comments: string[] = this.pendingComments;
    this.pendingComments = [];
    const commentHere = (id: string | undefined) => {
      if (id === undefined || this.seenComments.has(id)) return;
      this.seenComments.add(id);
      comments.push(id);
    };
    for (const id of comments) this.seenComments.add(id);

    const push = (run: TextRun) => {
      if (!run.text) return;
      textLength += run.text.length;
      const last = inlines[inlines.length - 1];
      if (last && !isBreak(last) && sameFormat(last, run)) last.text += run.text;
      else inlines.push(run);
    };

    const visit = (el: XmlElement, href: string | undefined) => {
      for (const c of el.children) {
        if (!isElement(c)) continue;
        switch (c.name) {
          case "w:r":
            this.run(c, href, push, () => inlines.push({ break: true }));
            // A comment marked only by its reference (no range) sits where the reference is.
            for (const ref of childrenNamed(c, "w:commentReference")) commentHere(ref.attrs["w:id"]);
            break;
          case "w:hyperlink": {
            const id = c.attrs["r:id"];
            visit(c, (id && this.rels.get(id)) || href);
            break;
          }
          case "w:fldSimple": {
            const m = /HYPERLINK\s+"([^"]+)"/i.exec(c.attrs["w:instr"] ?? "");
            visit(c, m ? m[1] : href);
            break;
          }
          case "w:ins":
          case "w:moveTo":
            this.warn("tracked-changes");
            visit(c, href);
            break;
          case "w:del":
          case "w:moveFrom":
            this.warn("tracked-changes");
            break;
          case "w:smartTag":
          case "w:customXml":
          case "w:dir":
          case "w:bdo":
            visit(c, href);
            break;
          case "w:sdt":
            visit(child(c, "w:sdtContent") ?? c, href);
            break;
          case "w:commentRangeStart":
            commentHere(c.attrs["w:id"]);
            break;
          case "w:bookmarkStart": {
            const name = this.bookmarkStart(c);
            if (name) started.push({ name, at: textLength });
            break;
          }
          case "w:bookmarkEnd": {
            const id = c.attrs["w:id"] ?? "";
            const name = this.open.get(id);
            if (name) ended.push({ name, at: textLength });
            this.open.delete(id);
            break;
          }
          case "m:oMath":
          case "m:oMathPara":
            push({ text: textOf(c) });
            break;
        }
      }
    };
    visit(p, undefined);

    // Which anchors this paragraph belongs to. Word sometimes puts a bookmark's end at the start of
    // the next paragraph, or a start at the end of the previous one: those don't count.
    const anchors: string[] = [];
    const add = (name: string) => {
      if (!anchors.includes(name)) anchors.push(name);
    };
    if (textLength > 0) {
      for (const name of openAtStart.values()) if (!ended.some((e) => e.name === name && e.at === 0)) add(name);
      for (const s of started) if (s.at < textLength) add(s.name);
    } else if (started.length) {
      for (const s of started) add(s.name);
    } else {
      for (const name of openAtStart.values()) add(name);
    }

    // Trailing breaks carry nothing.
    while (inlines.length && isBreak(inlines[inlines.length - 1])) inlines.pop();
    const text = inlines.map((i) => (isBreak(i) ? "\n" : i.text)).join("");
    return { inlines, text, anchors, comments, styleId, pPr };
  }

  private run(r: XmlElement, href: string | undefined, push: (run: TextRun) => void, lineBreak: () => void) {
    const rPr = child(r, "w:rPr");
    const format: Partial<TextRun> = { ...this.styles.characterFormat(child(rPr, "w:rStyle")?.attrs["w:val"]), ...runFormat(rPr) };
    if (rPr && (child(rPr, "w:u") || child(rPr, "w:strike") || child(rPr, "w:highlight") || child(rPr, "w:color")) && !href) this.warn("formatting");
    const field = this.fields[this.fields.length - 1];
    const fieldHref = [...this.fields].reverse().find((f) => f.phase === "result" && f.href)?.href;
    const hidden = this.fields.some((f) => f.phase === "instr");

    const emit = (text: string) => {
      if (hidden) return;
      const run: TextRun = { text };
      const link = href ?? fieldHref;
      if (format.bold) run.bold = true;
      if (format.italic) run.italic = true;
      if (format.code) run.code = true;
      if (format.sub) run.sub = true;
      else if (format.sup) run.sup = true;
      if (link && /^(https?:|mailto:)/i.test(link)) run.href = link;
      push(run);
    };

    for (const c of r.children) {
      if (!isElement(c)) continue;
      switch (c.name) {
        case "w:t":
          emit(textOf(c));
          break;
        case "w:tab":
        case "w:ptab":
          emit("\t");
          break;
        case "w:br": {
          const type = c.attrs["w:type"];
          if (!type || type === "textWrapping") {
            if (!hidden) lineBreak();
          }
          break;
        }
        case "w:cr":
          if (!hidden) lineBreak();
          break;
        case "w:noBreakHyphen":
          emit("‑");
          break;
        case "w:sym": {
          const code = parseInt(c.attrs["w:char"] ?? "", 16);
          if (Number.isFinite(code)) emit(String.fromCodePoint(code >= 0xf000 ? code - 0xf000 : code));
          break;
        }
        case "w:fldChar": {
          const type = c.attrs["w:fldCharType"];
          if (type === "begin") this.fields.push({ phase: "instr", instr: "" });
          else if (type === "separate" && field) {
            field.phase = "result";
            const m = /HYPERLINK\s+"([^"]+)"/i.exec(field.instr);
            if (m) field.href = m[1];
          } else if (type === "end") this.fields.pop();
          break;
        }
        case "w:instrText":
          if (field && field.phase === "instr") field.instr += textOf(c);
          break;
        case "w:drawing":
        case "w:pict":
        case "w:object":
          this.warn("images");
          break;
        case "w:footnoteReference":
        case "w:endnoteReference":
          this.warn("notes");
          break;
      }
    }
  }
}

function sameFormat(a: TextRun, b: TextRun): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.code === !!b.code && !!a.sub === !!b.sub && !!a.sup === !!b.sup && a.href === b.href;
}

// -- Paragraph kinds ---------------------------------------------------------------------------

type KindInfo = { kind: SegmentKind; attrs: SegmentAttrs } | { kind: "title" };

function classify(para: Para, styles: Styles): KindInfo {
  const names = styles.paragraphNames(para.styleId);
  const name = names[0] ?? "";
  if (name === "title") return { kind: "title" };
  for (const n of names) {
    const heading = /^heading ([1-6])$/.exec(n);
    if (heading) return { kind: "heading", attrs: { level: Number(heading[1]) } };
  }
  const outline = styles.paragraphProp(para.pPr, para.styleId, "w:outlineLvl")?.attrs["w:val"];
  if (outline !== undefined && Number(outline) <= 5) return { kind: "heading", attrs: { level: Number(outline) + 1 } };

  const numPr = styles.paragraphProp(para.pPr, para.styleId, "w:numPr");
  const numId = child(numPr, "w:numId")?.attrs["w:val"];
  if (numId && numId !== "0") {
    const depth = Math.min(8, Number(child(numPr, "w:ilvl")?.attrs["w:val"] ?? 0) || 0);
    return { kind: "list_item", attrs: styles.listAttrs(numId, depth) };
  }
  if (names.some((n) => n === "raw markdown")) return { kind: "raw", attrs: {} };
  if (names.some((n) => /^(code|html preformatted|preformatted text|source code|code block)$/.test(n))) return { kind: "code", attrs: {} };
  if (names.some((n) => /^(quote|intense quote|quotations|block text)$/.test(n))) return { kind: "quote", attrs: {} };
  return { kind: "paragraph", attrs: {} };
}

const MERGEABLE = new Set<SegmentKind>(["paragraph", "code", "raw"]);

// -- Rows --------------------------------------------------------------------------------------

interface AnchorRef {
  segmentId: string;
  lang: LangCode;
}

export function readReviewRows(file: ReviewFile, stamp: ReviewStamp): ReadResult {
  const styles = new Styles(file.parts.styles, file.parts.numbering);
  const walker = new Walker(styles, file.parts.rels);
  const body = child(file.parts.document, "w:body");
  const blocks = body ? walker.blocks(body) : [];

  const anchorMap = new Map<string, AnchorRef>();
  const stampRows = new Map(stamp.rows.map((r) => [r.id, r]));
  for (const row of stamp.rows) for (const [lang, v] of Object.entries(row.variants)) if (v.anchor) anchorMap.set(v.anchor, { segmentId: row.id, lang });

  const consumed = new Set<string>();
  const refKey = (r: AnchorRef) => `${r.segmentId}\u0000${r.lang}`;
  const refsOf = (para: Para): AnchorRef[] => {
    const out: AnchorRef[] = [];
    for (const name of para.anchors) {
      const ref = anchorMap.get(name);
      if (ref && !consumed.has(refKey(ref)) && !out.some((r) => refKey(r) === refKey(ref))) out.push(ref);
    }
    return out;
  };

  /** A body, or the stored body when the text reads exactly as exported. */
  const bodyFor = (paras: Inline[][], kind: SegmentKind, ref: AnchorRef | undefined): string => {
    const body = paragraphsToBody(paras, kind);
    const stored = ref ? stampRows.get(ref.segmentId) : undefined;
    const v = stored?.variants[ref!.lang];
    if (stored && v && stored.kind === kind && paragraphsToBody(bodyParagraphs(v.body, kind), kind) === body) return v.body;
    return body;
  };

  /** Stored attributes (limits, code info) kept, with what the file says about structure on top. */
  const attrsFor = (kind: SegmentKind, attrs: SegmentAttrs, segmentId: string | undefined): SegmentAttrs => {
    const stored = segmentId ? stampRows.get(segmentId) : undefined;
    if (!stored) return attrs;
    const base: SegmentAttrs = { ...stored.attrs };
    delete base.level;
    delete base.ordered;
    delete base.depth;
    // The file says how numbers are written; whether letters are Latin everywhere and where numbering
    // restarts are the app's (Word shows them as it numbers), kept while the row stays a numbered item.
    delete base.format;
    delete base.delim;
    if (kind !== "list_item" || !attrs.ordered) {
      delete base.latin;
      delete base.start;
    }
    if (kind !== "code") delete base.info;
    return { ...base, ...attrs };
  };

  const rows: ReadRow[] = [];
  let title: string | null = null;
  const placed = new Map<string, { row: number; lang: LangCode }>();
  const place = (ids: string[], row: number, lang: LangCode) => {
    for (const id of ids) if (!placed.has(id)) placed.set(id, { row, lang });
  };

  if (stamp.layout.kind === "flow") {
    const lang = stamp.layout.lang;
    interface Group {
      refs: AnchorRef[];
      kind: SegmentKind;
      attrs: SegmentAttrs;
      paras: Inline[][];
      comments: string[];
    }
    let current: Group | null = null;
    const close = () => {
      if (!current) return;
      const g = current;
      current = null;
      for (const r of g.refs) consumed.add(refKey(r));
      if (!g.refs.length && g.paras.every((p) => p.length === 0)) return;
      const rowLang = g.refs[0]?.lang ?? lang;
      const segmentIds = [...new Set(g.refs.map((r) => r.segmentId))];
      place(g.comments, rows.length, rowLang);
      rows.push({
        segmentIds,
        kind: g.kind,
        attrs: attrsFor(g.kind, g.attrs, segmentIds[0]),
        variants: { [rowLang]: bodyFor(g.paras, g.kind, g.refs.length === 1 ? g.refs[0] : undefined) },
      });
    };

    const paras: Para[] = [];
    for (const b of blocks) {
      if (b.type === "p") paras.push(b.para);
      else for (const r of b.rows) for (const c of r.cells) paras.push(...c.paras);
    }
    for (const para of paras) {
      const info = classify(para, styles);
      const refs = refsOf(para);
      if (info.kind === "title") {
        if (!refs.length) {
          if (title === null && rows.length === 0 && !current) title = para.text.trim();
          continue;
        }
      }
      const kind: SegmentKind = info.kind === "title" ? "paragraph" : info.kind;
      const attrs = info.kind === "title" ? {} : info.attrs;
      const cur = current as Group | null;
      if (refs.length) {
        const sameRefs = cur !== null && cur.refs.length === refs.length && cur.refs.every((r, i) => refKey(r) === refKey(refs[i]));
        if (cur && sameRefs && cur.kind === kind && MERGEABLE.has(kind)) {
          cur.paras.push(para.inlines);
          cur.comments.push(...para.comments);
        } else {
          close();
          current = { refs, kind, attrs, paras: [para.inlines], comments: [...para.comments] };
        }
      } else if (cur && cur.kind === kind && MERGEABLE.has(kind)) {
        // Enter in a paragraph: a new paragraph in the same row, as in the editor.
        cur.paras.push(para.inlines);
        cur.comments.push(...para.comments);
      } else if (para.text.trim() === "") {
        // An empty line between rows.
      } else {
        close();
        current = { refs: [], kind, attrs, paras: [para.inlines], comments: [...para.comments] };
      }
    }
    close();
  } else {
    const langs = stamp.layout.langs;
    const labels = new Set(langs.map(languageLabel));
    for (const b of blocks) {
      if (b.type === "p") {
        const info = classify(b.para, styles);
        if (info.kind === "title" && title === null) title = b.para.text.trim();
        else if (b.para.text.trim()) walker.warn("outside-table");
        continue;
      }
      b.rows.forEach((tr) => {
        const allParas = tr.cells.flatMap((c) => c.paras);
        const refs: AnchorRef[] = [];
        for (const p of allParas) for (const r of refsOf(p)) if (!refs.some((x) => refKey(x) === refKey(r))) refs.push(r);
        if (tr.header) return;
        if (!refs.length && tr.cells.every((c) => labels.has(c.paras.map((p) => p.text).join(" ").trim()))) return;
        if (!refs.length && allParas.every((p) => p.text.trim() === "")) return;

        const segmentIds = [...new Set(refs.map((r) => r.segmentId))];
        for (const r of refs) consumed.add(refKey(r));
        const first = allParas.find((p) => p.text.trim() !== "") ?? allParas[0];
        const info = first ? classify(first, styles) : { kind: "paragraph" as const, attrs: {} };
        const kind: SegmentKind = info.kind === "title" ? "paragraph" : info.kind;
        const attrs = info.kind === "title" ? {} : info.attrs;
        const spansAll = tr.cells.length === 1 && tr.cells[0].span >= langs.length && langs.length > 1;

        const variants: Record<LangCode, string> = {};
        for (const cell of tr.cells) {
          const lang = spansAll && refs.some((r) => r.lang === MONO_LANG) ? MONO_LANG : langs[cell.col];
          if (lang === undefined) continue;
          const filled = cell.paras.filter((p) => p.text.trim() !== "");
          if (!MERGEABLE.has(kind) && filled.length > 1) walker.warn("mixed-kinds");
          const cellRef = refs.find((r) => r.lang === lang && cell.paras.some((p) => p.anchors.some((a) => anchorMap.get(a) && refKey(anchorMap.get(a)!) === refKey(r))));
          if (!cellRef && filled.length === 0) continue;
          const ref = cellRef ?? (segmentIds.length === 1 ? { segmentId: segmentIds[0], lang } : undefined);
          variants[lang] = bodyFor(cell.paras.map((p) => p.inlines), kind, ref);
          place(cell.paras.flatMap((p) => p.comments), rows.length, lang);
        }
        rows.push({ segmentIds, kind, attrs: attrsFor(kind, attrs, segmentIds[0]), variants });
      });
    }
  }

  const MESSAGES: Record<ReadWarningCode, string> = {
    "tracked-changes": "The file has tracked changes. They were read as if accepted.",
    images: "Images and drawings aren't kept.",
    notes: "Footnotes and endnotes aren't kept.",
    formatting: "Underline, strikethrough, colours and highlights aren't kept.",
    "outside-table": "Text outside the table isn't read.",
    "mixed-kinds": "Some cells have several paragraphs where the row holds one (a heading or list item); they were joined.",
  };
  const warnings = [...walker.counts].map(([code, count]) => ({ code, count, message: MESSAGES[code] }));
  const comments: ReadComment[] = [...file.parts.comments.values()].map((c) => {
    const at = placed.get(c.wordId);
    return { ...c, row: at?.row ?? null, lang: at?.lang ?? null };
  });
  return { rows, title, warnings, comments };
}
