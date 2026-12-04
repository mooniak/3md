/**
 * Sections and the outline. A section is not stored anywhere: it is everything under a
 * heading row, up to the next heading of the same or a higher level (DATA_MODEL.md).
 *
 * Used for the outline panel, per-user collapsing (rows hidden by CSS only, never changed)
 * and bulk review actions ("approve this section").
 */
import { ranksBetween } from "./rank";
import type { SegmentAttrs, SegmentKind, TextLimits } from "./types";

export interface OutlineRow {
  id: string;
  kind: SegmentKind | string;
  attrs: SegmentAttrs;
}

export interface OutlineEntry {
  id: string;
  /** Heading level 1–6 (a heading without a level counts as 1) */
  level: number;
  /** Index of the heading row */
  index: number;
  /** Index after the section's last row (exclusive) */
  end: number;
}

export const headingLevel = (row: Pick<OutlineRow, "kind" | "attrs">): number | null =>
  row.kind === "heading" ? Math.min(6, Math.max(1, row.attrs.level ?? 1)) : null;

/** Every heading, in document order, with the extent of its section. */
export function outline(rows: readonly OutlineRow[]): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  const open: OutlineEntry[] = [];
  rows.forEach((row, index) => {
    const level = headingLevel(row);
    if (level === null) return;
    while (open.length && open[open.length - 1].level >= level) open.pop()!.end = index;
    const entry = { id: row.id, level, index, end: rows.length };
    out.push(entry);
    open.push(entry);
  });
  return out;
}

/** Row ids of the section under a heading (the heading itself excluded). Empty if `headingId` isn't a heading. */
export function sectionRows(rows: readonly OutlineRow[], headingId: string): string[] {
  const index = rows.findIndex((r) => r.id === headingId);
  const level = index >= 0 ? headingLevel(rows[index]) : null;
  if (level === null) return [];
  const out: string[] = [];
  for (let i = index + 1; i < rows.length; i++) {
    const l = headingLevel(rows[i]);
    if (l !== null && l <= level) break;
    out.push(rows[i].id);
  }
  return out;
}

/** The innermost heading a row belongs to (the row itself if it is a heading), or null before the first heading. */
export function sectionOf(rows: readonly OutlineRow[], rowId: string): string | null {
  const index = rows.findIndex((r) => r.id === rowId);
  for (let i = index; i >= 0; i--) if (headingLevel(rows[i]) !== null) return rows[i].id;
  return null;
}

/** Headings with at least one row under them (the ones that can be collapsed). */
export const collapsibleHeadings = (rows: readonly OutlineRow[]): string[] =>
  outline(rows)
    .filter((e) => e.end > e.index + 1)
    .map((e) => e.id);

/**
 * Rows hidden because a heading above them is collapsed. A collapsed heading stays visible;
 * everything in its section (sub-headings and their sections included) is hidden.
 */
export function hiddenRows(rows: readonly OutlineRow[], collapsed: ReadonlySet<string>): Set<string> {
  const hidden = new Set<string>();
  if (collapsed.size === 0) return hidden;
  let hideAbove: number | null = null; // hiding rows until a heading of this level or higher
  for (const row of rows) {
    const level = headingLevel(row);
    if (hideAbove !== null && level !== null && level <= hideAbove) hideAbove = null;
    if (hideAbove !== null) {
      hidden.add(row.id);
      continue;
    }
    if (level !== null && collapsed.has(row.id)) hideAbove = level;
  }
  return hidden;
}

/** The collapsed headings that hide a row (outermost first); expanding them shows it. */
export function collapsedAbove(rows: readonly OutlineRow[], collapsed: ReadonlySet<string>, rowId: string): string[] {
  const index = rows.findIndex((r) => r.id === rowId);
  if (index < 0) return [];
  const out: string[] = [];
  let level = headingLevel(rows[index]) ?? Infinity;
  for (let i = index - 1; i >= 0; i--) {
    const l = headingLevel(rows[i]);
    if (l === null || l >= level) continue;
    level = l;
    if (collapsed.has(rows[i].id)) out.unshift(rows[i].id);
    if (l === 1) break;
  }
  return out;
}

// -- Moving rows with collapsed sections ------------------------------------------------------

export interface RankedOutlineRow extends OutlineRow {
  rank: string;
}

/** Rows to move together, in order, with their new ranks (strictly between the rows they land between). */
export interface BlockMove {
  ids: string[];
  ranks: string[];
}

/**
 * The rows that move when `id` is moved: a collapsed heading takes its hidden section with it
 * (as in Word's outline view); any other row moves alone. A row that is itself hidden moves alone.
 */
