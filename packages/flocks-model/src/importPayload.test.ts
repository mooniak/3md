import { describe, expect, it } from "vitest";
import { buildInsertSegments, chunk } from "./importPayload";
import type { TrimdDocument, TrimdVariant } from "./trimd/types";

const v = (body: string, extra: Partial<TrimdVariant> = {}): TrimdVariant => ({
  body, omitted: false, workflow: "draft", stale: false, origin: "human", ...extra,
});

const doc = (segments: TrimdDocument["segments"]): TrimdDocument => ({
  version: "0.2", langs: ["si", "ta", "en"], sourceLang: "si", title: {}, meta: {}, segments,
});

describe("buildInsertSegments", () => {
  const segments: TrimdDocument["segments"] = [
    { id: "a", kind: "heading", attrs: { level: 2 }, extra: {},
      variants: { si: v("H"), ta: v(""), en: v("", { omitted: true }) } },
    { id: "b", kind: "paragraph", attrs: {}, extra: {},
      variants: { si: v("one"), ta: v("ekak", { workflow: "approved" }), en: v("") } },
    { id: "c", kind: "code", attrs: {}, extra: {}, variants: { zxx: v("1 + 1") } },
  ];

  it("gives strictly ascending, unique ranks in input order", () => {
    const ranks = buildInsertSegments(doc(segments)).map((s) => s.rank);
    expect(new Set(ranks).size).toBe(3);
    expect([...ranks].sort()).toEqual(ranks);
  });

  it("marks only non-empty translations as in sync", () => {
    const [heading, para] = buildInsertSegments(doc(segments));
    expect(heading.variants.si.basis).toBeUndefined(); // source
    expect(heading.variants.ta.basis).toBeUndefined(); // empty
    expect(heading.variants.en.basis).toBeUndefined(); // omitted
    expect(para.variants.ta.basis).toBe(0);
    expect(para.variants.en.basis).toBeUndefined();
  });

  it("leaves translations flagged stale without a basis", () => {
    const [stale] = buildInsertSegments(doc([
      { id: "s", kind: "paragraph", attrs: {}, extra: {},
        variants: { si: v("new"), ta: v("old", { stale: true }), en: v("current") } },
    ]));
    expect(stale.variants.ta.basis).toBeUndefined();
    expect(stale.variants.en.basis).toBe(0);
  });

  it("never gives a mono segment a basis", () => {
    expect(buildInsertSegments(doc(segments))[2].variants.zxx.basis).toBeUndefined();
  });

  it("carries kind, attrs, workflow, omitted and origin through", () => {
    const [heading, para] = buildInsertSegments(doc(segments));
    expect(heading.kind).toBe("heading");
    expect(heading.attrs).toEqual({ level: 2 });
    expect(heading.variants.en.omitted).toBe(true);
    expect(para.variants.ta.workflow).toBe("approved");
    expect(para.variants.si.origin).toBe("human");
  });

  it("returns [] for an empty document", () => {
    expect(buildInsertSegments(doc([]))).toEqual([]);
  });
});

describe("chunk", () => {
  it("splits into batches and keeps the remainder", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
