/**
 * The content checks. Each rule reads a prepared `CheckContext` and returns
 * findings with their own severity (a rule may produce findings of different
 * severities, e.g. `matching-numbers`).
 *
 * Comparisons are against the reference language: the document's source
 * language when it is written, otherwise the first written language.
 */

import type { LangCode } from "../languages";
import { syncState } from "../sync";
import type { CheckContext } from "./context";
import { trimEndChars, type FormatRun, type Mark, type ParsedBody } from "./markdown";
import { extractNumbers } from "./numbers";
import { statsFromParsed } from "./stats";
import type { CheckIssue, RuleId } from "./types";

export interface CheckRule {
  id: RuleId;
  name: string;
  description: string;
  check(ctx: CheckContext): CheckIssue[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sameSorted<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): boolean {
  return a.length === b.length && a.every((x, i) => eq(x, b[i]));
}

/** Items of `a` not matched in `b` (multiset difference). */
function missingFrom(a: string[], b: string[]): string[] {
  const rest = [...b];
  const out: string[] = [];
  for (const x of a) {
    const i = rest.indexOf(x);
    if (i >= 0) rest.splice(i, 1);
    else out.push(x);
  }
  return out;
}

/** Compare a list of strings per language against the reference. */
function compareLists(
  ctx: CheckContext,
  ruleId: RuleId,
  noun: string,
  extract: (p: ParsedBody) => string[]
): CheckIssue[] {
  const ref = ctx.reference;
  if (!ref || ctx.filled.length < 2) return [];
  const expected = extract(ctx.parsed(ref)).sort();
  const issues: CheckIssue[] = [];
  for (const lang of ctx.filled.slice(1)) {
    const found = extract(ctx.parsed(lang)).sort();
    if (sameSorted(expected, found)) continue;
    const missing = missingFrom(expected, found);
    const extra = missingFrom(found, expected);
    const parts = [`Expected ${plural(expected.length, noun)} but found ${found.length}`];
    if (missing.length) parts.push(`missing: ${missing.join(", ")}`);
    if (extra.length) parts.push(`not in ${ctx.name(ref)}: ${extra.join(", ")}`);
    issues.push({
      ruleId,
      severity: "error",
      langs: [ref, lang],
      message: `${noun === "URL" ? "URLs" : "Email addresses"} don't match in ${ctx.name(lang)}`,
      details: parts.join("; "),
      suggestion: expected.length ? `Expected: ${expected.join(", ")}` : undefined,
    });
  }
  return issues;
}

// ---------------------------------------------------------------------------

export const contentPresence: CheckRule = {
  id: "content-presence",
  name: "Content presence",
  description: "Flags languages that are still empty while others are written. Omitted variants don't count.",
  check(ctx) {
    if (ctx.filled.length === 0 || ctx.empty.length === 0) return [];
    const names = (ls: LangCode[]) => ls.map(ctx.name).join(", ");
    return [
      {
        ruleId: "content-presence",
        severity: "error",
        langs: [...ctx.empty],
        message: `Missing content in: ${names(ctx.empty)}`,
        details: `Written in ${names(ctx.filled)} but not in ${names(ctx.empty)}`,
        suggestion: "Write this row in every language, or mark it as omitted where it isn't needed",
      },
    ];
  },
};

export const matchingNumbers: CheckRule = {
  id: "matching-numbers",
  name: "Matching numbers",
  description:
    "Numbers (Western, Sinhala or Tamil digits; '1,000' and '1,00,000' grouping) must match the reference language.",
  check(ctx) {
    const ref = ctx.reference;
    if (!ref || ctx.filled.length < 2) return [];
    const values = new Map<LangCode, number[]>();
    for (const lang of ctx.filled) {
      values.set(
        lang,
        extractNumbers(ctx.parsed(lang).numberText).map((n) => n.value)
      );
    }

    const counts = ctx.filled.map((l) => values.get(l)!.length);
    if (counts.some((c) => c !== counts[0])) {
      return [
        {
          ruleId: "matching-numbers",
          severity: "warning",
          langs: [...ctx.filled],
          message: "Different number of numeric values across languages",
          details: ctx.filled.map((l) => `${ctx.name(l)}: ${plural(values.get(l)!.length, "number")}`).join(", "),
        },
      ];
    }

    const byValue = (a: number, b: number) => a - b;
    const expected = [...values.get(ref)!].sort(byValue);
    const issues: CheckIssue[] = [];
    for (const lang of ctx.filled.slice(1)) {
      const found = [...values.get(lang)!].sort(byValue);
      if (sameSorted(expected, found, (a, b) => Math.abs(a - b) < 1e-9)) continue;
      issues.push({
        ruleId: "matching-numbers",
        severity: "error",
        langs: [ref, lang],
        message: `Numeric values don't match in ${ctx.name(lang)}`,
        details: `Expected: ${expected.join(", ")} but found: ${found.join(", ")}`,
      });
    }
    return issues;
  },
};

const SEMANTIC_SCHEMES = /^(term|align):/i;

function normaliseUrl(url: string): string {
  return trimEndChars(url.toLowerCase(), "/");
}

export const matchingUrls: CheckRule = {
  id: "matching-urls",
  name: "Matching URLs",
  description: "Link targets and URLs in the text must match the reference language.",
  check(ctx) {
    return compareLists(ctx, "matching-urls", "URL", (p) => [
      ...p.links
        .map((l) => l.href)
        .filter((h) => h !== "" && !SEMANTIC_SCHEMES.test(h) && !/^mailto:/i.test(h))
        .map(normaliseUrl),
      ...p.bareUrls.map(normaliseUrl),
    ]);
  },
};

export const matchingEmails: CheckRule = {
  id: "matching-emails",
  name: "Matching email addresses",
  description: "Email addresses (in text or mailto: links) must match the reference language.",
  check(ctx) {
    return compareLists(ctx, "matching-emails", "email", (p) => [
      ...p.links
        .map((l) => l.href)
        .filter((h) => /^mailto:/i.test(h))
        .map((h) => h.replace(/^mailto:/i, "").split("?")[0].toLowerCase()),
      ...p.bareEmails.map((e) => e.toLowerCase()),
    ]);
  },
};

export const matchingParagraphCount: CheckRule = {
  id: "matching-paragraph-count",
  name: "Matching paragraph count",
  description:
    "Different paragraph counts are an intentional grouped row and aren't flagged. When every language has the same number of paragraphs (k > 1), suggests splitting into k aligned rows.",
  check(ctx) {
    if (ctx.kind !== "paragraph" || ctx.filled.length < 2) return [];
    if (ctx.shape.type !== "splittable") return [];
    const n = ctx.shape.count;
    return [
      {
        ruleId: "matching-paragraph-count",
        severity: "info",
        langs: [...ctx.filled],
        message: `Every language has ${n} paragraphs`,
        details: ctx.filled.map((l) => `${ctx.name(l)}: ${n} paragraphs`).join(", "),
        suggestion: `Split into ${n} aligned rows`,
      },
    ];
  },
};

const MARK_NAMES: Record<Mark, string> = {
  bold: "bold",
  italic: "italic",
  strikethrough: "strikethrough",
  code: "code",
  subscript: "subscript",
  superscript: "superscript",
  link: "link",
};

function describeMarks(run: FormatRun): string {
  return run.marks.length ? run.marks.map((m) => MARK_NAMES[m]).join(" + ") : "normal";
}

export const matchingFormattingStructure: CheckRule = {
  id: "matching-formatting-structure",
  name: "Matching formatting structure",
  description:
    "The sequence of formatting (bold, italic, code, links, sub/superscript) in each paragraph must match the reference language. Grouped rows are skipped.",
  check(ctx) {
    const ref = ctx.reference;
    if (!ref || ctx.filled.length < 2) return [];
    if (ctx.kind === "code" || ctx.kind === "raw" || ctx.shape.type === "grouped") return [];

    const refParas = ctx.parsed(ref).paragraphs;
    const R = ctx.name(ref);
    const issues: CheckIssue[] = [];
    for (const lang of ctx.filled.slice(1)) {
      const L = ctx.name(lang);
      const paras = ctx.parsed(lang).paragraphs;
      const diffs: string[] = [];
      if (paras.length !== refParas.length) {
        diffs.push(`${R} has ${plural(refParas.length, "paragraph")}, ${L} has ${paras.length}`);
      } else {
        refParas.forEach((rp, pi) => {
          const a = rp.runs;
          const b = paras[pi].runs;
          const where = refParas.length > 1 ? ` in paragraph ${pi + 1}` : "";
          if (a.length !== b.length) {
            diffs.push(`${R} has ${plural(a.length, "formatted part")}${where}, but ${L} has ${b.length}`);
            return;
          }
          a.forEach((run, ri) => {
            const other = b[ri];
            if (run.marks.join("+") !== other.marks.join("+")) {
              diffs.push(
                `${R} has ${describeMarks(run)} formatting at position ${ri + 1}${where}, but ${L} has ${describeMarks(other)}`
              );
            }
          });
        });
      }
      if (diffs.length) {
        issues.push({
          ruleId: "matching-formatting-structure",
          severity: "warning",
          langs: [ref, lang],
          message: `Formatting structure doesn't match in ${L}`,
          details: diffs.join("; "),
          suggestion: "Apply the same formatting (bold, italic, links…) to the corresponding text in every language",
        });
      }
    }
    return issues;
  },
};

function similarUsage(id: RuleId, label: string, pick: (p: ParsedBody) => string[]): CheckRule {
  return {
    id,
    name: `Similar ${label.toLowerCase()} usage`,
    description: `Notes when the number of ${label.toLowerCase()} spans differs by more than half between languages.`,
    check(ctx) {
      if (ctx.kind === "code" || ctx.filled.length < 2) return [];
      const counts = ctx.filled.map((l) => pick(ctx.parsed(l)).length);
      const max = Math.max(...counts);
      const min = Math.min(...counts);
      if (max === 0 || (max - min) / max <= 0.5) return [];
      return [
        {
          ruleId: id,
          severity: "info",
          langs: [...ctx.filled],
          message: `${label} formatting usage varies across languages`,
          details: ctx.filled.map((l, i) => `${ctx.name(l)}: ${counts[i]} ${label.toLowerCase()}`).join(", "),
        },
      ];
    },
  };
}

// Pure: a bundler may leave them out when nothing uses the rules.
export const similarBoldUsage = /* @__PURE__ */ similarUsage("similar-bold-usage", "Bold", (p) => p.bold);
export const similarItalicUsage = /* @__PURE__ */ similarUsage("similar-italic-usage", "Italic", (p) => p.italic);

function validLimit(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

export const lengthLimit: CheckRule = {
  id: "length-limit",
  name: "Length limit",
  description: "Characters and words per language must stay within the row's limits (attrs.limits).",
  check(ctx) {
    const limits = ctx.attrs.limits;
    if (!limits || (!validLimit(limits.chars) && !validLimit(limits.words))) return [];
    const issues: CheckIssue[] = [];
    for (const lang of ctx.filled) {
      const stats = statsFromParsed(ctx.parsed(lang), lang);
      if (validLimit(limits.chars) && stats.characters > limits.chars) {
        issues.push({
          ruleId: "length-limit",
          severity: "error",
          langs: [lang],
          message: `${ctx.name(lang)} is over the character limit`,
          details: `${stats.characters} / ${limits.chars} characters`,
          suggestion: `Shorten by ${plural(stats.characters - limits.chars, "character")}`,
        });
      }
      if (validLimit(limits.words) && stats.words > limits.words) {
        issues.push({
          ruleId: "length-limit",
          severity: "error",
          langs: [lang],
          message: `${ctx.name(lang)} is over the word limit`,
          details: `${stats.words} / ${limits.words} words`,
          suggestion: `Shorten by ${plural(stats.words - limits.words, "word")}`,
        });
      }
    }
    return issues;
  },
};

export const staleTranslation: CheckRule = {
  id: "stale-translation",
  name: "Out-of-date translation",
  description:
    "Uses sync state (revision/basis): a warning when the source changed after a translation was written, info when a translation was never checked against the source. Needs variant revisions.",
  check(ctx) {
    const src = ctx.sourceLang;
    const source = ctx.variants[src];
    if (!source || typeof source.revision !== "number") return [];
    const issues: CheckIssue[] = [];
    for (const lang of ctx.langs) {
      if (lang === src) continue;
      const v = ctx.variants[lang];
      if (!v || v.basis === undefined) continue;
      const state = syncState(
        { lang, body: v.body, omitted: !!v.omitted, basis: v.basis },
        { body: source.body, revision: source.revision },
        src
      );
      if (state !== "stale") continue;
      const S = ctx.name(src);
      const L = ctx.name(lang);
      issues.push(
        v.basis === null
          ? {
              ruleId: "stale-translation",
              severity: "info",
              langs: [src, lang],
              message: `${L} hasn't been checked against the ${S} text`,
              details: `${S} is at revision ${source.revision}; ${L} has no recorded basis`,
              suggestion: "Review it, then mark it as still accurate",
            }
          : {
              ruleId: "stale-translation",
              severity: "warning",
              langs: [src, lang],
              message: `${L} may be out of date`,
              details: `${S} changed since ${L} was written (${S} revision ${source.revision}, ${L} based on revision ${v.basis})`,
              suggestion: "Update it, or mark it as still accurate",
            }
      );
    }
    return issues;
  },
};

/** All rules, in reporting order. */
export const RULES: readonly CheckRule[] = [
  contentPresence,
  matchingNumbers,
  matchingUrls,
  matchingEmails,
  matchingParagraphCount,
  matchingFormattingStructure,
  similarBoldUsage,
  similarItalicUsage,
  lengthLimit,
  staleTranslation,
];

export const RULE_IDS: readonly RuleId[] = RULES.map((r) => r.id);
