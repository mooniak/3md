/**
 * Segment ordering with fractional indices.
 *
 * Moving or inserting a segment changes exactly one rank, so reorders are a
 * single write and can never be half-applied.
 *
 * Ranks must be compared by code units, never with localeCompare. In Postgres,
 * the column must be `text COLLATE "C"`.
 */

import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/** A rank strictly between `before` and `after` (either may be null for open ends). */
export function rankBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

/** `n` evenly spread, ascending ranks strictly between `before` and `after`. */
export function ranksBetween(before: string | null, after: string | null, n: number): string[] {
  return generateNKeysBetween(before, after, n);
}

/** Comparator for sorting by rank (code-unit order). */
export function compareRanks(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sort items by their `rank` property, returning a new array. */
export function sortByRank<T extends { rank: string }>(items: readonly T[]): T[] {
  return [...items].sort((x, y) => compareRanks(x.rank, y.rank));
}
