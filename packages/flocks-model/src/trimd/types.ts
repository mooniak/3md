/**
 * Multilingual Markdown (MLMD, formerly 3md) v0.2 document types: the portable, file-level view
 * of a document. The format is specified in `spec/SPEC.md`.
 *
 * Unlike the database records in ../types.ts, these carry no revisions;
 * staleness is a flag, and identity is a segment id string.
 */

import type { LangCode } from "../languages";
import type { Origin, SegmentAttrs, SegmentKind, Workflow } from "../types";

/** The version writers put in the frontmatter (`mlmd: "0.2"`, SPEC.md §3.1). */
export const TRIMD_VERSION = "0.2";

/** The frontmatter key that holds the version. */
export const VERSION_KEY = "mlmd";

/** The version key of files written before the rename (`3md: "0.2"`); readers accept it. */
export const LEGACY_VERSION_KEY = "3md";

/** The version of a file with neither key. */
export const UNVERSIONED = "0.1";

export interface TrimdVariant {
  /** CommonMark ('' = not written yet; `{{todo}}` in files) */
  body: string;
  /** Intentionally absent (`{{empty}}` in files) */
  omitted: boolean;
  workflow: Workflow;
  /** Translation is behind the source */
  stale: boolean;
  origin: Origin;
}

export interface TrimdSegment {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /**
   * One entry per declared language, or a single `zxx` entry for
   * language-neutral (mono) segments.
   */
  variants: Record<LangCode, TrimdVariant>;
  /** Unknown marker tokens, kept for forward compatibility ('' = bare flag) */
  extra: Record<string, string>;
}

export interface TrimdDocument {
  version: string;
  langs: LangCode[];
  sourceLang: LangCode;
  title: Record<LangCode, string>;
  /** Other frontmatter keys (e.g. `entities`), kept as they are */
  meta: Record<string, unknown>;
  segments: TrimdSegment[];
}

export type IssueSeverity = "error" | "warning";

export interface TrimdIssue {
  /** 1-based line number; 0 when not tied to a line */
  line: number;
  severity: IssueSeverity;
  code: string;
  message: string;
}

export interface ParseResult {
  document: TrimdDocument;
  issues: TrimdIssue[];
}
