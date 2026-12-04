import { describe, expect, it } from "vitest";
import { applyRank, planSplit, rankAfter, rankForDrop, rankForMove } from "./structure";
import { ranksBetween } from "./rank";
import { freshVariant, mergeVariants, splitVariants } from "./structure";
import { canRewriteRow, canSetLock, canSetWorkflow, canWriteLang, type DocumentPermissions } from "./permissions";

const ranks = ranksBetween(null, null, 4);
const segs = ["a", "b", "c", "d"].map((id, i) => ({ id, rank: ranks[i] }));
const order = (moved: string, rank: string) =>
  [...segs.filter((s) => s.id !== moved), { id: moved, rank }].sort((x, y) => (x.rank < y.rank ? -1 : 1)).map((s) => s.id).join("");

describe("planSplit", () => {
  const ctx = (all: string, before: string, after: string) => ({ segmentId: "s", all, before, after });

  it("cuts the caret's language at the caret and 1:1 languages at the paragraph", () => {
    const plan = planSplit({
      caretLang: "en",
      ctx: ctx("Hello world", "Hello", "world"),
      bodies: { en: "Hello world", si: "ආයුබෝවන්" },
    });
    expect(plan.en).toEqual(["Hello", "world"]);
    expect(plan.si).toEqual(["ආයුබෝවන්", ""]); // whole text stays in the first row
  });

  it("splits n:n languages at the same paragraph boundary", () => {
    const plan = planSplit({
      caretLang: "en",
      ctx: ctx("One\n\nTwo\n\nThree", "One\n\nTwo", "Three"),
      bodies: { en: "One\n\nTwo\n\nThree", si: "1\n\n2\n\n3" },
    });
    expect(plan.si).toEqual(["1\n\n2", "3"]);
  });

  it("keeps a mismatched language whole", () => {
    const plan = planSplit({
      caretLang: "en",
      ctx: ctx("One\n\nTwo", "One", "Two"),
      bodies: { en: "One\n\nTwo", si: "only one paragraph" },
    });
    expect(plan.si).toEqual(["only one paragraph", ""]);
  });

  it("moves other languages down when the caret is at the start of a row that has text", () => {
    const plan = planSplit({ caretLang: "en", ctx: ctx("Hello", "", "Hello"), bodies: { en: "Hello", si: "ආයු" } });
    expect(plan.en).toEqual(["", "Hello"]);
    expect(plan.si).toEqual(["", "ආයු"]);
  });

  it("leaves other languages in place when the caret's language is empty", () => {
    const plan = planSplit({ caretLang: "en", ctx: ctx("", "", ""), bodies: { en: "", si: "ආයු" } });
    expect(plan.si).toEqual(["ආයු", ""]);
  });
});

describe("ranks", () => {
  it("rankAfter lands between a segment and the next", () => {
    expect(order("x", rankAfter(segs, "b"))).toBe("abxcd");
  });

  it("rankAfter works for the last segment", () => {
    expect(rankAfter(segs, "d") > segs[3].rank).toBe(true);
  });

  it("rankForMove swaps neighbours and stops at the ends", () => {
    expect(order("c", rankForMove(segs, "c", -1)!)).toBe("acbd");
    expect(order("b", rankForMove(segs, "b", 1)!)).toBe("acbd");
    expect(rankForMove(segs, "a", -1)).toBeNull();
    expect(rankForMove(segs, "d", 1)).toBeNull();
  });

  it("rankForDrop places before/after a target and ignores no-ops", () => {
    expect(order("a", rankForDrop(segs, "a", "c", "before")!)).toBe("bacd");
    expect(order("a", rankForDrop(segs, "a", "c", "after")!)).toBe("bcad");
    expect(order("d", rankForDrop(segs, "d", "a", "before")!)).toBe("dabc");
    expect(rankForDrop(segs, "b", "a", "after")).toBeNull();
    expect(rankForDrop(segs, "b", "c", "before")).toBeNull();
    expect(rankForDrop(segs, "a", "a", "after")).toBeNull();
  });

  it("applyRank reorders the list and reports the new index", () => {
    const { segments, index } = applyRank(segs, "a", rankForDrop(segs, "a", "c", "after")!);
    expect(segments.map((s) => s.id).join("")).toBe("bcad");
    expect(index).toBe(2);
    expect(applyRank(segs, "zz", "x").index).toBe(-1);
  });
});

