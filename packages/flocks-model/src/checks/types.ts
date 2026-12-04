/**
 * Content checks: types.
 *
 * Checks compare the variants of one segment (one aligned row) across
 * languages. They are advisory: nothing here blocks saving.
 */

import type { LangCode } from "../languages";
import type { SegmentAttrs, SegmentKind, TextLimits } from "../types";

export type CheckSeverity = "error" | "warning" | "info";

export const CHECK_SEVERITIES: readonly CheckSeverity[] = ["error", "warning", "info"];

export type RuleId =
  | "content-presence"
  | "matching-numbers"
  | "matching-urls"
  | "matching-emails"
  | "matching-paragraph-count"
  | "matching-formatting-structure"
  | "similar-bold-usage"
  | "similar-italic-usage"
  | "length-limit"
  | "stale-translation";

export interface CheckIssue {
  ruleId: RuleId;
  severity: CheckSeverity;
  /** Languages the finding is about; for comparisons, the reference language first. */
  langs: LangCode[];
  message: string;
  details?: string;
  suggestion?: string;
}

export type { TextLimits };

export type CheckAttrs = SegmentAttrs;

/**
 * A variant as the checks see it. A full `Variant` fits. `revision` and
 * `basis` are only needed for `stale-translation`.
 */
export interface CheckVariant {
  body: string;
  omitted?: boolean;
  revision?: number;
  basis?: number | null;
}

export interface SegmentCheckInput {
  /** Used by the document runner; optional for single-segment checks. */
  id?: string;
  kind: SegmentKind;
  attrs?: CheckAttrs;
  /** CommonMark body per language; a plain string is shorthand for `{ body }`. */
  variants: Record<LangCode, CheckVariant | string>;
  /** Document languages in column order. */
  langs: LangCode[];
  sourceLang: LangCode;
}

export interface RuleConfig {
  enabled?: boolean;
  /** Replaces the severity of every finding of this rule. */
  severity?: CheckSeverity;
}

export interface CheckConfig {
  rules?: Partial<Record<RuleId, RuleConfig>>;
}
