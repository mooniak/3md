import { describe, expect, it } from "vitest";
import { formatNumber, listLabel, listLevelIds, listNumbers, nextItemAttrs, planIndent, planListToggle, planNumbering, type ListRow } from "./lists";
import type { SegmentAttrs } from "./types";

const num = (id: string, depth = 0, more: SegmentAttrs = {}): ListRow => ({ id, kind: "list_item", attrs: { ordered: true, depth, ...more } });
const bul = (id: string, depth = 0, more: SegmentAttrs = {}): ListRow => ({ id, kind: "list_item", attrs: { ordered: false, depth, ...more } });
const par = (id: string): ListRow => ({ id, kind: "paragraph", attrs: {} });
const numbers = (rows: ListRow[]) => Object.fromEntries(listNumbers(rows));

describe("formatNumber", () => {
  it("writes decimals, letters and Roman numerals", () => {
    expect(formatNumber(4, "decimal", "en")).toBe("4");
    expect(formatNumber(1, "lower-alpha", "en")).toBe("a");
    expect(formatNumber(26, "lower-alpha", "en")).toBe("z");
    expect(formatNumber(27, "lower-alpha", "en")).toBe("aa");
    expect(formatNumber(28, "upper-alpha", "en")).toBe("AB");
    expect(formatNumber(14, "lower-roman", "en")).toBe("xiv");
    expect(formatNumber(1999, "upper-roman", "en")).toBe("MCMXCIX");
  });

  it("uses each language's own letters, or Latin ones when asked", () => {
    expect([1, 2, 3].map((n) => formatNumber(n, "lower-alpha", "si"))).toEqual(["අ", "ආ", "ඇ"]);
    expect([1, 2, 3].map((n) => formatNumber(n, "upper-alpha", "ta"))).toEqual(["அ", "ஆ", "இ"]);
    expect(formatNumber(13, "lower-alpha", "si")).toBe("අඅ");
    expect(formatNumber(2, "lower-alpha", "si-LK")).toBe("ආ");
    expect(formatNumber(2, "lower-alpha", "si", true)).toBe("b");
    expect(formatNumber(2, "upper-alpha", "ta", true)).toBe("B");
    // Digits and Roman numerals are the same everywhere.
    expect(formatNumber(3, "decimal", "si")).toBe("3");
    expect(formatNumber(3, "lower-roman", "ta")).toBe("iii");
  });

  it("falls back to decimals where a format has no symbol", () => {
    expect(formatNumber(0, "lower-alpha", "en")).toBe("0");
    expect(formatNumber(4000, "upper-roman", "en")).toBe("4000");
  });
});

describe("listLabel", () => {
  it("adds the delimiter and defaults by depth", () => {
    expect(listLabel(2, { ordered: true, depth: 0 }, "en")).toBe("2.");
    expect(listLabel(2, { ordered: true, depth: 1 }, "en")).toBe("b.");
    expect(listLabel(2, { ordered: true, depth: 2 }, "en")).toBe("ii.");
    expect(listLabel(2, { ordered: true, depth: 3 }, "en")).toBe("2.");
    expect(listLabel(2, { ordered: true, depth: 0, format: "lower-alpha", delim: "parens" }, "si")).toBe("(ආ)");
    expect(listLabel(4, { ordered: true, depth: 0, format: "upper-roman", delim: "paren" }, "en")).toBe("IV)");
  });
});

describe("listNumbers", () => {
  it("keeps a restart number in a range Word can open", () => {
    expect(numbers([num("a", 0, { start: 1e21 }), num("b", 0, { start: -5 }), num("c", 0, { start: 2.6 })])).toEqual({ a: 999_999_999, b: 0, c: 3 });
  });

  it("counts each level on its own", () => {
    expect(numbers([num("a"), num("a1", 1), num("a2", 1), num("b"), num("b1", 1)])).toEqual({ a: 1, a1: 1, a2: 2, b: 2, b1: 1 });
  });

  it("doesn't let bulleted sub-items restart the numbers above them", () => {
    expect(numbers([num("a"), bul("x", 1), num("b")])).toEqual({ a: 1, b: 2 });
  });

  it("restarts after a row that isn't a list item", () => {
    expect(numbers([num("a"), num("b"), par("p"), num("c")])).toEqual({ a: 1, b: 2, c: 1 });
  });

  it("restarts at a given number, or carries on from the list before", () => {
    expect(numbers([num("a"), num("b", 0, { start: 5 }), num("c")])).toEqual({ a: 1, b: 5, c: 6 });
    expect(numbers([num("a"), num("b"), par("p"), num("c", 0, { start: "continue" }), num("d")])).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  });
});

describe("listLevelIds", () => {
  it("finds the numbered items at the same level of the same list", () => {
    const rows = [num("a"), num("a1", 1), num("b"), bul("x"), num("b1", 1), par("p"), num("c")];
    expect(listLevelIds(rows, "b")).toEqual(["a", "b"]);
    expect(listLevelIds(rows, "a1")).toEqual(["a1", "b1"]);
    expect(listLevelIds(rows, "p")).toEqual([]);
  });
});

