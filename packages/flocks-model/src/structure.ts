/**
 * Pure rules for row (segment) structure: where ranks go, how a split cuts each
 * language, and what split and merge do to every variant.
 *
 * Shared by the editor (planning an operation), the in-memory backend (applying
 * it) and the tests. `splitVariants` and `mergeVariants` follow the SQL of
 * `split_segment` / `merge_segments` (supabase/migrations/20261117010000_*)
 * exactly, including how sync state is preserved.
 *
 * Ranks are fractional: every move or insert changes exactly one rank.
 */
import { joinParagraphs, splitParagraphs } from "./alignment";
import type { LangCode } from "./languages";
import { compareRanks, rankBetween } from "./rank";
import type { Variant, Workflow } from "./types";

export interface RankedSegment {
  id: string;
  rank: string;
}

/** What the editor knows about the caret when a row is split (Alt+Enter). */
export interface SplitContext {
  segmentId: string;
  /** This row in the caret's language, as paragraph-normalised CommonMark */
  all: string;
  /** Text before / after the caret */
  before: string;
  after: string;
}

/**
 * Where each language's text goes when a row is split at the caret.
 *
 * The caret's own language is cut exactly at the caret. Other languages are
 * cut at the same paragraph boundary when they have as many paragraphs as the
 * caret's language (so 1:1 and n:n rows stay aligned). Otherwise the cut is
 * ambiguous, so their text stays whole: in the first row, or in the second when
 * the caret sits at the very start of a row that has text (inserting a row above).
 */
export function planSplit(args: {
  caretLang: string;
  ctx: SplitContext;
  /** current body of every language that has a variant in this row */
  bodies: Record<string, string>;
}): Record<string, [string, string]> {
  const { caretLang, ctx, bodies } = args;
  const total = splitParagraphs(ctx.all).length;
  const cut = splitParagraphs(ctx.before).length;
  const plan: Record<string, [string, string]> = {};
  for (const [lang, body] of Object.entries(bodies)) {
    if (lang === caretLang) {
      plan[lang] = [ctx.before, ctx.after];
      continue;
    }
    const paragraphs = splitParagraphs(body);
    if (total > 0 && paragraphs.length === total) {
      plan[lang] = [joinParagraphs(paragraphs.slice(0, cut)), joinParagraphs(paragraphs.slice(cut))];
    } else if (total > 0 && ctx.before === "") {
      plan[lang] = ["", body];
    } else {
      plan[lang] = [body, ""];
    }
  }
  return plan;
}

const indexOf = (segments: readonly RankedSegment[], id: string) => segments.findIndex((s) => s.id === id);

/** A rank just after segment `id`. */
export function rankAfter(segments: readonly RankedSegment[], id: string): string {
  const i = indexOf(segments, id);
  if (i < 0) throw new Error("Unknown segment");
  return rankBetween(segments[i].rank, segments[i + 1]?.rank ?? null);
}

/** New rank to move a segment one place up (-1) or down (1); null at the ends. */
export function rankForMove(segments: readonly RankedSegment[], id: string, direction: -1 | 1): string | null {
  const i = indexOf(segments, id);
  if (i < 0) return null;
  if (direction < 0) return i === 0 ? null : rankBetween(segments[i - 2]?.rank ?? null, segments[i - 1].rank);
  return i === segments.length - 1 ? null : rankBetween(segments[i + 1].rank, segments[i + 2]?.rank ?? null);
}

/** New rank to drop `dragId` before or after `targetId`; null if it would not move. */
export function rankForDrop(
  segments: readonly RankedSegment[],
  dragId: string,
  targetId: string,
  place: "before" | "after"
): string | null {
  if (dragId === targetId) return null;
  const from = indexOf(segments, dragId);
  const rest = segments.filter((s) => s.id !== dragId);
  const target = indexOf(rest, targetId);
  if (from < 0 || target < 0) return null;
  const slot = place === "before" ? target : target + 1; // index in `rest` where it would land
  if (slot === from) return null;
  return rankBetween(rest[slot - 1]?.rank ?? null, rest[slot]?.rank ?? null);
}

/** The row list after giving `id` a new rank, and the row's index in it. */
export function applyRank<T extends RankedSegment>(segments: T[], id: string, rank: string): { segments: T[]; index: number } {
  const row = segments.find((s) => s.id === id);
  if (!row) return { segments, index: -1 };
  const next = [...segments.filter((s) => s.id !== id), { ...row, rank }].sort((x, y) => compareRanks(x.rank, y.rank));
  return { segments: next, index: next.findIndex((s) => s.id === id) };
}

// ---------------------------------------------------------------------------------
// Split and merge results, per variant
// ---------------------------------------------------------------------------------

