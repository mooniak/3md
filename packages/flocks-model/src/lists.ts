/**
 * Lists: how list items are numbered, and what indenting or outdenting them does.
 *
 * A list is a run of neighbouring `list_item` rows; any other row ends it. Each row carries its own
 * shape (`ordered`, `depth`, and for numbered items `format`, `delim`, `latin`, `start`), so the
 * shape is the same in every language. Only the way a number is written depends on the language:
 * letters are each language's own (අ, ආ, ඇ in Sinhala; அ, ஆ, இ in Tamil) unless the item asks for
 * Latin letters everywhere (`latin`).
 *
 * The editor, the Word copy and the tests all number lists here, so they always agree.
 * Framework-free, like the rest of `src/model`.
 */
import type { LangCode } from "./languages";
import type { ListDelim, ListFormat, SegmentAttrs, SegmentKind } from "./types";

/** Nine levels (0–8), as in Word. */
export const MAX_LIST_DEPTH = 8;
/** The largest number a list may restart at (Word refuses larger `w:start` values). */
export const MAX_LIST_START = 999_999_999;

export const LIST_FORMATS: readonly ListFormat[] = ["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"];
export const LIST_DELIMS: readonly ListDelim[] = ["dot", "paren", "parens"];

/** Formats by depth when an item doesn't set one: 1. → a. → i. → 1. … (as Docs and Word do). */
const DEPTH_FORMATS: readonly ListFormat[] = ["decimal", "lower-alpha", "lower-roman"];

export interface ListRow {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
}

export const isListFormat = (v: unknown): v is ListFormat => typeof v === "string" && (LIST_FORMATS as readonly string[]).includes(v);
export const isListDelim = (v: unknown): v is ListDelim => typeof v === "string" && (LIST_DELIMS as readonly string[]).includes(v);

export function depthOf(attrs: SegmentAttrs): number {
  const d = Math.round(Number(attrs.depth ?? 0));
  return Number.isFinite(d) ? Math.min(MAX_LIST_DEPTH, Math.max(0, d)) : 0;
}

export function formatOf(attrs: SegmentAttrs): ListFormat {
  return isListFormat(attrs.format) ? attrs.format : DEPTH_FORMATS[depthOf(attrs) % DEPTH_FORMATS.length];
}

export function delimOf(attrs: SegmentAttrs): ListDelim {
  return isListDelim(attrs.delim) ? attrs.delim : "dot";
}

// -- Writing a number ----------------------------------------------------------------------------

/**
 * Letters per language, for `lower-alpha` / `upper-alpha`. Sinhala and Tamil count with their
 * vowels, as Sri Lankan legal and government texts do; past the last one, letters double (as CSS's
 * alphabetic counters do: z, aa, ab …). Languages not listed use Latin letters.
 */
const LETTERS: Record<string, readonly string[]> = {
  si: ["අ", "ආ", "ඇ", "ඈ", "ඉ", "ඊ", "උ", "ඌ", "එ", "ඒ", "ඔ", "ඕ"],
  ta: ["அ", "ஆ", "இ", "ஈ", "உ", "ஊ", "எ", "ஏ", "ஐ", "ஒ", "ஓ", "ஔ"],
};
const LATIN = Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i));

/** The language's own letters, or null when it uses Latin letters. */
export function ownLetters(lang: LangCode): readonly string[] | null {
  return LETTERS[lang.toLowerCase().split("-")[0]] ?? null;
}

function alphabetic(n: number, symbols: readonly string[]): string {
  let out = "";
  for (let k = n; k > 0; k = Math.floor((k - 1) / symbols.length)) out = symbols[(k - 1) % symbols.length] + out;
  return out;
}