describe("splitVariants (mirrors split_segment)", () => {
  const v = freshVariant;

  it("keeps part 0 on the original variants and bumps revisions only for changed text", () => {
    const [a, b] = splitVariants(
      { si: v({ body: "one two", revision: 3 }), en: v({ body: "uno", revision: 2, basis: 3, workflow: "review" }) },
      [{ si: "one", en: "uno" }, { si: "two" }],
      "si"
    );
    expect(a.si).toMatchObject({ body: "one", revision: 4 });
    expect(a.en).toMatchObject({ body: "uno", revision: 2, basis: 4, workflow: "review" }); // in sync, re-based
    expect(b.si).toMatchObject({ body: "two", revision: 0, basis: null });
    expect(b.en).toMatchObject({ body: "", revision: 0, basis: null, workflow: "review" });
  });

  it("leaves stale translations stale and new parts without a basis", () => {
    const [a, b] = splitVariants(
      { si: v({ body: "x y", revision: 5 }), ta: v({ body: "p q", revision: 1, basis: 2 }) },
      [{ si: "x", ta: "p" }, { si: "y", ta: "q" }],
      "si"
    );
    expect(a.ta.basis).toBe(2);
    expect(b.ta.basis).toBeNull();
  });

  it("keeps omitted only where the part stays empty", () => {
    const [a, b] = splitVariants({ si: v({ body: "a b" }), en: v({ omitted: true }) }, [{ si: "a" }, { si: "b" }], "si");
    expect(a.en.omitted).toBe(true);
    expect(b.en.omitted).toBe(true);
  });
});

describe("mergeVariants (mirrors merge_segments)", () => {
  const v = freshVariant;

  it("joins non-empty bodies, keeps sync when every part was in sync", () => {
    const merged = mergeVariants(
      [
        { si: v({ body: "a", revision: 1 }), en: v({ body: "A", basis: 1, workflow: "approved" }) },
        { si: v({ body: "b" }), en: v({ body: "B", basis: 0, workflow: "review" }) },
      ],
      "si"
    );
    expect(merged.si).toMatchObject({ body: "a\n\nb", revision: 2 });
    expect(merged.en).toMatchObject({ body: "A\n\nB", revision: 1, basis: 2, workflow: "review" });
  });

  it("does not sync a translation that was stale in any part with source text", () => {
    const merged = mergeVariants(
      [{ si: v({ body: "a", revision: 1 }), en: v({ body: "A", basis: 1 }) }, { si: v({ body: "b", revision: 3 }), en: v({ body: "B", basis: 2 }) }],
      "si"
    );
    expect(merged.en.basis).toBe(1);
  });

  it("creates a missing variant on the survivor only when it gets text or is omitted everywhere", () => {
    const merged = mergeVariants([{ si: v({ body: "a" }) }, { si: v({ body: "b" }), ta: v({ body: "B" }), en: v({ body: "" }) }], "si");
    expect(merged.ta).toMatchObject({ body: "B", revision: 0, basis: null });
    expect(merged.en).toBeUndefined();
  });
});

describe("permissions", () => {
  const writer: DocumentPermissions = { role: "editor", writable: ["ta"] };
  const owner: DocumentPermissions = { role: "owner", writable: ["si", "ta", "en"] };
  const viewer: DocumentPermissions = { role: "viewer", writable: [] };

  it("lets writers write their languages and zxx only", () => {
    expect(canWriteLang(writer, "ta")).toBe(true);
    expect(canWriteLang(writer, "si")).toBe(false);
    expect(canWriteLang(writer, "zxx")).toBe(true);
    expect(canWriteLang(viewer, "zxx")).toBe(false);
  });

  it("needs every non-empty language to rewrite a row", () => {
    expect(canRewriteRow(writer, { ta: "x", si: "" })).toBe(true);
    expect(canRewriteRow(writer, { ta: "x", si: "y" })).toBe(false);
    expect(canRewriteRow(owner, { ta: "x", si: "y" })).toBe(true);
  });

  it("keeps approval and locks for owner/admin", () => {
    expect(canSetWorkflow(writer, "ta", "draft", "review")).toBe(true);
    expect(canSetWorkflow(writer, "ta", "review", "approved")).toBe(false);
    expect(canSetWorkflow(writer, "ta", "approved", "draft")).toBe(false);
    expect(canSetWorkflow(writer, "si", "draft", "review")).toBe(false);
    expect(canSetWorkflow(owner, "si", "draft", "approved")).toBe(true);
    expect(canSetLock(writer)).toBe(false);
    expect(canSetLock(owner)).toBe(true);
  });
});
