import { describe, expect, it } from "vitest";
import {
  parse3md,
  serialize3md,
  validate3md,
  type TrimdDocument,
  type TrimdSegment,
  type TrimdVariant,
} from "./index";

import blockSeparator from "./__fixtures__/block-separator.3md?raw";
import colombo from "./__fixtures__/colombo.3md?raw";
import simpleInline from "./__fixtures__/simple-inline.3md?raw";

const fixtures: Record<string, string> = {
  "colombo.3md": colombo,
  "block-separator.3md": blockSeparator,
  "simple-inline.3md": simpleInline,
};
const fixture = (name: string) => fixtures[name];

const ids = () => {
  let n = 0;
  return () => `g${n++}`;
};

const v = (body: string, over: Partial<TrimdVariant> = {}): TrimdVariant => ({
  body,
  omitted: false,
  workflow: "draft",
  stale: false,
  origin: "human",
  ...over,
});

const seg = (
  id: string,
  kind: TrimdSegment["kind"],
  variants: Record<string, TrimdVariant>,
  attrs: TrimdSegment["attrs"] = {},
  extra: Record<string, string> = {}
): TrimdSegment => ({ id, kind, attrs, variants, extra });

/** Body text of each variant, keyed by language. */
const bodies = (s: TrimdSegment) =>
  Object.fromEntries(Object.entries(s.variants).map(([l, x]) => [l, x.omitted ? "{{empty}}" : x.body]));

describe("parse3md: v0.1 files", () => {
  it("parses the colombo example", () => {
    const { document, issues } = parse3md(fixture("colombo.3md"), { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document.version).toBe("0.1");
    expect(document.langs).toEqual(["si", "ta", "en"]);
    expect(document.sourceLang).toBe("si");

    const [h1, h2, intro] = document.segments;
    expect(h1).toMatchObject({ kind: "heading", attrs: { level: 1 } });
    expect(bodies(h1)).toEqual({ si: "කොළඹ නගරය", ta: "கொழும்பு நகரம்", en: "Colombo City" });
    expect(h2).toMatchObject({ kind: "heading", attrs: { level: 2 } });
    expect(h2.variants.en.body).toBe("Introduction");

    expect(intro.kind).toBe("paragraph");
    expect(intro.variants.en.body.split("\n")).toHaveLength(3);
    expect(intro.variants.en.body).toMatch(/^Colombo is the commercial capital of Sri Lanka/);

    // Block-form ordered list → one segment per item; inline bullet list → one per line.
    const ordered = document.segments.filter((s) => s.kind === "list_item" && s.attrs.ordered);
    const bullets = document.segments.filter((s) => s.kind === "list_item" && !s.attrs.ordered);
    expect(ordered.map((s) => s.variants.en.body)).toEqual([
      "**Hopper** - Popular rice pancake for breakfast",
      "**Kottu** - Chopped roti with spiced vegetables and meat",
      "**Lamprais** - Burgher-Dutch fusion, cooked in banana leaf",
    ]);
    expect(bullets).toHaveLength(4);
    expect(bullets[0].variants.ta.body).toBe("**பேருந்துகள்** - மலிவான ஆனால் நெரிசலானவை");

    // Every segment is aligned across all three languages; nothing is mono.
    expect(document.segments.every((s) => Object.keys(s.variants).join() === "si,ta,en")).toBe(true);
    expect(document.segments).toHaveLength(34);
  });

  it("round-trips the colombo example through v0.2", () => {
    const first = parse3md(fixture("colombo.3md"), { idFactory: ids() }).document;
    const text = serialize3md(first);
    const second = parse3md(text).document;
    expect(second).toEqual({ ...first, version: "0.2" });
  });

  it("splits a list written once per language into one segment per item", () => {
    const { document, issues } = parse3md(fixture("block-separator.3md"), { idFactory: ids() });
    expect(issues).toEqual([]);
    const items = document.segments.filter((s) => s.kind === "list_item");
    expect(items).toHaveLength(3);
    expect(items[0].attrs).toEqual({ ordered: true, depth: 0 });
    expect(items[0].variants.en.body).toBe("**Harmony with place** - Response to natural landscape");
    expect(items[2].variants.si.body).toBe("**දේශීය ද්‍රව්‍ය භාවිතය** - සාම්ප්‍රදායික ශ්‍රී ලාංකික ද්‍රව්‍ය");
  });

  it("parses inline lists and headings", () => {
    const { document, issues } = parse3md(fixture("simple-inline.3md"), { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document.segments.map((s) => s.kind)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "list_item",
      "list_item",
      "list_item",
    ]);
  });
});

describe("parse3md: separators and escapes", () => {
  const one = (line: string) => parse3md(`{{langs|si|ta|en}}\n\n${line}\n`, { idFactory: ids() });

  it("ignores escaped tildes, tildes in code spans and ~~ runs", () => {
    const { document, issues } = one("a \\~ b~`x~y` c~en ~~del~~ d");
    expect(issues).toEqual([]);
    expect(bodies(document.segments[0])).toEqual({ si: "a \\~ b", ta: "`x~y` c", en: "en ~~del~~ d" });
  });

  it("keeps a line with the wrong separator count as mono text, with a warning", () => {
    const { document, issues } = one("costs ~200 or ~300 or ~400 rupees");
    expect(document.segments[0].variants.zxx.body).toBe("costs ~200 or ~300 or ~400 rupees");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "separator-count", line: 3, severity: "warning" });
  });

  it("maps placeholders", () => {
    const { document } = one("{{todo}}~{{empty}}~\\{{todo}}");
    const s = document.segments[0];
    expect(s.variants.si).toMatchObject({ body: "", omitted: false });
    expect(s.variants.ta).toMatchObject({ body: "", omitted: true });
    expect(s.variants.en.body).toBe("{{todo}}");
  });

  it("reports a block with the wrong number of variants without losing text", () => {
    const { document, issues } = one("one\n෴\ntwo");
    expect(issues[0]).toMatchObject({ code: "variant-count", severity: "error" });
    expect(document.segments[0].variants.zxx.body).toBe("one\n෴\ntwo");
  });

  it("requires a language declaration", () => {
    const { issues } = parse3md("# Hello\n");
    expect(issues[0].code).toBe("missing-langs");
  });

  it("rejects bad language tags", () => {
    const { issues } = parse3md("{{langs|si|zxx|si|English}}\n");
    expect(issues.map((i) => i.code)).toEqual(["reserved-lang", "duplicate-lang", "invalid-lang"]);
  });
});

