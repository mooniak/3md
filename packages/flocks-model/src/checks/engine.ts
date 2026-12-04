/**
 * Running the checks: one segment, or a whole document.
 *
 * Each finding keeps the severity its rule gave it, unless the config
 * overrides the rule's severity. Disabled rules don't run.
 */

import type { LangCode } from "../languages";
import type { SegmentKind } from "../types";
import { buildContext } from "./context";
import { RULES, type CheckRule } from "./rules";
import type { CheckAttrs, CheckConfig, CheckIssue, CheckSeverity, CheckVariant, RuleId, SegmentCheckInput } from "./types";

export function isRuleEnabled(config: CheckConfig | undefined, id: RuleId): boolean {
  return config?.rules?.[id]?.enabled ?? true;
}

function runRule(rule: CheckRule, ctx: ReturnType<typeof buildContext>, severity?: CheckSeverity): CheckIssue[] {
  let found: CheckIssue[];
  try {
    found = rule.check(ctx);
  } catch (error) {
    found = [
      {
        ruleId: rule.id,
        severity: "warning",
        langs: [...ctx.langs],
        message: `The "${rule.name}" check failed`,
        details: error instanceof Error ? error.message : String(error),
      },
    ];
  }
  return severity ? found.map((issue) => ({ ...issue, severity })) : found;
}

/** Run every enabled rule over one segment. */
export function checkSegment(input: SegmentCheckInput, config?: CheckConfig): CheckIssue[] {
  const ctx = buildContext(input);
  const issues: CheckIssue[] = [];
  for (const rule of RULES) {
    if (!isRuleEnabled(config, rule.id)) continue;
    issues.push(...runRule(rule, ctx, config?.rules?.[rule.id]?.severity));
  }
  return issues;
}

export interface DocumentCheckSegment {
  id: string;
  kind: SegmentKind;
  attrs?: CheckAttrs;
  variants: Record<LangCode, CheckVariant | string>;
}

export interface DocumentCheckInput {
  langs: LangCode[];
  sourceLang: LangCode;
  /** In document order */
  segments: DocumentCheckSegment[];
}

export interface SeverityCounts {
  error: number;
  warning: number;
  info: number;
  total: number;
}

export interface DocumentCheckResult {
  /** Issues per segment id, in document order; segments without issues are left out. */
  bySegment: Record<string, CheckIssue[]>;
  counts: {
    total: SeverityCounts;
    /** An issue counts once for every language it lists. */
    byLang: Record<LangCode, SeverityCounts>;
    byRule: Partial<Record<RuleId, SeverityCounts>>;
  };
}

export function emptyCounts(): SeverityCounts {
  return { error: 0, warning: 0, info: 0, total: 0 };
}

function bump(c: SeverityCounts, s: CheckSeverity): void {
  c[s]++;
  c.total++;
}

/** Run every enabled rule over every segment of a document. */
export function runDocumentChecks(doc: DocumentCheckInput, config?: CheckConfig): DocumentCheckResult {
  const bySegment: Record<string, CheckIssue[]> = {};
  const total = emptyCounts();
  const byLang: Record<LangCode, SeverityCounts> = {};
  const byRule: Partial<Record<RuleId, SeverityCounts>> = {};
  for (const lang of doc.langs) byLang[lang] = emptyCounts();

  for (const segment of doc.segments) {
    const issues = checkSegment({ ...segment, langs: doc.langs, sourceLang: doc.sourceLang }, config);
    if (issues.length === 0) continue;
    bySegment[segment.id] = issues;
    for (const issue of issues) {
      bump(total, issue.severity);
      bump((byRule[issue.ruleId] ??= emptyCounts()), issue.severity);
      for (const lang of issue.langs) bump((byLang[lang] ??= emptyCounts()), issue.severity);
    }
  }

  return { bySegment, counts: { total, byLang, byRule } };
}
