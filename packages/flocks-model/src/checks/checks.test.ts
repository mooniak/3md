import { describe, expect, it } from "vitest";
import {
  checkSegment,
  countWords,
  countWordsByWhitespace,
  extractNumbers,
  parseBody,
  runDocumentChecks,
  textStats,
  variantStats,
  type CheckVariant,
  type SegmentCheckInput,
} from "./index";

const LANGS = ["si", "ta", "en"];

function check(variants: SegmentCheckInput["variants"], extra: Partial<SegmentCheckInput> = {}) {
  return checkSegment({ kind: "paragraph", langs: LANGS, sourceLang: "si", variants, ...extra });
}
const only = (ruleId: string, issues: ReturnType<typeof check>) => issues.filter((i) => i.ruleId === ruleId);

describe("extractNumbers", () => {
  const values = (t: string) => extractNumbers(t).map((n) => n.value);

  it("reads Western thousands separators as one number", () => {
    expect(values("It costs 1,000 rupees")).toEqual([1000]);
    expect(values("12,345,678 people")).toEqual([12345678]);
  });

  it("reads South Asian grouping as one number", () => {
    expect(values("1,00,000 rupees")).toEqual([100000]);
    expect(values("12,34,567")).toEqual([1234567]);
  });

  it("keeps decimal points", () => {
    expect(values("3.14 and 1,000.50")).toEqual([3.14, 1000.5]);
    expect(values("The code is 1234.")).toEqual([1234]);
  });

  it("treats a comma that isn't a group separator as a list separator", () => {
    expect(values("10,20")).toEqual([10, 20]);
    expect(values("1, 5, and 10")).toEqual([1, 5, 10]);
  });

  it("reads Sinhala and Tamil digits", () => {
    expect(values("෧෦ සහ ෨,෦෦෦")).toEqual([10, 2000]);
    expect(values("௧௦ மற்றும் ௧,௦௦,௦௦௦")).toEqual([10, 100000]);
  });
});

describe("matching-numbers fixes", () => {
  it("'1,000' matches '1000' and '1,00,000' matches '100,000'", () => {
    const issues = check({ si: "රු. 1,00,000 සහ 1,000", ta: "ரூ. 100,000 மற்றும் 1000", en: "Rs. 100000 and 1,000" });
    expect(only("matching-numbers", issues)).toEqual([]);
  });

  it("'1,000' no longer matches '1'", () => {
    const issues = check({ si: "1,000 ක්", en: "1 item" }, { langs: ["si", "en"] });
    expect(only("matching-numbers", issues)).toHaveLength(1);
    expect(only("matching-numbers", issues)[0].severity).toBe("error");
  });

  it("Sinhala digits match Western digits", () => {
    expect(only("matching-numbers", check({ si: "෧෦ ක්", ta: "10 பேர்", en: "10 people" }))).toEqual([]);
  });

  it("ignores digits inside URLs and emails", () => {
    const issues = check({
      si: "බලන්න https://example.com/page2 හෝ info2@example.com",
      ta: "பார்க்க https://example.com/page2",
      en: "See [the page](https://example.com/page2)",
    });
    expect(only("matching-numbers", issues)).toEqual([]);
  });
});

describe("matching-urls and matching-emails on CommonMark", () => {
  it("link hrefs count as URLs and match bare URLs", () => {
    const issues = check({ si: "[අඩවිය](https://a.lk/)", ta: "https://a.lk தளம்", en: "Visit https://a.lk." });
    expect(only("matching-urls", issues)).toEqual([]);
  });

  it("flags a different link target", () => {
    const issues = check({ si: "[අඩවිය](https://a.lk)", ta: "[தளம்](https://a.lk)", en: "[site](https://b.lk)" });
    const urls = only("matching-urls", issues);
    expect(urls).toHaveLength(1);
    expect(urls[0].langs).toEqual(["si", "en"]);
    expect(urls[0].details).toContain("missing: https://a.lk");
  });

  it("ignores semantic links (term:, align:)", () => {
    const issues = check({ si: "[බාවා](term:bawa)", ta: "பாவா", en: "[Bawa](term:bawa) [here](align:a1)" });
    expect(only("matching-urls", issues)).toEqual([]);
  });

  it("mailto links and autolinks count as emails", () => {
    const issues = check({ si: "[අමතන්න](mailto:Info@Example.com)", ta: "<info@example.com>", en: "Write to info@example.com." });
    expect(only("matching-emails", issues)).toEqual([]);
    expect(only("matching-urls", issues)).toEqual([]);
  });
});