describe("serialize3md", () => {
  const rich: TrimdDocument = {
    version: "0.2",
    langs: ["si", "ta", "en"],
    sourceLang: "en",
    title: { si: "කොළඹ", en: "Colombo" },
    meta: { entities: { bawa: { primary: "Geoffrey Bawa", si: "ජෙෆ්රි බාවා" } } },
    segments: [
      seg("h1", "heading", { si: v("කොළඹ"), ta: v("கொழும்பு"), en: v("Colombo", { workflow: "approved" }) }, { level: 1 }),
      seg("p-long", "paragraph", {
        si: v("දිගු පේළියක්.\nදෙවන පේළිය."),
        ta: v("நீண்ட வரி.", { stale: true }),
        en: v("A long line that wraps.\nSecond line, and [Bawa](term:bawa) is linked."),
      }),
      seg("p-tilde", "paragraph", { si: v("~200"), ta: v("~200"), en: v("about ~200") }),
      seg("p-gaps", "paragraph", { si: v(""), ta: v("", { omitted: true }), en: v("Only English", { origin: "machine" }) }),
      seg("p-escapes", "paragraph", { si: v("{{todo}}"), ta: v("෴"), en: v("a\n෴\nb") }),
      seg("li1", "list_item", { si: v("එක"), ta: v("ஒன்று"), en: v("One") }, { ordered: true, depth: 0 }),
      seg("li2", "list_item", { si: v("දෙක"), ta: v("இரண்டு"), en: v("Two\ncontinued") }, { ordered: false, depth: 1 }),
      seg("li3", "list_item", { si: v("තුන"), ta: v("மூன்று"), en: v("Three") }, { ordered: true, depth: 0 }),
      seg("li4", "list_item", { si: v("අ"), ta: v("அ"), en: v("A") }, { ordered: true, depth: 1, format: "lower-alpha", delim: "parens", latin: true, start: 3 }),
      seg("li5", "list_item", { si: v("හතර"), ta: v("நான்கு"), en: v("Four") }, { ordered: true, depth: 0, delim: "paren", start: "continue" }),
      seg("q", "quote", { si: v("උපුටා"), ta: v("மேற்கோள்"), en: v("Quoted\nacross lines") }),
      seg("code-mono", "code", { zxx: v("```\nweird ``` fence\n෴\n") }, { info: "txt" }),
      seg("code-multi", "code", { si: v("// සිංහල"), ta: v("// தமிழ்"), en: v("") }, { info: "js" }),
      seg("raw", "raw", {
        si: v("| a | b |\n|---|---|\n\nසිංහල"),
        ta: v("", { omitted: true }),
        en: v("| a | b |\n|---|---|\n\nEnglish"),
      }),
      seg("mono-tilde", "paragraph", { zxx: v("1~2~3") }),
      seg("mono-review", "heading", { zxx: v("2024", { workflow: "review" }) }, { level: 3 }, { note: "keep", pinned: "" }),
    ],
  };

  it("round-trips a rich document without loss", () => {
    expect(validate3md(rich)).toEqual([]);
    const text = serialize3md(rich);
    const { document, issues } = parse3md(text, { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document).toEqual(rich);
    expect(serialize3md(document)).toBe(text);
  });

  it("writes readable output", () => {
    const text = serialize3md(rich);
    expect(text).toContain('---\nmlmd: "0.2"\nsource: en\ntitle:\n  si: කොළඹ\n  en: Colombo');
    expect(text).toContain("{{langs|si|ta|en}}\n\n<!-- @h1 en=approved -->\n# කොළඹ~கொழும்பு~Colombo\n");
    expect(text).toContain("<!-- @p-gaps machine=en -->\n{{todo}}~{{empty}}~Only English\n");
    expect(text).toContain("<!-- @li1 -->\n1. එක~ஒன்று~One\n<!-- @li2 -->\n   - දෙක\n෴\n   - இரண்டு\n෴\n   - Two\n     continued\n");
    expect(text).toContain("<!-- @mono-tilde mono -->\n1~2~3\n");
    expect(text).toContain("<!-- @li4 list=lower-alpha delim=parens latin start=3 -->\n   1) අ~அ~A\n<!-- @li5 start=continue -->\n1) හතර~நான்கு~Four\n");
    expect(text).toContain("<!-- @mono-review zxx=review note=keep pinned -->\n### 2024\n");
    expect(text).toContain("````txt\n```\nweird ``` fence\n෴\n\n````");
  });

  it("round-trips underline, strikethrough, sub and superscript (block form for ~~)", () => {
    const doc: TrimdDocument = {
      version: "0.2",
      langs: ["si", "en"],
      sourceLang: "en",
      title: {},
      meta: {},
      segments: [
        seg("a", "paragraph", { si: v("<u>යටි</u> ~~කපා~~ H<sub>2</sub>O"), en: v("<u>Under</u> ~~struck~~ H<sub>2</sub>O") }),
        seg("b", "heading", { si: v("x<sup>2</sup> <u>**ඔව්**</u>"), en: v("x<sup>2</sup> <u>**yes**</u>") }, { level: 2 }),
      ],
    };
    const text = serialize3md(doc);
    // `~~` rules out the inline form (5. When `~` is a separator); the tags don't.
    expect(text).toContain("<!-- @a -->\n<u>යටි</u> ~~කපා~~ H<sub>2</sub>O\n෴\n<u>Under</u> ~~struck~~ H<sub>2</sub>O\n");
    expect(text).toContain("<!-- @b -->\n## x<sup>2</sup> <u>**ඔව්**</u>~x<sup>2</sup> <u>**yes**</u>\n");
    const { document, issues } = parse3md(text);
    expect(issues).toEqual([]);
    expect(document).toEqual(doc);
  });

  it("round-trips a single-language document; ~ is plain text there", () => {
    const doc: TrimdDocument = {
      version: "0.2",
      langs: ["en"],
      sourceLang: "en",
      title: {},
      meta: {},
      segments: [
        seg("a", "paragraph", { en: v("about ~200~300") }),
        seg("b", "code", { en: v("console.log(1)") }, { info: "js" }),
        seg("c", "code", { zxx: v("x = 1") }),
        seg("d", "paragraph", { zxx: v("2024") }),
      ],
    };
    const text = serialize3md(doc);
    const { document, issues } = parse3md(text);
    expect(issues).toEqual([]);
    expect(document).toEqual(doc);
  });

  it("round-trips four languages including a right-to-left one", () => {
    const doc: TrimdDocument = {
      version: "0.2",
      langs: ["dv", "si", "ta", "en"],
      sourceLang: "en",
      title: {},
      meta: {},
      segments: [
        seg("a", "heading", { dv: v("ދިވެހި"), si: v("සිංහල"), ta: v("தமிழ்"), en: v("English") }, { level: 2 }),
      ],
    };
    const text = serialize3md(doc);
    expect(text).toContain("## ދިވެހި~සිංහල~தமிழ்~English");
    expect(parse3md(text).document).toEqual(doc);
  });

  it("can write plain v0.1-style output without markers", () => {
    const text = serialize3md(rich, { markers: false });
    // Only the markers that carry structure: the raw segment's, and the next segment's, where the raw region ends.
    expect(text.match(/<!--.*-->/g)).toEqual(["<!-- @raw kind=raw -->", "<!-- @mono-tilde mono -->"]);
    const { document, issues } = parse3md(text, { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document.segments.find((s) => s.kind === "heading")?.variants.en.body).toBe("Colombo");
    expect(document.segments.filter((s) => s.kind === "list_item")).toHaveLength(5);
    expect(document.segments.find((s) => s.id === "raw")).toEqual(rich.segments.find((s) => s.id === "raw"));
  });
});

describe("uneven paragraph counts", () => {
  const doc: TrimdDocument = {
    version: "0.2",
    langs: ["si", "ta", "en"],
    sourceLang: "en",
    title: {},
    meta: {},
    segments: [
      seg("h", "heading", { si: v("ඉතිහාසය"), ta: v("வரலாறு"), en: v("History") }, { level: 2 }),
      seg("grouped", "paragraph", {
        si: v("පළමු ඡේදය.\n\nදෙවන ඡේදය.\n\nතෙවන ඡේදය."),
        ta: v("முதல் பத்தி.\n\nஇரண்டாம் பத்தி."),
        en: v("One paragraph covering it all.", { stale: true }),
      }),
      seg("aligned", "paragraph", { si: v("ඊළඟ."), ta: v("அடுத்து."), en: v("Next.") }),
      seg("notes", "paragraph", { zxx: v("Figures:\n\n1,200 / 3,400") }),
    ],
  };

  it("round-trips a segment with 3, 2 and 1 paragraphs", () => {
    expect(validate3md(doc)).toEqual([]);
    const text = serialize3md(doc);
    expect(text).toContain(
      "<!-- @grouped span stale=en -->\nපළමු ඡේදය.\n\nදෙවන ඡේදය.\n\nතෙවන ඡේදය.\n෴\nமுதல் பத்தி.\n\nஇரண்டாம் பத்தி.\n෴\nOne paragraph covering it all.\n"
    );
    expect(text).toContain("<!-- @notes span -->\nFigures:\n\n1,200 / 3,400\n");
    const { document, issues } = parse3md(text);
    expect(issues).toEqual([]);
    expect(document).toEqual(doc);
    expect(serialize3md(document)).toBe(text);
  });

  it("reads a span segment containing non-paragraph blocks as raw", () => {
    const text = '{{langs|si|en}}\n\n<!-- @x span -->\n- a\n\nb\n෴\nc\n\nd\n';
    expect(parse3md(text).document.segments[0].kind).toBe("raw");
  });
});

describe("validate3md", () => {
  it("catches structural problems", () => {
    const doc: TrimdDocument = {
      version: "0.2",
      langs: ["si", "en"],
      sourceLang: "ta",
      title: {},
      meta: {},
      segments: [
        seg("x", "heading", { si: v("a\nb"), en: v("") }, { level: 9 }),
        seg("x", "quote", { si: v("a\n\nb"), fr: v("") }),
        seg("bad id", "list_item", { zxx: v(""), en: v("") }, { depth: 0 }, { stale: "x" }),
        seg("y", "list_item", { zxx: v("") }, { depth: 2 }),
      ],
    };
    expect(validate3md(doc).map((i) => i.code)).toEqual([
      "bad-source",
      "multiline-heading",
      "bad-level",
      "duplicate-id",
      "unknown-variant",
      "blank-line-in-body",
      "bad-id",
      "mixed-mono",
      "reserved-extra",
      "list-depth-jump",
    ]);
  });
});

describe("body lines that look like 3md or CommonMark structure", () => {
  const doc = (segments: TrimdSegment[], langs = ["en", "si"]): TrimdDocument => ({ version: "0.2", langs, sourceLang: langs[0], title: {}, meta: {}, segments });
  const roundTrip = (d: TrimdDocument) => parse3md(serialize3md(d), { idFactory: ids() }).document;

  it("never turns a body line that looks like a segment marker into a new segment", () => {
    const cases: TrimdSegment[][] = [
      [seg("s1", "paragraph", { en: v("first line\n<!-- @evil kind=raw si=approved -->\nsecond"), si: v("සිංහල") })],
      [seg("s1", "paragraph", { en: v("first line\\\n<!--@evil-->"), si: v("x") }), seg("s2", "paragraph", { en: v("after"), si: v("පසු") })],
      [seg("s1", "list_item", { en: v("item\n<!-- @evil -->"), si: v("අයිතම") }, { depth: 0 })],
      [seg("s1", "raw", { en: v("| a |\n|---|\n\n<!-- @evil -->\n\nend"), si: v("x") })],
      [seg("s1", "paragraph", { en: v("<!-- @evil"), si: v("x -->") })],
    ];
    for (const segments of cases) {
      const back = roundTrip(doc(segments));
      expect(back.segments.map((s) => [s.id, s.kind])).toEqual(segments.map((s) => [s.id, s.kind]));
      // The line reads as the same text in the editor (CommonMark without HTML): `\<` is a literal `<`.
      for (const [i, s] of back.segments.entries()) {
        for (const [lang, variant] of Object.entries(s.variants)) {
          expect(variant.body.replace(/\\</g, "<")).toBe(segments[i].variants[lang].body);
        }
      }
    }
  });

  it("does the same in a one-language document", () => {
    const back = roundTrip(doc([seg("s1", "paragraph", { en: v("<!-- @evil kind=raw en=approved -->") }), seg("s2", "paragraph", { en: v("next") })], ["en"]));
    expect(back.segments.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(back.segments[0].variants.en.workflow).toBe("draft");
  });

  it("reads existing files as before (no new escape in the format)", () => {
    const { document } = parse3md("{{langs|en}}\n\n<!-- @a -->\nline one\n\\<!-- @b -->\n", { idFactory: ids() });
    expect(document.segments.map((s) => [s.id, s.variants.en.body])).toEqual([["a", "line one\n\\<!-- @b -->"]]);
  });

  it("is reported by validate3md", () => {
    const d = doc([seg("s1", "paragraph", { en: v("a\n<!-- @evil -->"), si: v("b") }), seg("s2", "paragraph", { en: v("<!-- @x"), si: v("y -->") })]);
    expect(validate3md(d).map((i) => i.code)).toEqual(["marker-in-body", "marker-in-body"]);
  });

  it("reports a later line that starts a heading, list or quote (it can't stay in one block)", () => {
    const d = doc([
      seg("p", "paragraph", { en: v("intro\n# not a heading"), si: v("ok\n- not a list") }),
      seg("q", "quote", { en: v("a\n> b"), si: v("fine") }),
      seg("l", "list_item", { en: v("a\n1. b"), si: v("fine\n\\- escaped") }, { depth: 0 }),
    ]);
    expect(validate3md(d).map((i) => i.code)).toEqual(["block-in-body", "block-in-body", "block-in-body", "block-in-body"]);
  });

  it("keeps a code block's info string on its fence line", () => {
    const d = doc([seg("c1", "code", { zxx: v("x = 1") }, { info: "js\n# injected" }), seg("c2", "code", { zxx: v("y") }, { info: "a`b" })]);
    expect(validate3md(d).map((i) => i.code)).toEqual(["bad-info", "bad-info"]);
    const back = roundTrip(d);
    expect(back.segments.map((s) => [s.kind, s.attrs.info, s.variants.zxx.body])).toEqual([
      ["code", "js # injected", "x = 1"],
      ["code", "a`b", "y"],
    ]);
  });

  it("clamps list depth from deep indentation, and validates depth", () => {
    const { document } = parse3md("{{langs|en}}\n\n" + " ".repeat(300) + "- deep\n" + " ".repeat(400) + "- deeper\n", { idFactory: ids() });
    expect(document.segments.map((s) => s.attrs.depth)).toEqual([8, 8]);
    const d = doc([seg("l", "list_item", { en: v("a"), si: v("b") }, { depth: 12 }), seg("m", "list_item", { en: v("a"), si: v("b") }, { depth: 1.5 })]);
    expect(validate3md(d).map((i) => i.code)).toEqual(["bad-depth", "bad-depth"]);
  });
});

describe("front matter from an untrusted file", () => {
  const read = (yaml: string) => parse3md(`---\n${yaml}\n---\n{{langs|en}}\n\nHi\n`, { idFactory: ids() });
  const isPlain = (value: unknown): boolean =>
    value === null ||
    ["string", "number", "boolean"].includes(typeof value) ||
    (Array.isArray(value) && value.every(isPlain)) ||
    (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype && Object.values(value as object).every(isPlain));

  it("reads only plain values: YAML 1.1 tags like !!binary, !!set and timestamps don't make objects", () => {
    const { document } = read(`x: !!binary aGVsbG8=\ny: !!set { a, b }\nd: 2001-12-14\nz: !custom foo\nn: [1, two, { three: 3 }]`);
    expect(isPlain(document.meta)).toBe(true);
    expect(document.meta.x).toBe("aGVsbG8=");
    expect(document.meta.d).toBe("2001-12-14");
    expect(document.meta.n).toEqual([1, "two", { three: 3 }]);
  });

  it("keeps keys named like Object.prototype members, without touching any prototype", () => {
    const { document } = read(`3md: "0.2"\nconstructor: keep me\ntoString: me too\n__proto__: { polluted: yes }\nhasOwnProperty: 1\nentities: { a: 1 }`);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(document.meta)).toBe(Object.prototype);
    expect(Object.keys(document.meta)).toEqual(["constructor", "toString", "__proto__", "hasOwnProperty", "entities"]);
    const again = parse3md(serialize3md(document), { idFactory: ids() }).document;
    expect(Object.keys(again.meta)).toEqual(["constructor", "toString", "__proto__", "hasOwnProperty", "entities"]);
    expect(Object.getOwnPropertyDescriptor(again.meta, "__proto__")?.value).toEqual({ polluted: "yes" });
    expect(again.meta.toString).toBe("me too");
  });

  it("refuses alias bombs and very large front matter", () => {
    const bomb = ["a: &a [x,x,x,x,x,x,x,x,x,x]"];
    for (let i = 1; i < 9; i++) bomb.push(`${String.fromCharCode(97 + i)}: &${String.fromCharCode(97 + i)} [${Array(10).fill("*" + String.fromCharCode(96 + i)).join(",")}]`);
    expect(read(bomb.join("\n")).issues.map((i) => i.code)).toContain("frontmatter-invalid");
    const big = read(`note: "${"x".repeat(70_000)}"`);
    expect(big.issues.map((i) => i.code)).toContain("frontmatter-too-large");
    expect(big.document.meta).toEqual({});
  });
});

describe("page breaks and tabs", () => {
  const doc: TrimdDocument = {
    version: "0.2",
    langs: ["si", "en"],
    sourceLang: "si",
    title: {},
    meta: {},
    segments: [
      seg("t1", "tab", { si: v("හැඳින්වීම"), en: v("Introduction") }),
      seg("p1", "paragraph", { si: v("එක"), en: v("One") }),
      seg("pb", "page_break", {}),
      seg("p2", "paragraph", { si: v("දෙක"), en: v("Two") }),
      seg("t2", "tab", { si: v(""), en: v("Details") }, { level: 2 }),
      seg("p3", "paragraph", { si: v("{{pagebreak}}"), en: v("Three") }),
    ],
  };

  it("round-trips without loss", () => {
    expect(validate3md(doc)).toEqual([]);
    const text = serialize3md(doc);
    const { document, issues } = parse3md(text, { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document).toEqual(doc);
    expect(serialize3md(document)).toBe(text);
  });

  it("writes {{pagebreak}} and kind=tab markers", () => {
    const text = serialize3md(doc);
    expect(text).toContain("<!-- @t1 kind=tab -->\nහැඳින්වීම~Introduction\n");
    expect(text).toContain("<!-- @pb -->\n{{pagebreak}}\n");
    expect(text).toContain("<!-- @t2 kind=tab level=2 -->\n{{todo}}~Details\n");
    // Text that is exactly the placeholder is escaped.
    expect(text).toContain("\\{{pagebreak}}~Three");
  });

  it("keeps tab markers when writing without markers", () => {
    const text = serialize3md(doc, { markers: false });
    expect(text).not.toContain("@p1");
    const { document } = parse3md(text, { idFactory: ids() });
    expect(document.segments.map((s) => s.kind)).toEqual(["tab", "paragraph", "page_break", "paragraph", "tab", "paragraph"]);
    expect(document.segments[4].attrs).toEqual({ level: 2 });
  });

  it("reads a page break in the middle of a chunk", () => {
    const { document, issues } = parse3md("{{langs|en}}\n\nOne\n{{pagebreak}}\nTwo\n", { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document.segments.map((s) => s.kind)).toEqual(["paragraph", "page_break", "paragraph"]);
    expect(document.segments[1].variants).toEqual({});
  });

  it("warns when a separator splits link text or image alt text (a 3md 0.1 habit)", () => {
    const text = "{{langs|si|ta|en}}\n\n[සිංහල~தமிழ்~English](https://example.org)\n\n![අ~அ~A](img.png)\n\n[සිංහල](https://example.org)~[தமிழ்](https://example.org)~[English](https://example.org)\n";
    const { issues } = parse3md(text, { idFactory: ids() });
    expect(issues.map((i) => [i.code, i.line])).toEqual([
      ["link-separators", 3],
      ["link-separators", 5],
    ]);
  });

  it("doesn't read {{pagebreak}} inside fenced code as a page break", () => {
    const code: TrimdDocument = { ...doc, segments: [seg("c", "code", { zxx: v("a\n{{pagebreak}}\nb") }), seg("d", "code", { si: v("x\n{{pagebreak}}"), en: v("y") })] };
    expect(validate3md(code)).toEqual([]);
    const { document, issues } = parse3md(serialize3md(code), { idFactory: ids() });
    expect(issues).toEqual([]);
    expect(document).toEqual(code);
  });

  it("reports a page break with text and a bad tab level", () => {
    const bad: TrimdDocument = { ...doc, segments: [seg("x", "page_break", { si: v("a") }), seg("y", "tab", { si: v("a"), en: v("b") }, { level: 5 })] };
    expect(validate3md(bad).map((i) => i.code)).toEqual(["page-break-text", "bad-tab-level"]);
  });
});

describe("the version key (Multilingual Markdown, formerly 3md)", () => {
  const read = (frontmatter: string | null) =>
    parse3md(`${frontmatter === null ? "" : `---\n${frontmatter}\n---\n`}{{langs|si|en}}\n\nඅ~A\n`, { idFactory: ids() });

  it("writes mlmd, and only mlmd", () => {
    const { document } = read('3md: "0.2"\nentities: { a: 1 }');
    const text = serialize3md(document);
    expect(text.startsWith('---\nmlmd: "0.2"\n')).toBe(true);
    expect(text).not.toMatch(/^3md:/m);
    // A legacy key left in meta by hand is still not written next to mlmd.
    expect(serialize3md({ ...document, meta: { ...document.meta, "3md": "0.2" } })).not.toMatch(/^3md:/m);
  });

  it("reads mlmd, the legacy 3md key, and no key as 0.1", () => {
    for (const [fm, version] of [['mlmd: "0.2"', "0.2"], ['3md: "0.2"', "0.2"], ["mlmd: 0.2", "0.2"], ["title: Hi", "0.1"], [null, "0.1"]] as const) {
      const { document, issues } = read(fm);
      expect(issues).toEqual([]);
      expect(document.version).toBe(version);
      expect(document.meta).not.toHaveProperty("mlmd");
      expect(document.meta).not.toHaveProperty("3md");
      expect(document.segments[0].variants).toMatchObject({ si: { body: "අ" }, en: { body: "A" } });
    }
  });

  it("reads the same file the same way under either key", () => {
    const text = serialize3md(read('mlmd: "0.2"').document);
    const legacy = text.replace('mlmd: "0.2"', '3md: "0.2"');
    expect(parse3md(legacy, { idFactory: ids() }).document).toEqual(parse3md(text, { idFactory: ids() }).document);
  });

  it("warns about conflicting keys, unreadable and newer versions, and still reads the text", () => {
    const conflict = read('mlmd: "0.2"\n3md: "0.1"');
    expect(conflict.issues.map((i) => i.code)).toEqual(["version-conflict"]);
    expect(conflict.document.version).toBe("0.2");
    expect(read('mlmd: "0.2"\n3md: "0.2"').issues).toEqual([]);

    const bad = read("mlmd: two");
    expect(bad.issues.map((i) => i.code)).toEqual(["bad-version"]);
    expect(bad.document.version).toBe("0.2");

    const newer = read('mlmd: "0.3"');
    expect(newer.issues.map((i) => i.code)).toEqual(["newer-version"]);
    expect(newer.document.version).toBe("0.3");
    expect(newer.document.segments).toHaveLength(1);
    expect(read('mlmd: "1.0"').issues.map((i) => i.code)).toEqual(["newer-version"]);
  });

  it("validate3md flags version, source or title keys in meta, and the deprecated status key", () => {
    const { document } = read('mlmd: "0.2"');
    expect(validate3md(document)).toEqual([]);
    const withKeys = { ...document, meta: { mlmd: "0.2", "3md": "0.2", status: { si: "source" } } };
    expect(validate3md(withKeys).map((i) => [i.code, i.severity])).toEqual([
      ["meta-field-key", "warning"],
      ["meta-field-key", "warning"],
      ["deprecated-status", "warning"],
    ]);
    // A 0.1 file's status is read and kept (other tools' keys are never dropped), with the warning above.
    const old = read("status:\n  si: source\n  en: fuzzy").document;
    expect(old.meta.status).toEqual({ si: "source", en: "fuzzy" });
    expect(serialize3md(old)).toContain("status:\n  si: source\n  en: fuzzy");
  });
});

describe("marker tokens (reserved and a tool's own)", () => {
  const text = (marker: string) => `---\nmlmd: "0.2"\n---\n{{langs|si|en}}\n\n<!-- @a ${marker} -->\nඅ~A\n`;

  it("keeps a tool's own tokens through a round trip", () => {
    const { document, issues } = parse3md(text("acme.note=check acme.flag"));
    expect(issues).toEqual([]);
    expect(document.segments[0].extra).toEqual({ "acme.note": "check", "acme.flag": "" });
    expect(serialize3md(document)).toContain("<!-- @a acme.note=check acme.flag -->");
  });

  it("ignores reserved tokens with values this version doesn't define, with a warning", () => {
    const { document, issues } = parse3md(text("kind=sidebar si=done list=greek start=x"));
    expect(issues.map((i) => i.code)).toEqual(["bad-marker-token", "bad-marker-token", "bad-marker-token", "bad-marker-token"]);
    expect(document.segments[0]).toMatchObject({ kind: "paragraph", extra: {} });
    expect(document.segments[0].variants.si.workflow).toBe("draft");
  });

  it("validate3md refuses a tool token that is reserved or can't be written in a comment", () => {
    const { document } = parse3md(text(""));
    const withExtra = (extra: Record<string, string>) => ({ ...document, segments: [{ ...document.segments[0], extra }] });
    for (const key of ["kind", "span", "mono", "multi", "stale", "machine", "level", "list", "delim", "latin", "start", "si", "zxx"]) {
      expect(validate3md(withExtra({ [key]: "x" })).map((i) => i.code)).toEqual(["reserved-extra"]);
    }
    expect(validate3md(withExtra({ "a--b": "" })).map((i) => i.code)).toEqual(["bad-extra"]);
    expect(validate3md(withExtra({ a: "x y" })).map((i) => i.code)).toEqual(["bad-extra"]);
    expect(validate3md(withExtra({ "acme.note": "ok" }))).toEqual([]);
  });
});
