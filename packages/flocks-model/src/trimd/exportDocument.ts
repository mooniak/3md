/**
 * A loaded document (database view: revisions, bases) as a Multilingual Markdown document for an export meant
 * to be read back in, by the same app or another (`spec/PROJECT.md` §3): every segment keeps its
 * id, translations behind their source are flagged `stale`, and the frontmatter says which
 * document and project it is, when it was exported, and (optionally) its stylesheet.
 *
 * The input is structural, so an app's own loaded-document type (Writer's `LoadedDocument`)
 * passes as it is. Pure: no I/O.
 */

import { MONO_LANG, type LangCode } from "../languages";
import type { Stylesheet } from "../styles";
import { syncState } from "../sync";
import type { Origin, SegmentAttrs, SegmentKind, Workflow } from "../types";
import { TRIMD_VERSION, type TrimdDocument, type TrimdSegment, type TrimdVariant } from "./types";

/** One language's text of one segment, as stored. */
export interface ExportVariantInput {
  /** CommonMark; '' = not written yet */
  body: string;
  omitted: boolean;
  /** Bumped on every text change */
  revision: number;
  /** Source revision a translation was written or confirmed against; null for the source itself */
  basis: number | null;
  workflow: Workflow;
  origin: Origin;
}

export interface ExportSegmentInput {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /** By language; a language-neutral (mono) segment has only `zxx` */
  variants: Record<LangCode, ExportVariantInput>;
}

export interface ExportDocumentInput {
  id: string;
  projectId: string;
  /** Ordered language tags (column order) */
  langs: LangCode[];
  sourceLang: LangCode;
  /** Per-language titles */
  title: Record<LangCode, string>;
  /** Display title, used for the source language's title when no language has one */
  name?: string;
  /** In document order */
  segments: ExportSegmentInput[];
}

/** The frontmatter keys an export for re-import adds to `TrimdDocument.meta` (`spec/PROJECT.md` §3). */
export interface ExportMeta {
  /** Document id */
  document: string;
  /** Project id */
  project: string;
  /** ISO 8601 time of the export */
  exported: string;
  /** The document's stylesheet, as the app keeps it */
  styles?: Stylesheet;
}

export interface ExportDocumentOptions {
  /** ISO 8601 time; default now */
  exported?: string;
  /** The document's stylesheet; left out when not given */
  styles?: Stylesheet | null;
  /**
   * Languages to include, a subset of the document's (kept in the document's order). Must include
   * the source language, which staleness is measured against. Default: every language.
   */
  langs?: LangCode[];
}

const blank = (): TrimdVariant => ({ body: "", omitted: false, workflow: "draft", stale: false, origin: "human" });

/** Attributes MLMD carries. Length limits are an editing rule of the app, not part of the text. */
function portableAttrs(attrs: SegmentAttrs): SegmentAttrs {
  const { limits: _limits, ...rest } = attrs;
  return rest;
}

/**
 * The document as a `TrimdDocument` with the export meta (`document`, `project`, `exported`, and
 * `flocks.styles` when given). Serialize it with markers (`serialize3md`, the default) so every segment
 * carries its id.
 *
 * Throws when `options.langs` leaves out the source language or names a language the document
 * doesn't have.
 */
export function documentToTrimd(doc: ExportDocumentInput, options: ExportDocumentOptions = {}): TrimdDocument {
  const langs = options.langs ? doc.langs.filter((l) => options.langs!.includes(l)) : [...doc.langs];
  const unknown = (options.langs ?? []).filter((l) => !doc.langs.includes(l));
  if (unknown.length) throw new Error(`The document has no ${unknown.join(", ")} text.`);
  if (!langs.includes(doc.sourceLang)) throw new Error(`An export must include the source language (${doc.sourceLang}).`);

  const title: Record<LangCode, string> = {};
  for (const l of langs) if (doc.title[l]) title[l] = doc.title[l];
  if (Object.keys(title).length === 0 && doc.name) title[doc.sourceLang] = doc.name;

  const meta: Record<string, unknown> = {
    document: doc.id,
    project: doc.projectId,
    exported: options.exported ?? new Date().toISOString(),
  };
  // Flocks-specific data goes under the tool's own key (SPEC.md §3.6); readers also accept a top-level `styles` (older containers).
  if (options.styles) meta.flocks = { styles: options.styles };

  const segments = doc.segments.map((seg): TrimdSegment => {
    const variant = (lang: LangCode, v: ExportVariantInput): TrimdVariant => ({
      body: v.omitted ? "" : v.body,
      omitted: v.omitted,
      workflow: v.workflow,
      stale: syncState({ ...v, lang }, seg.variants[doc.sourceLang], doc.sourceLang) === "stale",
      origin: v.origin,
    });
    const mono = seg.variants[MONO_LANG];
    const variants: Record<LangCode, TrimdVariant> = mono
      ? { [MONO_LANG]: variant(MONO_LANG, mono) }
      : Object.fromEntries(langs.map((l) => [l, seg.variants[l] ? variant(l, seg.variants[l]) : blank()]));
    return { id: seg.id, kind: seg.kind, attrs: portableAttrs(seg.attrs), variants, extra: {} };
  });

  return { version: TRIMD_VERSION, langs, sourceLang: doc.sourceLang, title, meta, segments };
}

/**
 * A file name for an export: the title (any script), without characters file systems refuse or
 * bidi controls that could disguise the extension. `<title>.mlmd` by default.
 */
export function exportFileName(title: string, ext = ".mlmd"): string {
  // eslint-disable-next-line no-control-regex
  let base = title.replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, "-").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  base = base.replace(/\s+/g, " ").trim();
  // Leading and trailing dots and spaces (hidden files; Windows drops trailing ones). Loops, not
  // /[. ]+$/, which is quadratic on long runs.
  let start = 0;
  let end = base.length;
  while (start < end && (base[start] === "." || base[start] === " ")) start++;
  while (end > start && (base[end - 1] === "." || base[end - 1] === " ")) end--;
  base = base.slice(start, end);
  const chars = Array.from(base);
  if (chars.length > 100) base = chars.slice(0, 100).join("").trim();
  return `${base || "Untitled"}${ext}`;
}