/** The stored state of one variant, without its key and audit fields. */
export type VariantData = Pick<Variant, "body" | "omitted" | "revision" | "basis" | "workflow" | "origin" | "locked">;

/** A new variant as `insert_segments` / `split_segment` create it: revision 0, no basis, unlocked. */
export function freshVariant(over: Partial<VariantData> = {}): VariantData {
  return { body: "", omitted: false, revision: 0, basis: null, workflow: "draft", origin: "human", locked: false, ...over };
}

/** Writing a body: the revision moves only when the text changes (the variants_guard trigger). */
function withBody(v: VariantData, body: string): VariantData {
  return { ...v, body, revision: v.revision + (body !== v.body ? 1 : 0) };
}

/**
 * The variants of every part after `split_segment`.
 *
 * - Part 0 keeps the original variants: new body, `omitted` cleared if it got text,
 *   revision bumped if the text changed; basis, workflow, origin and lock unchanged.
 * - Later parts get fresh variants (revision 0, no basis) for every language the
 *   original had, inheriting workflow and origin, and `omitted` only if still empty.
 * - A translation that was in sync before (non-empty, basis = source revision) is
 *   re-based onto the source revision of each part in which it has text.
 *
 * `parts[i][lang]` is that part's body; a missing language means ''.
 */
export function splitVariants(
  variants: Record<LangCode, VariantData>,
  parts: ReadonlyArray<Record<LangCode, string>>,
  sourceLang: LangCode
): Array<Record<LangCode, VariantData>> {
  const oldSourceRevision = variants[sourceLang]?.revision;
  const synced = new Set(
    Object.entries(variants)
      .filter(([lang, v]) => lang !== sourceLang && oldSourceRevision !== undefined && v.basis === oldSourceRevision && v.body !== "")
      .map(([lang]) => lang)
  );

  const out = parts.map((part, i) => {
    const row: Record<LangCode, VariantData> = {};
    for (const [lang, old] of Object.entries(variants)) {
      const body = part[lang] ?? "";
      row[lang] =
        i === 0
          ? { ...withBody(old, body), omitted: body !== "" ? false : old.omitted }
          : freshVariant({ body, omitted: old.omitted && body === "", workflow: old.workflow, origin: old.origin });
    }
    return row;
  });

  for (const row of out) {
    const source = row[sourceLang];
    if (!source) continue;
    for (const lang of synced) if (row[lang].body !== "") row[lang] = { ...row[lang], basis: source.revision };
  }
  return out;
}

const WORKFLOW_ORDER: Record<Workflow, number> = { draft: 0, review: 1, approved: 2 };

/**
 * The surviving segment's variants after `merge_segments`.
 *
 * `rows` are the merged segments' variants in rank order; the first survives.
 * Per language: the non-empty bodies joined by a blank line; `omitted` only if
 * every part was omitted (and the result is empty); the least advanced workflow.
 * A variant the survivor lacked is created (revision 0) only if it gets text or
 * is omitted everywhere. A translation stays in sync only if it was in sync in
 * every part that has source text; it is then re-based on the merged source.
 */
export function mergeVariants(rows: ReadonlyArray<Record<LangCode, VariantData>>, sourceLang: LangCode): Record<LangCode, VariantData> {
  const [keep] = rows;
  const langs = [...new Set(rows.flatMap((r) => Object.keys(r)))];

  const synced = langs.filter(
    (lang) =>
      lang !== sourceLang &&
      rows.every((r) => {
        const src = r[sourceLang];
        if (!src || src.body === "") return true;
        const t = r[lang];
        return !!t && t.body !== "" && t.basis === src.revision;
      })
  );

  const out: Record<LangCode, VariantData> = {};
  for (const lang of langs) {
    const parts = rows.map((r) => r[lang]).filter((v): v is VariantData => !!v);
    const body = parts
      .map((v) => v.body)
      .filter((b) => b !== "")
      .join("\n\n");
    const allOmitted = parts.every((v) => v.omitted);
    const workflow = [...parts].sort((a, b) => WORKFLOW_ORDER[a.workflow] - WORKFLOW_ORDER[b.workflow])[0].workflow;
    const kept = keep[lang];
    if (kept) {
      out[lang] = { ...withBody(kept, body), omitted: body === "" && allOmitted, workflow };
    } else if (body !== "" || allOmitted) {
      out[lang] = freshVariant({ body, omitted: allOmitted, workflow, origin: parts[0].origin });
    }
  }

  const source = out[sourceLang];
  if (source) {
    for (const lang of synced) if (out[lang] && out[lang].body !== "") out[lang] = { ...out[lang], basis: source.revision };
  }
  return out;
}
