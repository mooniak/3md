import { describe, expect, it } from "vitest";
import {
  alignmentShape,
  applyEdit,
  compareRanks,
  confirmSynced,
  getLanguageInfo,
  isValidLangCode,
  joinParagraphs,
  normalizeLangCode,
  paragraphCount,
  paragraphCounts,
  rankBetween,
  ranksBetween,
  sortByRank,
  splitAligned,
  syncState,
} from "./index";

describe("languages", () => {
  it("accepts lowercase BCP-47 tags only", () => {
    expect(isValidLangCode("si")).toBe(true);
    expect(isValidLangCode("pt-br")).toBe(true);
    expect(isValidLangCode("EN")).toBe(false);
    expect(isValidLangCode("sinhala")).toBe(false);
    expect(isValidLangCode("e")).toBe(false);
  });

  it("maps legacy prototype names and normalises case", () => {
    expect(normalizeLangCode("sinhala")).toBe("si");
    expect(normalizeLangCode("Tamil")).toBe("ta");
    expect(normalizeLangCode("pt_BR")).toBe("pt-br");
    expect(normalizeLangCode("not a language")).toBeNull();
  });

  it("knows names, scripts and direction", () => {
    expect(getLanguageInfo("si")).toMatchObject({ nativeName: "සිංහල", script: "Sinh", dir: "ltr" });
    expect(getLanguageInfo("dv").dir).toBe("rtl");
    expect(getLanguageInfo("fr").name).toBe("French");
  });
});

describe("rank", () => {
  it("generates ranks that sort between neighbours", () => {
    const a = rankBetween(null, null);
    const c = rankBetween(a, null);
    const b = rankBetween(a, c);
    expect([c, b, a].sort(compareRanks)).toEqual([a, b, c]);
  });

  it("spreads n ranks in order", () => {
    const ranks = ranksBetween(null, null, 5);
    expect([...ranks].sort(compareRanks)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(5);
  });

  it("sorts by code units, not locale", () => {
    const items = [{ rank: "a0" }, { rank: "Zz" }, { rank: "a1" }];
    expect(sortByRank(items).map((i) => i.rank)).toEqual(["Zz", "a0", "a1"]);
  });
});

describe("sync state", () => {
  const source = { body: "Hello", revision: 3 };
  const tr = (over: Partial<{ lang: string; body: string; omitted: boolean; basis: number | null }> = {}) => ({
    lang: "si",
    body: "හෙලෝ",
    omitted: false,
    basis: 3,
    ...over,
  });

  it("classifies variants", () => {
    expect(syncState(tr({ lang: "en" }), source, "en")).toBe("source");
    expect(syncState(tr({ lang: "zxx" }), undefined, "en")).toBe("mono");
    expect(syncState(undefined, source, "en")).toBe("missing");
    expect(syncState(tr({ body: "  " }), source, "en")).toBe("missing");
    expect(syncState(tr({ omitted: true }), source, "en")).toBe("omitted");
    expect(syncState(tr(), source, "en")).toBe("synced");
    expect(syncState(tr({ basis: 2 }), source, "en")).toBe("stale");
    expect(syncState(tr({ basis: null }), source, "en")).toBe("stale");
    expect(syncState(tr({ basis: null }), { body: "", revision: 0 }, "en")).toBe("synced");
  });

  it("becomes stale when the source is edited, and synced when confirmed", () => {
    let src = { lang: "en", body: "Hello", revision: 1, basis: null as number | null };
    let si = { lang: "si", body: "", revision: 0, basis: null as number | null, omitted: false };

    si = applyEdit(si, "හෙලෝ", "en", src.revision);
    expect(si).toMatchObject({ revision: 1, basis: 1 });
    expect(syncState(si, src, "en")).toBe("synced");

    src = applyEdit(src, "Hello!", "en", null);
    expect(src).toMatchObject({ revision: 2, basis: null });
    expect(syncState(si, src, "en")).toBe("stale");

    si = confirmSynced(si, src.revision);
    expect(syncState(si, src, "en")).toBe("synced");
  });

  it("does not bump the revision when the text is unchanged", () => {
    const v = { lang: "si", body: "x", revision: 4, basis: 2 };
    expect(applyEdit(v, "x", "en", 9)).toBe(v);
  });
});

describe("paragraph alignment", () => {
  const vs = (si: string, en: string, ta = "") => ({ si: { body: si }, ta: { body: ta }, en: { body: en } });

  it("counts paragraphs, ignoring empty and omitted languages", () => {
    expect(paragraphCount("a\n\n  \n\nb\nstill b")).toBe(2);
    expect(paragraphCounts({ si: { body: "a\n\nb" }, ta: { body: "" }, en: { body: "x", omitted: true } })).toEqual({ si: 2 });
  });

  it("classifies the shape of a segment", () => {
    expect(alignmentShape(vs("a", "b"))).toEqual({ type: "one-to-one" });
    expect(alignmentShape(vs("a\n\nb", "c\n\nd"))).toEqual({ type: "splittable", count: 2 });
    expect(alignmentShape(vs("a\n\nb\n\nc", "d\n\ne"))).toEqual({ type: "grouped", counts: { si: 3, en: 2 } });
  });

  it("splits equal counts into aligned rows and refuses uneven ones", () => {
    expect(splitAligned(vs("a\n\nb", "c\n\nd"))).toEqual([
      { si: "a", ta: "", en: "c" },
      { si: "b", ta: "", en: "d" },
    ]);
    expect(splitAligned(vs("a\n\nb\n\nc", "d\n\ne"))).toBeNull();
    expect(joinParagraphs(["a", "b"])).toBe("a\n\nb");
  });
});
