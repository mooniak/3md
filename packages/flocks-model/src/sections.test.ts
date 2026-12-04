import { describe, expect, it } from "vitest";
import { ranksBetween } from "./rank";
import {
  collapsedAbove,
  collapsibleHeadings,
  hiddenRows,
  movingBlock,
  normalizeLimits,
  outline,
  planBlockDrop,
  planBlockMove,
  sectionOf,
  sectionRows,
  withLimits,
  type BlockMove,
  type OutlineRow,
  type RankedOutlineRow,
} from "./sections";

const h = (id: string, level?: number): OutlineRow => ({ id, kind: "heading", attrs: level ? { level } : {} });
const p = (id: string): OutlineRow => ({ id, kind: "paragraph", attrs: {} });

// intro, H1 a [p1, H2 b [p2, p3], H2 c [p4]], H1 d [p5]
const ROWS = [p("intro"), h("a", 1), p("p1"), h("b", 2), p("p2"), p("p3"), h("c", 2), p("p4"), h("d", 1), p("p5")];

describe("sections", () => {
  it("lists headings with the extent of their sections", () => {
    expect(outline(ROWS)).toEqual([
      { id: "a", level: 1, index: 1, end: 8 },
      { id: "b", level: 2, index: 3, end: 6 },
      { id: "c", level: 2, index: 6, end: 8 },
      { id: "d", level: 1, index: 8, end: 10 },
    ]);
  });

  it("a section is everything up to the next heading of the same or a higher level", () => {
    expect(sectionRows(ROWS, "a")).toEqual(["p1", "b", "p2", "p3", "c", "p4"]);
    expect(sectionRows(ROWS, "b")).toEqual(["p2", "p3"]);
    expect(sectionRows(ROWS, "d")).toEqual(["p5"]);
    expect(sectionRows(ROWS, "p1")).toEqual([]);
  });

  it("a heading without a level counts as level 1", () => {
    expect(sectionRows([h("x"), p("1"), h("y", 2), p("2"), h("z"), p("3")], "x")).toEqual(["1", "y", "2"]);
  });

  it("finds the innermost section of a row", () => {
    expect(sectionOf(ROWS, "p3")).toBe("b");
    expect(sectionOf(ROWS, "c")).toBe("c");
    expect(sectionOf(ROWS, "intro")).toBeNull();
  });

  it("collapsing hides the section, nested headings included, and keeps the heading", () => {
    expect([...hiddenRows(ROWS, new Set(["b"]))]).toEqual(["p2", "p3"]);
    expect([...hiddenRows(ROWS, new Set(["a"]))]).toEqual(["p1", "b", "p2", "p3", "c", "p4"]);
    expect([...hiddenRows(ROWS, new Set(["a", "b", "d"]))]).toEqual(["p1", "b", "p2", "p3", "c", "p4", "p5"]);
    expect(hiddenRows(ROWS, new Set(["p1"])).size).toBe(0);
    expect(hiddenRows(ROWS, new Set()).size).toBe(0);
  });

  it("says which collapsed headings hide a row", () => {
    expect(collapsedAbove(ROWS, new Set(["a", "b"]), "p2")).toEqual(["a", "b"]);
    expect(collapsedAbove(ROWS, new Set(["b"]), "p4")).toEqual([]);
    expect(collapsedAbove(ROWS, new Set(["a"]), "c")).toEqual(["a"]);
    expect(collapsedAbove(ROWS, new Set(["c"]), "c")).toEqual([]);
  });

  it("only headings with rows under them can be collapsed", () => {
    expect(collapsibleHeadings(ROWS)).toEqual(["a", "b", "c", "d"]);
    expect(collapsibleHeadings([h("x", 1), h("y", 1), p("1"), h("z", 2)])).toEqual(["y"]);
  });
});