function roman(n: number): string {
  const table: Array<[number, string]> = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
    [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let out = "";
  let k = n;
  for (const [value, letters] of table) for (; k >= value; k -= value) out += letters;
  return out;
}

/** A number written in a format, for one language (without the delimiter). */
export function formatNumber(n: number, format: ListFormat, lang: LangCode, latin = false): string {
  // Letters and Roman numerals have no zero or negatives (and Roman stops at 3999): decimal then.
  if (format === "decimal" || n < 1 || ((format === "lower-roman" || format === "upper-roman") && n > 3999)) return String(n);
  if (format === "lower-roman") return roman(n).toLowerCase();
  if (format === "upper-roman") return roman(n);
  const own = latin ? null : ownLetters(lang);
  if (own) return alphabetic(n, own); // no capitals in Sinhala or Tamil
  const s = alphabetic(n, LATIN);
  return format === "upper-alpha" ? s.toUpperCase() : s;
}

export function withDelim(text: string, delim: ListDelim): string {
  return delim === "parens" ? `(${text})` : delim === "paren" ? `${text})` : `${text}.`;
}

/** A numbered item's label in one language, e.g. `3.`, `(ආ)`, `iv)`. */
export function listLabel(n: number, attrs: SegmentAttrs, lang: LangCode): string {
  return withDelim(formatNumber(n, formatOf(attrs), lang, !!attrs.latin), delimOf(attrs));
}

// -- Numbering a document ------------------------------------------------------------------------

/**
 * The number of every numbered list item, by row id.
 *
 * Each level counts on its own; a shallower item restarts the levels below it. A bulleted item
 * doesn't interrupt the numbers of its level (as in Word). A list ends at any row that isn't a list
 * item; the next list starts at 1, or carries on from the one before when its first numbered item
 * says `start: "continue"`. `start: <n>` restarts numbering at n.
 */
export function listNumbers(rows: readonly ListRow[]): Map<string, number> {
  const out = new Map<string, number>();
  let counters: number[] = [];
  let previous: number[] = [];
  let inList = false;
  for (const row of rows) {
    if (row.kind !== "list_item") {
      if (inList) previous = counters;
      inList = false;
      continue;
    }
    if (!inList) {
      counters = Array(MAX_LIST_DEPTH + 1).fill(0);
      inList = true;
    }
    const depth = depthOf(row.attrs);
    for (let k = depth + 1; k < counters.length; k++) counters[k] = 0;
    if (!row.attrs.ordered) continue;
    const start = row.attrs.start;
    if (start === "continue") {
      // Carries on from the last list's count at this level (when this level hasn't started yet here).
      if (counters[depth] === 0) for (let k = depth; k < counters.length; k++) counters[k] = previous[k] ?? 0;
      counters[depth] += 1;
    } else if (typeof start === "number" && Number.isFinite(start)) {
      counters[depth] = Math.min(MAX_LIST_START, Math.max(0, Math.round(start)));
    } else {
      counters[depth] += 1;
    }
    out.set(row.id, counters[depth]);
  }
  return out;
}

/** The indexes [from, to) of the list run that contains `index`, or null if that row isn't a list item. */
export function listRunAt(rows: readonly ListRow[], index: number): [number, number] | null {
  if (rows[index]?.kind !== "list_item") return null;
  let from = index;
  while (from > 0 && rows[from - 1].kind === "list_item") from--;
  let to = index + 1;
  while (to < rows.length && rows[to].kind === "list_item") to++;
  return [from, to];
}

/**
 * The numbered items a numbering change applies to, for the item `id`: every numbered item at its
 * level in its list (as choosing a numbering style in Docs or Word changes the whole list's level).
 */
export function listLevelIds(rows: readonly ListRow[], id: string): string[] {
  const index = rows.findIndex((r) => r.id === id);
  const run = listRunAt(rows, index);
  if (!run) return [];
  const depth = depthOf(rows[index].attrs);
  return rows
    .slice(run[0], run[1])
    .filter((r) => r.attrs.ordered && depthOf(r.attrs) === depth)
    .map((r) => r.id);
}

// -- Indenting -----------------------------------------------------------------------------------

/** The list shape keys a level shares (an item moved to a level takes them from its neighbours there). */
const LEVEL_KEYS = ["ordered", "format", "delim", "latin"] as const;

/** The attrs of a list item at a new depth: the level's style if the list already has items there. */
function atDepth(rows: readonly ListRow[], index: number, attrs: SegmentAttrs, depth: number): SegmentAttrs {
  const next: SegmentAttrs = { ...attrs, depth };
  delete next.start;
  for (const key of LEVEL_KEYS) delete next[key];
  next.ordered = !!attrs.ordered;
  const run = listRunAt(rows, index);
  if (run) {
    // The nearest item at that depth above in the same list, else below.
    const order = [...range(index - 1, run[0] - 1), ...range(index + 1, run[1])];
    const model = order.map((i) => rows[i]).find((r) => depthOf(r.attrs) === depth);
    if (model) for (const key of LEVEL_KEYS) if (model.attrs[key] !== undefined) (next as Record<string, unknown>)[key] = model.attrs[key];
  }
  if (!next.ordered) {
    delete next.format;
    delete next.delim;
    delete next.latin;
  }
  return next;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  if (from <= to) for (let i = from; i < to; i++) out.push(i);
  else for (let i = from; i > to; i--) out.push(i);
  return out;
}

/**
 * What indenting (`delta` 1) or outdenting (-1) the list items among `ids` does: their new attrs,
 * for the rows that change. Other rows are left alone. An item can be at most one level deeper
 * than the item above it (so a list's first item can't be indented), and depths stay in 0–8.
 */
export function planIndent(rows: readonly ListRow[], ids: readonly string[], delta: 1 | -1): Array<{ id: string; attrs: SegmentAttrs }> {
  const chosen = new Set(ids);
  const work = rows.map((r) => ({ ...r }));
  const out: Array<{ id: string; attrs: SegmentAttrs }> = [];
  work.forEach((row, i) => {
    if (!chosen.has(row.id) || row.kind !== "list_item") return;
    const depth = depthOf(row.attrs);
    const above = work[i - 1];
    const deepest = above?.kind === "list_item" ? Math.min(MAX_LIST_DEPTH, depthOf(above.attrs) + 1) : 0;
    const target = delta > 0 ? Math.min(depth + 1, deepest) : depth - 1;
    if (target === depth || target < 0) return;
    const attrs = atDepth(work, i, row.attrs, target);
    work[i] = { ...row, attrs };
    out.push({ id: row.id, attrs });
  });
  return out;
}

/** The attrs of the item Enter starts below a list item: the same shape, without a restart. */
export function nextItemAttrs(attrs: SegmentAttrs): SegmentAttrs {
  const next = { ...attrs };
  delete next.start;
  delete next.limits;
  return next;
}

// -- Making rows list items ----------------------------------------------------------------------

export interface KindChange {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
}

/** A numbering style chosen in the toolbar (a preset sets all three). */
export interface NumberingStyle {
  format?: ListFormat;
  delim?: ListDelim;
  latin?: boolean;
}

const FIXED_KINDS = new Set<SegmentKind>(["code", "raw"]);
const shapeKey = (kind: SegmentKind, attrs: SegmentAttrs) => {
  const { limits: _limits, ...rest } = attrs;
  return JSON.stringify([kind, Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))]);
};
const NUMBER_KEYS = ["format", "delim", "latin"] as const;