describe("reference language", () => {
  it("is the source language when it is written", () => {
    const issues = check({ si: "අගය 5", ta: "மதிப்பு 5", en: "Value 6" }, { sourceLang: "si" });
    expect(only("matching-numbers", issues)[0].langs).toEqual(["si", "en"]);
  });

  it("is the source language even when it isn't the first column", () => {
    const issues = check({ si: "අගය 5", ta: "மதிப்பு 6", en: "Value 6" }, { sourceLang: "en" });
    const numbers = only("matching-numbers", issues);
    expect(numbers).toHaveLength(1);
    expect(numbers[0].langs).toEqual(["en", "si"]);
  });

  it("falls back to the first written language in column order", () => {
    const issues = check({ si: "", ta: "மதிப்பு 5", en: "Value 6" }, { sourceLang: "si" });
    expect(only("matching-numbers", issues)[0].langs).toEqual(["ta", "en"]);
  });
});

describe("zxx and omitted variants", () => {
  it("a mono segment (zxx variant) produces no issues", () => {
    expect(check({ zxx: "1234 https://x.lk" }, { kind: "code" })).toEqual([]);
  });

  it("omitted variants are not missing and are not compared", () => {
    const issues = check({ si: "අගය 5", ta: { body: "", omitted: true }, en: "Value 5" });
    expect(issues).toEqual([]);
  });

  it("empty variants are reported missing", () => {
    const issues = check({ si: "අගය 5", ta: "", en: "Value 5" });
    expect(only("content-presence", issues)).toMatchObject([{ langs: ["ta"], severity: "error" }]);
  });
});

describe("grouped and splittable rows", () => {
  it("grouped rows skip paragraph-count and formatting-structure", () => {
    const issues = check({ si: "**එක**\n\nදෙක", ta: "ஒன்று இரண்டு", en: "One\n\n*two*\n\nthree" });
    expect(only("matching-paragraph-count", issues)).toEqual([]);
    expect(only("matching-formatting-structure", issues)).toEqual([]);
  });

  it("splittable rows get an info suggestion and per-paragraph formatting checks", () => {
    const issues = check({ si: "එක\n\n**දෙක**", ta: "ஒன்று\n\n**இரண்டு**", en: "One\n\n*two*" });
    expect(only("matching-paragraph-count", issues)).toMatchObject([
      { severity: "info", suggestion: "Split into 2 aligned rows" },
    ]);
    const fmt = only("matching-formatting-structure", issues);
    expect(fmt).toHaveLength(1);
    expect(fmt[0].langs).toEqual(["si", "en"]);
    expect(fmt[0].details).toContain("Sinhala has bold formatting at position 1 in paragraph 2, but English has italic");
  });

  it("the split suggestion is only for paragraph segments", () => {
    const issues = check({ si: "එක\n\nදෙක", ta: "ஒன்று\n\nஇரண்டு", en: "One\n\ntwo" }, { kind: "raw" });
    expect(only("matching-paragraph-count", issues)).toEqual([]);
  });

  it("sub/superscript count as formatting", () => {
    const issues = check({ si: "H<sub>2</sub>O", ta: "H<sub>2</sub>O", en: "H2O" });
    expect(only("matching-formatting-structure", issues)).toHaveLength(1);
    expect(parseBody("H<sub>2</sub>O").text).toBe("H2O");
  });
});

describe("engine", () => {
  it("keeps each finding's own severity", () => {
    const a = only("matching-numbers", check({ si: "5", ta: "5", en: "5 and 6" }));
    const b = only("matching-numbers", check({ si: "5", ta: "5", en: "6" }));
    expect(a[0].severity).toBe("warning");
    expect(b[0].severity).toBe("error");
  });

  it("can disable a rule", () => {
    const issues = checkSegment(
      { kind: "paragraph", langs: LANGS, sourceLang: "si", variants: { si: "5", ta: "", en: "6" } },
      { rules: { "content-presence": { enabled: false } } }
    );
    expect(issues.map((i) => i.ruleId)).toEqual(["matching-numbers"]);
  });

  it("can override a rule's severity", () => {
    const issues = checkSegment(
      { kind: "paragraph", langs: LANGS, sourceLang: "si", variants: { si: "5", ta: "", en: "6" } },
      { rules: { "content-presence": { severity: "info" } } }
    );
    expect(only("content-presence", issues)[0].severity).toBe("info");
    expect(only("matching-numbers", issues)[0].severity).toBe("error");
  });
});

