/**
 * The state stamp of a DOCX review copy (docs/redesign/DOCX_ROUNDTRIP.md §4): what was exported,
 * from which document, at which revisions. On upload it is the base of the three-way diff.
 *
 * It travels as a custom XML part (`customXml/item1.xml`) holding the stamp as JSON, plus the
 * export id in a document property and in the footer.
 */

import { isValidLangCode, type LangCode } from "../languages";
import { isListDelim, isListFormat } from "../lists";
import { SEGMENT_KINDS, WORKFLOWS, type Origin, type SegmentAttrs, type SegmentKind, type Workflow } from "../types";

export const STAMP_FORMAT = "tritext-docx";
export const STAMP_VERSION = 1;
export const STAMP_NAMESPACE = "urn:mooniak:tritext:review:1";

/** How the copy is laid out: one flowing language, or languages side by side in a table. */
export type ReviewLayout = { kind: "flow"; lang: LangCode } | { kind: "table"; langs: LangCode[] };

export interface StampVariant {
  /** Bookmark name around this text in the file; null when it isn't in the file (omitted). */
  anchor: string | null;
  /** The body as exported (CommonMark) */
  body: string;
  omitted: boolean;
  /** null: the variant didn't exist yet (save it with `expectedRevision: null`) */
  revision: number | null;
  basis: number | null;
  workflow: Workflow;
  locked: boolean;
  origin: Origin;
}

export interface StampRow {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /** Only the languages in the file (and `zxx` for language-neutral rows) */
  variants: Record<LangCode, StampVariant>;
}

/** A comment of the app written into the copy as a Word comment. */
export interface StampComment {
  /** The app's comment id */
  id: string;
  /** Its thread's root (app id), for replies */
  parentId: string | null;
  segmentId: string;
  lang: LangCode | null;
  author: string;
  text: string;
  /** `w:id` in comments.xml when written (a word processor may renumber it) */
  wordId: string;
}

export interface ReviewStamp {
  format: typeof STAMP_FORMAT;
  version: typeof STAMP_VERSION;
  exportId: string;
  exportedAt: string;
  exportedBy: { id: string | null; name: string };
  document: {
    id: string;
    projectId: string;
    name: string;
    title: Record<LangCode, string>;
    langs: LangCode[];
    sourceLang: LangCode;
  };
  layout: ReviewLayout;
  /** The rows in the file, in order */
  rows: StampRow[];
  /** Open comment threads written into the copy (absent in copies made before comments were written) */
  comments?: StampComment[];
}