/** The changes from `before` to `after` (same rows, same order), keeping each row's limits. */
function changes(before: readonly ListRow[], after: readonly ListRow[]): KindChange[] {
  const out: KindChange[] = [];
  after.forEach((row, i) => {
    if (shapeKey(row.kind, row.attrs) === shapeKey(before[i].kind, before[i].attrs)) return;
    const attrs = { ...row.attrs };
    if (before[i].attrs.limits) attrs.limits = before[i].attrs.limits;
    else delete attrs.limits;
    out.push({ id: row.id, kind: row.kind, attrs });
  });
  return out;
}

/** Make row `i` of `work` a list item (keeping its depth if it is one), styled like its level when numbered. */
function makeItem(work: ListRow[], i: number, ordered: boolean) {
  const row = work[i];
  const depth = row.kind === "list_item" ? depthOf(row.attrs) : 0;
  const attrs: SegmentAttrs = { ordered, depth };
  if (ordered && row.kind === "list_item" && row.attrs.ordered) {
    for (const key of NUMBER_KEYS) if (row.attrs[key] !== undefined) (attrs as Record<string, unknown>)[key] = row.attrs[key];
    if (row.attrs.start !== undefined) attrs.start = row.attrs.start;
  }
  work[i] = { ...row, kind: "list_item", attrs };
  if (!ordered || (row.kind === "list_item" && row.attrs.ordered)) return;
  // Newly numbered: join the numbering style of its level in the same list.
  const run = listRunAt(work, i)!;
  const order = [...range(i - 1, run[0] - 1), ...range(i + 1, run[1])];
  const model = order.map((k) => work[k]).find((r) => r.attrs.ordered && depthOf(r.attrs) === depth);
  if (model) for (const key of NUMBER_KEYS) if (model.attrs[key] !== undefined) (attrs as Record<string, unknown>)[key] = model.attrs[key];
}