describe("length-limit", () => {
  it("errors when a language is over the character limit; markup doesn't count", () => {
    const issues = check(
      { si: "**අ**ආ", ta: "அஆஇஈ", en: "[abc](https://example.com/very/long)" },
      { attrs: { limits: { chars: 3 } } }
    );
    const over = only("length-limit", issues);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ severity: "error", langs: ["ta"], details: "4 / 3 characters" });
  });

  it("errors when a language is over the word limit (Sinhala)", () => {
    const issues = check(
      { si: "ශ්‍රී ලංකාව සුන්දර රටකි", ta: "இலங்கை அழகானது", en: "Sri Lanka" },
      { attrs: { limits: { words: 3 } } }
    );
    expect(only("length-limit", issues)).toMatchObject([{ langs: ["si"], details: "4 / 3 words" }]);
  });

  it("ignores missing or invalid limits", () => {
    expect(only("length-limit", check({ si: "ab", ta: "ab", en: "ab" }, { attrs: {} }))).toEqual([]);
    expect(
      only("length-limit", check({ si: "ab", ta: "ab", en: "ab" }, { attrs: { limits: { chars: 0, words: -1 } } }))
    ).toEqual([]);
  });
});

describe("stale-translation", () => {
  const source: CheckVariant = { body: "අගය", revision: 3, basis: null };

  it("warns when the source changed since the translation was written", () => {
    const issues = check({ si: source, ta: { body: "மதிப்பு", revision: 1, basis: 2 }, en: { body: "Value", revision: 1, basis: 3 } });
    expect(only("stale-translation", issues)).toMatchObject([{ severity: "warning", langs: ["si", "ta"] }]);
  });

  it("info when a translation was never checked against the source", () => {
    const issues = check({ si: source, ta: { body: "மதிப்பு", revision: 0, basis: null }, en: { body: "Value", revision: 0, basis: 3 } });
    expect(only("stale-translation", issues)).toMatchObject([{ severity: "info", langs: ["si", "ta"] }]);
  });

  it("is silent without revision data, and for missing translations", () => {
    expect(only("stale-translation", check({ si: "අගය", ta: "மதிப்பு", en: "Value" }))).toEqual([]);
    expect(only("stale-translation", check({ si: source, ta: { body: "", revision: 0, basis: null }, en: "Value" }))).toEqual([]);
  });
});

describe("text stats", () => {
  it("separates paragraphs (the old join-without-space bug)", () => {
    expect(textStats("one\n\ntwo")).toEqual({ characters: 6, words: 2, paragraphs: 2 });
  });

  it("counts plain text, not markup", () => {
    expect(textStats("**Hello** [world](https://example.com)")).toEqual({ characters: 11, words: 2, paragraphs: 1 });
  });

  it("counts Sinhala and Tamil words", () => {
    expect(textStats("ශ්‍රී ලංකාව සුන්දර රටකි.", "paragraph", "si").words).toBe(4);
    expect(textStats("மேலும் தகவலுக்கு பார்வையிடவும்.", "paragraph", "ta").words).toBe(3);
    expect(countWords("")).toBe(0);
  });

  it("whitespace fallback ignores punctuation-only runs", () => {
    expect(countWordsByWhitespace("ශ්‍රී ලංකාව — සුන්දර")).toBe(3);
  });

  it("code segments are literal", () => {
    expect(textStats("**x**", "code").characters).toBe(5);
  });

  it("per-variant stats; omitted counts as empty", () => {
    const stats = variantStats({ si: "අ ආ", ta: { body: "x", omitted: true } });
    expect(stats.si.words).toBe(2);
    expect(stats.ta).toEqual({ characters: 0, words: 0, paragraphs: 0 });
  });
});

describe("runDocumentChecks", () => {
  it("returns issues keyed by segment, with counts per language and rule", () => {
    const result = runDocumentChecks({
      langs: LANGS,
      sourceLang: "si",
      segments: [
        { id: "a", kind: "paragraph", variants: { si: "5", ta: "5", en: "5" } },
        { id: "b", kind: "paragraph", variants: { si: "5", ta: "", en: "6" } },
        { id: "c", kind: "heading", attrs: { level: 1, limits: { chars: 2 } }, variants: { si: "abc", ta: "ab", en: "ab" } },
      ],
    });
    expect(Object.keys(result.bySegment)).toEqual(["b", "c"]);
    expect(result.bySegment.b.map((i) => i.ruleId)).toEqual(["content-presence", "matching-numbers"]);
    expect(result.counts.total).toEqual({ error: 3, warning: 0, info: 0, total: 3 });
    expect(result.counts.byRule["length-limit"]).toEqual({ error: 1, warning: 0, info: 0, total: 1 });
    expect(result.counts.byLang).toEqual({
      si: { error: 2, warning: 0, info: 0, total: 2 },
      ta: { error: 1, warning: 0, info: 0, total: 1 },
      en: { error: 1, warning: 0, info: 0, total: 1 },
    });
  });
});