export function escapeXml(text: string): string {
  return stripInvalidXml(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Characters XML 1.0 can't hold (control characters other than tab, newline, return; lone surrogates). */
export function stripInvalidXml(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

export function stampToXml(stamp: ReviewStamp): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<stamp xmlns="${STAMP_NAMESPACE}" format="${STAMP_FORMAT}" version="${STAMP_VERSION}">${escapeXml(JSON.stringify(stamp))}</stamp>`
  );
}

/** Read a stamp part back. Null when it isn't a stamp this version understands (see `isReviewStamp`). */
export function stampFromXml(xml: string): ReviewStamp | null {
  const match = /<(?:\w+:)?stamp\b[^>]*>([\s\S]*)<\/(?:\w+:)?stamp>/.exec(xml);
  if (!match) return null;
  try {
    const stamp: unknown = JSON.parse(unescapeXml(match[1]));
    return isReviewStamp(stamp) ? stamp : null;
  } catch {
    return null;
  }
}

// -- Validation --------------------------------------------------------------------------------
// A stamp comes from a file anyone can edit, so every field is checked before it becomes the base
// of a comparison.

/** More rows than any document has; a guard against a hand-made stamp. */
export const MAX_STAMP_ROWS = 100_000;
export const EXPORT_ID_PATTERN = /^ex-[a-z2-9]{10}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isNat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isLang = (v: unknown): v is LangCode => isStr(v) && isValidLangCode(v);
const isLangs = (v: unknown): v is LangCode[] => Array.isArray(v) && v.every(isLang);
const isOpt = (v: unknown, test: (v: unknown) => boolean) => v === undefined || test(v);
const isNullable = (v: unknown, test: (v: unknown) => boolean) => v === null || test(v);
const isRecordOf = (v: unknown, test: (v: unknown) => boolean): boolean => isObj(v) && Object.entries(v).every(([k, x]) => isLang(k) && test(x));

const ATTR_CHECKS: Record<keyof SegmentAttrs, (v: unknown) => boolean> = {
  level: isNat,
  ordered: isBool,
  depth: isNat,
  format: isListFormat,
  delim: isListDelim,
  latin: isBool,
  start: (v) => v === "continue" || isNat(v),
  info: isStr,
  limits: (v) => isObj(v) && Object.entries(v).every(([k, n]) => (k === "chars" || k === "words") && isNat(n)),
};

const isAttrs = (v: unknown): v is SegmentAttrs =>
  isObj(v) && Object.entries(v).every(([k, x]) => Object.prototype.hasOwnProperty.call(ATTR_CHECKS, k) && ATTR_CHECKS[k as keyof SegmentAttrs](x));

const isVariant = (v: unknown): v is StampVariant =>
  isObj(v) &&
  isNullable(v.anchor, isStr) &&
  isStr(v.body) &&
  isBool(v.omitted) &&
  isNullable(v.revision, isNat) &&
  isNullable(v.basis, isNat) &&
  (WORKFLOWS as readonly unknown[]).includes(v.workflow) &&
  isBool(v.locked) &&
  (v.origin === "human" || v.origin === "machine");

const isRow = (v: unknown): v is StampRow =>
  isObj(v) && isStr(v.id) && (SEGMENT_KINDS as readonly unknown[]).includes(v.kind) && isAttrs(v.attrs) && isRecordOf(v.variants, isVariant);

const isComment = (v: unknown): v is StampComment =>
  isObj(v) && isStr(v.id) && isNullable(v.parentId, isStr) && isStr(v.segmentId) && isNullable(v.lang, isLang) && isStr(v.author) && isStr(v.text) && isStr(v.wordId);

const isLayout = (v: unknown): v is ReviewLayout => isObj(v) && ((v.kind === "flow" && isLang(v.lang)) || (v.kind === "table" && isLangs(v.langs)));

/** True when `value` is a stamp of this version, every field of the expected type. */
export function isReviewStamp(value: unknown): value is ReviewStamp {
  if (!isObj(value) || value.format !== STAMP_FORMAT || value.version !== STAMP_VERSION) return false;
  const { document: doc, exportedBy: by, rows, comments } = value;
  return (
    isStr(value.exportId) &&
    EXPORT_ID_PATTERN.test(value.exportId) &&
    isStr(value.exportedAt) &&
    isObj(by) &&
    isNullable(by.id, isStr) &&
    isStr(by.name) &&
    isObj(doc) &&
    isStr(doc.id) &&
    isStr(doc.projectId) &&
    isStr(doc.name) &&
    isRecordOf(doc.title, isStr) &&
    isLangs(doc.langs) &&
    isLang(doc.sourceLang) &&
    isLayout(value.layout) &&
    Array.isArray(rows) &&
    rows.length <= MAX_STAMP_ROWS &&
    rows.every(isRow) &&
    isOpt(comments, (c) => Array.isArray(c) && c.every(isComment))
  );
}

/**
 * The base of the comparison for an uploaded copy: the stamp the server recorded when the copy was
 * downloaded, whenever the copy's export id is known and the server has it (the file's own stamp
 * could have been edited); the file's stamp only when the server has none.
 *
 * `recorded` looks the export up on the server: null when it isn't there.
 */
export async function chooseStamp(
  fileStamp: ReviewStamp | null,
  exportId: string | null,
  recorded: (exportId: string) => Promise<unknown>
): Promise<{ stamp: ReviewStamp | null; source: "server" | "file" | null }> {
  if (exportId && EXPORT_ID_PATTERN.test(exportId)) {
    const server = await recorded(exportId);
    if (isReviewStamp(server) && server.exportId === exportId) return { stamp: server, source: "server" };
  }
  return fileStamp ? { stamp: fileStamp, source: "file" } : { stamp: null, source: null };
}

/** JSON with object keys sorted, so two values compare equal whatever order their keys came in. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Do two stamps say the same thing? The server keeps its record as JSONB, which doesn't keep key
 * order, so they are compared by content, not by their JSON text.
 */
export function sameStamp(a: ReviewStamp, b: ReviewStamp): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** A short random export id, readable in a footer (`ex-` + 10 characters). */
export function newExportId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  return "ex-" + Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}