describe("moving rows with collapsed sections", () => {
  const ranked = (rows: OutlineRow[]): RankedOutlineRow[] => {
    const ranks = ranksBetween(null, null, rows.length);
    return rows.map((r, i) => ({ ...r, rank: ranks[i] }));
  };
  const R = ranked(ROWS);
  /** The row order after a planned move. */
  const after = (plan: BlockMove | null) => {
    expect(plan).not.toBeNull();
    const rank = new Map(R.map((r) => [r.id, r.rank]));
    plan!.ids.forEach((id, i) => rank.set(id, plan!.ranks[i]));
    return [...rank].sort((x, y) => (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)).map(([id]) => id);
  };

  it("a collapsed heading carries its section; other rows move alone", () => {
    expect(movingBlock(ROWS, new Set(["b"]), "b")).toEqual(["b", "p2", "p3"]);
    expect(movingBlock(ROWS, new Set(), "b")).toEqual(["b"]);
    expect(movingBlock(ROWS, new Set(["b"]), "p1")).toEqual(["p1"]);
    // A collapsed heading inside a collapsed section is hidden itself: it moves alone.
    expect(movingBlock(ROWS, new Set(["a", "b"]), "b")).toEqual(["b"]);
  });

  it("without collapsed sections, moves one row one place", () => {
    expect(after(planBlockMove(R, new Set(), "p2", -1))).toEqual(["intro", "a", "p1", "p2", "b", "p3", "c", "p4", "d", "p5"]);
    expect(after(planBlockMove(R, new Set(), "p2", 1))).toEqual(["intro", "a", "p1", "b", "p3", "p2", "c", "p4", "d", "p5"]);
    expect(planBlockMove(R, new Set(), "intro", -1)).toBeNull();
    expect(planBlockMove(R, new Set(), "p5", 1)).toBeNull();
  });

  it("Alt+Down on a collapsed heading swaps its section with the next one", () => {
    expect(after(planBlockMove(R, new Set(["b", "c"]), "b", 1))).toEqual(["intro", "a", "p1", "c", "p4", "b", "p2", "p3", "d", "p5"]);
    // The next heading is expanded: the section goes after that heading only.
    expect(after(planBlockMove(R, new Set(["b"]), "b", 1))).toEqual(["intro", "a", "p1", "c", "b", "p2", "p3", "p4", "d", "p5"]);
  });

  it("Alt+Up on a collapsed heading passes a collapsed section above it as one row", () => {
    expect(after(planBlockMove(R, new Set(["b", "c"]), "c", -1))).toEqual(["intro", "a", "p1", "c", "p4", "b", "p2", "p3", "d", "p5"]);
    expect(after(planBlockMove(R, new Set(["a", "d"]), "d", -1))).toEqual(["intro", "d", "p5", "a", "p1", "b", "p2", "p3", "c", "p4"]);
    expect(planBlockMove(R, new Set(["a"]), "intro", -1)).toBeNull();
  });

  it("a row moving down onto a collapsed heading goes just under it, not past its section", () => {
    expect(after(planBlockMove(R, new Set(["b"]), "p1", 1))).toEqual(["intro", "a", "b", "p1", "p2", "p3", "c", "p4", "d", "p5"]);
    // A deeper heading also lands inside (it would be hidden after the section anyway).
    expect(after(planBlockMove(R, new Set(["a"]), "intro", 1))).toEqual(["a", "intro", "p1", "b", "p2", "p3", "c", "p4", "d", "p5"]);
  });

  it("the last collapsed section can't move further down", () => {
    expect(planBlockMove(R, new Set(["d"]), "d", 1)).toBeNull();
    expect(planBlockMove(R, new Set(["a", "d"]), "a", 1)).not.toBeNull();
  });

  it("drops a collapsed section before or after another row", () => {
    expect(after(planBlockDrop(R, new Set(["b"]), "b", "intro", "before"))).toEqual(["b", "p2", "p3", "intro", "a", "p1", "c", "p4", "d", "p5"]);
    expect(after(planBlockDrop(R, new Set(["b"]), "b", "p5", "after"))).toEqual(["intro", "a", "p1", "c", "p4", "d", "p5", "b", "p2", "p3"]);
    // After a collapsed heading of the same level: past its section.
    expect(after(planBlockDrop(R, new Set(["b", "c"]), "b", "c", "after"))).toEqual(["intro", "a", "p1", "c", "p4", "b", "p2", "p3", "d", "p5"]);
    // Onto itself or its own section: nothing.
    expect(planBlockDrop(R, new Set(["b"]), "b", "p2", "after")).toBeNull();
    expect(planBlockDrop(R, new Set(["b"]), "b", "p1", "after")).toBeNull();
    expect(planBlockDrop(R, new Set(["b"]), "b", "c", "before")).toBeNull();
  });

  it("a paragraph dropped after a collapsed heading goes just under it", () => {
    expect(after(planBlockDrop(R, new Set(["c"]), "p1", "c", "after"))).toEqual(["intro", "a", "b", "p2", "p3", "c", "p1", "p4", "d", "p5"]);
    expect(after(planBlockDrop(R, new Set(), "p1", "c", "after"))).toEqual(["intro", "a", "b", "p2", "p3", "c", "p1", "p4", "d", "p5"]);
  });
});

describe("limits", () => {
  it("keeps positive whole numbers only", () => {
    expect(normalizeLimits({ chars: 120, words: 0 })).toEqual({ chars: 120 });
    expect(normalizeLimits({ chars: -1, words: 2.5 })).toBeNull();
    expect(normalizeLimits({ words: 30 })).toEqual({ words: 30 });
    expect(normalizeLimits(null)).toBeNull();
  });

  it("replaces or removes the limits of a row's attributes", () => {
    expect(withLimits({ level: 2 }, { chars: 10 })).toEqual({ level: 2, limits: { chars: 10 } });
    expect(withLimits({ level: 2, limits: { chars: 10 } }, null)).toEqual({ level: 2 });
  });
});