export function movingBlock(rows: readonly OutlineRow[], collapsed: ReadonlySet<string>, id: string): string[] {
  if (!collapsed.has(id) || hiddenRows(rows, collapsed).has(id)) return [id];
  return [id, ...sectionRows(rows, id)];
}

/**
 * Where the block lands when its rows go into `rest` (the rows without the block) at `slot`,
 * or null when that is where it already is.
 */
function landAt(rows: readonly RankedOutlineRow[], block: string[], slot: number): BlockMove | null {
  const ids = new Set(block);
  const rest = rows.filter((r) => !ids.has(r.id));
  const from = rows.findIndex((r) => r.id === block[0]);
  if (slot === from) return null;
  return { ids: block, ranks: ranksBetween(rest[slot - 1]?.rank ?? null, rest[slot]?.rank ?? null, block.length) };
}

/**
 * A collapsed heading at `index` (with rows hidden under it): the slot in `rest` after it, for a block led by
 * `head`. A heading of the same or a higher level goes after the whole section and stays in sight; anything
 * else lands just under the heading, at the start of its section (which the caller then opens).
 */
function slotAfter(rows: readonly RankedOutlineRow[], hidden: ReadonlySet<string>, index: number, head: OutlineRow, blockSize: number, blockFrom: number) {
  let end = index + 1;
  while (end < rows.length && hidden.has(rows[end].id)) end++;
  const level = headingLevel(rows[index]);
  const headLevel = headingLevel(head);
  const past = end > index + 1 && level !== null && headLevel !== null && headLevel <= level ? end : index + 1;
  return past > blockFrom ? past - blockSize : past; // as an index in the rows without the block
}

/**
 * Alt+Up / Alt+Down with sections collapsed. The rows move as a block (a collapsed heading with its
 * section), one visible row at a time: a collapsed section in the way is passed as one row. Moving
 * down onto a collapsed heading, a row that would end up inside its section goes just under the heading.
 * Null when the block can't move that way.
 */
export function planBlockMove(rows: readonly RankedOutlineRow[], collapsed: ReadonlySet<string>, id: string, direction: -1 | 1): BlockMove | null {
  const block = movingBlock(rows, collapsed, id);
  const from = rows.findIndex((r) => r.id === id);
  if (from < 0) return null;
  const hidden = collapsed.size ? hiddenRows(rows, collapsed) : new Set<string>();
  // A hidden row moves past its neighbours as they come (it is out of sight anyway).
  const visible = (i: number) => hidden.has(id) || !hidden.has(rows[i].id);
  if (direction < 0) {
    let p = from - 1;
    while (p >= 0 && !visible(p)) p--;
    return p < 0 ? null : landAt(rows, block, p);
  }
  let n = from + block.length;
  while (n < rows.length && !visible(n)) n++;
  if (n >= rows.length) return null;
  if (hidden.has(id)) return landAt(rows, block, n + 1 - block.length);
  return landAt(rows, block, slotAfter(rows, hidden, n, rows[from], block.length, from));
}

/** Dropping a dragged row (and the section it carries, when collapsed) before or after a target row. */
export function planBlockDrop(
  rows: readonly RankedOutlineRow[],
  collapsed: ReadonlySet<string>,
  dragId: string,
  targetId: string,
  place: "before" | "after"
): BlockMove | null {
  const block = movingBlock(rows, collapsed, dragId);
  if (block.includes(targetId)) return null;
  const from = rows.findIndex((r) => r.id === dragId);
  const target = rows.findIndex((r) => r.id === targetId);
  if (from < 0 || target < 0) return null;
  if (place === "before") return landAt(rows, block, target > from ? target - block.length : target);
  const hidden = collapsed.size ? hiddenRows(rows, collapsed) : new Set<string>();
  return landAt(rows, block, slotAfter(rows, hidden, target, rows[from], block.length, from));
}

// -- Limits ---------------------------------------------------------------------------------

export const MAX_LIMIT = 1_000_000;

/** Clean limits from a form: positive whole numbers only; null when nothing is left. */
export function normalizeLimits(input: { chars?: number | null; words?: number | null } | null | undefined): TextLimits | null {
  const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= MAX_LIMIT;
  const out: TextLimits = {};
  if (ok(input?.chars)) out.chars = input!.chars!;
  if (ok(input?.words)) out.words = input!.words!;
  return out.chars === undefined && out.words === undefined ? null : out;
}

/** A row's attributes with its limits replaced (or removed when null). */
export function withLimits(attrs: SegmentAttrs, limits: TextLimits | null | undefined): SegmentAttrs {
  const { limits: _old, ...rest } = attrs;
  return limits ? { ...rest, limits } : rest;
}