describe("planIndent", () => {
  it("indents at most one level deeper than the item above", () => {
    const rows = [num("a"), num("b"), num("c", 1)];
    expect(planIndent(rows, ["a"], 1)).toEqual([]);
    expect(planIndent(rows, ["b"], 1)).toEqual([{ id: "b", attrs: { ordered: true, depth: 1 } }]);
    expect(planIndent(rows, ["c"], 1)).toEqual([]);
  });

  it("indents a selection in order, so later items can follow earlier ones", () => {
    const rows = [num("a"), num("b"), num("c")];
    expect(planIndent(rows, ["b", "c"], 1).map((p) => [p.id, p.attrs.depth])).toEqual([
      ["b", 1],
      ["c", 1],
    ]);
  });

  it("outdents down to the top level, not past it", () => {
    const rows = [num("a"), num("b", 1)];
    expect(planIndent(rows, ["a", "b"], -1)).toEqual([{ id: "b", attrs: { ordered: true, depth: 0 } }]);
  });

  it("takes the style of the level it moves to", () => {
    const rows = [num("a", 0, { format: "upper-roman" }), bul("x", 1), num("b"), num("c", 0, { start: 7 })];
    expect(planIndent(rows, ["b"], 1)).toEqual([{ id: "b", attrs: { ordered: false, depth: 1 } }]);
    expect(planIndent([...rows.slice(0, 2), bul("y", 1)], ["y"], -1)).toEqual([{ id: "y", attrs: { ordered: true, depth: 0, format: "upper-roman" } }]);
    // A restart doesn't move with the item.
    expect(planIndent(rows, ["c"], 1)[0].attrs.start).toBeUndefined();
  });

  it("leaves rows that aren't list items alone", () => {
    expect(planIndent([num("a"), par("p")], ["p"], 1)).toEqual([]);
  });
});

describe("nextItemAttrs", () => {
  it("keeps the shape without the restart", () => {
    expect(nextItemAttrs({ ordered: true, depth: 1, format: "lower-alpha", start: 4 })).toEqual({ ordered: true, depth: 1, format: "lower-alpha" });
  });
});

describe("planListToggle", () => {
  it("makes rows list items, keeping their depth, and back to paragraphs when they all are", () => {
    const rows = [num("a"), bul("b", 1), par("p")];
    expect(planListToggle(rows, ["b", "p"], true)).toEqual([
      { id: "b", kind: "list_item", attrs: { ordered: true, depth: 1 } },
      { id: "p", kind: "list_item", attrs: { ordered: true, depth: 0 } },
    ]);
    expect(planListToggle([num("a"), num("b")], ["a", "b"], true)).toEqual([
      { id: "a", kind: "paragraph", attrs: {} },
      { id: "b", kind: "paragraph", attrs: {} },
    ]);
  });

  it("joins the numbering style of the list it becomes part of, and keeps limits", () => {
    const rows = [num("a", 0, { format: "upper-roman", delim: "paren" }), { id: "p", kind: "paragraph" as const, attrs: { limits: { chars: 9 } } }];
    expect(planListToggle(rows, ["p"], true)).toEqual([{ id: "p", kind: "list_item", attrs: { ordered: true, depth: 0, format: "upper-roman", delim: "paren", limits: { chars: 9 } } }]);
  });

  it("leaves code and raw rows alone", () => {
    expect(planListToggle([{ id: "c", kind: "code", attrs: {} }], ["c"], false)).toEqual([]);
  });
});

describe("planNumbering", () => {
  it("styles every numbered item at the level, and numbers rows that aren't yet", () => {
    const rows = [num("a"), num("a1", 1), num("b"), par("p")];
    expect(planNumbering(rows, ["b"], { format: "lower-alpha", delim: "parens" })).toEqual([
      { id: "a", kind: "list_item", attrs: { ordered: true, depth: 0, format: "lower-alpha", delim: "parens" } },
      { id: "b", kind: "list_item", attrs: { ordered: true, depth: 0, format: "lower-alpha", delim: "parens" } },
    ]);
    expect(planNumbering([par("p")], ["p"], { format: "upper-roman" })).toEqual([{ id: "p", kind: "list_item", attrs: { ordered: true, depth: 0, format: "upper-roman" } }]);
  });

  it("switches Latin letters on and off", () => {
    const rows = [num("a", 0, { format: "lower-alpha" })];
    expect(planNumbering(rows, ["a"], { latin: true })[0].attrs.latin).toBe(true);
    expect(planNumbering([num("a", 0, { format: "lower-alpha", latin: true })], ["a"], { latin: false })[0].attrs).toEqual({ ordered: true, depth: 0, format: "lower-alpha" });
  });
});