/**
 * The bulleted / numbered list toggle (Cmd/Ctrl+Shift+8 / 7, the toolbar) over the rows `ids`: they
 * become list items of that kind, keeping their depth; if all of them already are, they become
 * paragraphs again (as in Docs). Code and raw rows keep their kind.
 */
export function planListToggle(rows: readonly ListRow[], ids: readonly string[], ordered: boolean): KindChange[] {
  const chosen = new Set(ids);
  const targets = rows.map((r, i) => [r, i] as const).filter(([r]) => chosen.has(r.id) && !FIXED_KINDS.has(r.kind));
  if (!targets.length) return [];
  const work = rows.map((r) => ({ ...r }));
  if (targets.every(([r]) => r.kind === "list_item" && !!r.attrs.ordered === ordered)) {
    for (const [r, i] of targets) work[i] = { ...r, kind: "paragraph", attrs: {} };
  } else {
    for (const [, i] of targets) makeItem(work, i, ordered);
  }
  return changes(rows, work);
}

/** `listLevelIds` for every chosen row at once, in one pass over the rows (select-all on a long list). */
function levelIds(rows: readonly ListRow[], chosen: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (let from = 0; from < rows.length; ) {
    if (rows[from].kind !== "list_item") {
      from++;
      continue;
    }
    let to = from;
    while (to < rows.length && rows[to].kind === "list_item") to++;
    const depths = new Set<number>();
    for (let i = from; i < to; i++) if (chosen.has(rows[i].id)) depths.add(depthOf(rows[i].attrs));
    if (depths.size) for (let i = from; i < to; i++) if (rows[i].attrs.ordered && depths.has(depthOf(rows[i].attrs))) out.add(rows[i].id);
    from = to;
  }
  return out;
}

/**
 * A numbering style (toolbar presets) for the rows `ids`: rows that aren't numbered items become
 * numbered, and the style applies to every numbered item at their levels in their lists.
 */
export function planNumbering(rows: readonly ListRow[], ids: readonly string[], style: NumberingStyle): KindChange[] {
  const chosen = new Set(ids);
  const work = rows.map((r) => ({ ...r }));
  work.forEach((r, i) => {
    if (chosen.has(r.id) && !FIXED_KINDS.has(r.kind) && !(r.kind === "list_item" && r.attrs.ordered)) makeItem(work, i, true);
  });
  const level = levelIds(work, chosen);
  work.forEach((r, i) => {
    if (!level.has(r.id)) return;
    const attrs = { ...r.attrs };
    for (const key of NUMBER_KEYS) {
      if (style[key] === undefined) continue;
      (attrs as Record<string, unknown>)[key] = style[key];
    }
    // Defaults aren't stored, so a list keeps following the depth's default until a style is chosen.
    if (attrs.delim === "dot") delete attrs.delim;
    if (!attrs.latin) delete attrs.latin;
    work[i] = { ...r, attrs };
  });
  return changes(rows, work);
}
