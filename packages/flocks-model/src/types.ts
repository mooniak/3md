/**
 * Core domain types for multilingual documents. See docs/redesign/DATA_MODEL.md.
 *
 * Framework-free: no React, Supabase or editor imports.
 */

import type { LangCode } from "./languages";

export type SegmentKind = "paragraph" | "heading" | "list_item" | "quote" | "code" | "raw" | "tab" | "page_break";

export const SEGMENT_KINDS: readonly SegmentKind[] = [
  "paragraph",
  "heading",
  "list_item",
  "quote",
  "code",
  "raw",
  "tab",
  "page_break",
];

/**
 * Blocks that hold no text in any language (a page break). They have no variants: nothing to write,
 * save, check, count or translate. See docs/redesign/TABS_AND_PAGE_BREAKS.md.
 */
export const isTextless = (kind: string): boolean => kind === "page_break";

/**
 * Kinds that are inserted and removed as they are, never reached by changing a block's style (the style
 * menu, shortcuts, Backspace at a block start): a page break, and a tab (its text is the tab's title).
 */
export const isStructuralKind = (kind: string): boolean => kind === "page_break" || kind === "tab";

/** Child tabs go three levels deep, as in Google Docs. */
export const MAX_TAB_LEVEL = 3;

/** Optional length limits of a block (owner/admin set them; the `length-limit` check reads them). */
export interface TextLimits {
  /** Characters per language (visible text, spaces included) */
  chars?: number;
  /** Words per language */
  words?: number;
}

/** How a numbered list item's number is written (CSS `list-style-type` names). */
export type ListFormat = "decimal" | "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman";
/** What goes around the number: `1.`, `1)` or `(1)`. */
export type ListDelim = "dot" | "paren" | "parens";

export interface SegmentAttrs {
  /** heading: 1–6 · tab: 1–`MAX_TAB_LEVEL` (child tabs) */
  level?: number;
  /** list_item */
  ordered?: boolean;
  /** list_item: 0 = top level, at most `MAX_LIST_DEPTH` (lists.ts) */
  depth?: number;
  /** Numbered list_item: how the number is written. Default depends on the depth (1. → a. → i.). */
  format?: ListFormat;
  /** Numbered list_item: what goes around the number. Default "dot" (`1.`). */
  delim?: ListDelim;
  /** Numbered list_item: letters are Latin (a, b, c) in every language instead of each language's own. */
  latin?: boolean;
  /** Numbered list_item: numbering restarts here at this number, or carries on from the list before. */
  start?: number | "continue";
  /** code: fence info string, e.g. "js" */
  info?: string;
  /** Any kind: length limits per language. Changed only through `blocks.setLimits` (owner/admin). */
  limits?: TextLimits;
}

export type Workflow = "draft" | "review" | "approved";
export const WORKFLOWS: readonly Workflow[] = ["draft", "review", "approved"];

export type Origin = "human" | "machine";

export interface DocumentRecord {
  id: string;
  projectId: string;
  /** Ordered language tags; order is column order. */
  langs: LangCode[];
  /** Staleness is measured against this language. One of `langs`. */
  sourceLang: LangCode;
  title: Record<LangCode, string>;
}

export interface Segment {
  id: string;
  documentId: string;
  /** Fractional index; compare by code units (see rank.ts). */
  rank: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
}

export interface Variant {
  segmentId: string;
  lang: LangCode;
  /** CommonMark; '' = not written yet */
  body: string;
  /** Intentionally absent in this language */
  omitted: boolean;
  /** Bumped on every text change; starts at 0 */
  revision: number;
  /** Source revision this translation was last written or confirmed against; null for the source itself. */
  basis: number | null;
  workflow: Workflow;
  origin: Origin;
  locked: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** Derived per-variant state; never stored. */
export type SyncState = "mono" | "source" | "omitted" | "missing" | "stale" | "synced";
