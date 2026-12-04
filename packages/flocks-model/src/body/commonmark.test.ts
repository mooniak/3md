import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { trimd } from "../index";
import { BASIC_SAMPLE, HARBOUR_ALMANAC, LETTERS_OF_THE_ISLAND } from "../testing/samples";
import { bodyToContent, contentToBody, type PMJson } from "./commonmark";

const roundTrip = (body: string) => contentToBody(bodyToContent(body).content);

describe("segment body <-> ProseMirror", () => {
  it("round-trips plain and formatted text", () => {
    for (const body of [
      "Hello world",
      "Some **bold**, *italic* and `code`.",
      "A [link](https://example.com) here.",
      "ජෙෆ්රි බාවා ගැන **ලිපියක්**",
      "[term](term:bawa) and [phrase](align:a1)",
    ]) {
      expect(roundTrip(body)).toBe(body);
    }
  });

  it("keeps multiple paragraphs, separated by one blank line", () => {
    expect(roundTrip("One\n\nTwo\n\nThree")).toBe("One\n\nTwo\n\nThree");
  });

  it("is stable: serialize(parse(serialize(x))) === serialize(x)", () => {
    for (const body of ["a *b* c\n\nd", "x  \ny", "[l](u \"t\")", "1\\. not a list", "a \\* b"]) {
      const once = roundTrip(body);
      expect(roundTrip(once)).toBe(once);
    }
  });

  it("treats an empty body as one empty paragraph", () => {
    expect(bodyToContent("").content).toEqual([{ type: "paragraph" }]);
    expect(bodyToContent("   \n").lossless).toBe(true);
    expect(roundTrip("")).toBe("");
  });

  it("flags CommonMark it cannot represent instead of flattening it silently", () => {
    for (const body of ["- a\n- b", "# Heading", "> quote", "```\ncode\n```"]) {
      const { lossless, content } = bodyToContent(body);
      expect(lossless).toBe(false);
      expect(content.length).toBeGreaterThan(0);
    }
  });

  it("escapes characters that would otherwise become markup", () => {
    const body = "2 * 3 = 6 and _x_ is [not a link]";
    expect(roundTrip(body)).toBe(roundTrip(roundTrip(body)));
  });
});

const para = (...content: PMJson[]): PMJson[] => [{ type: "paragraph", content }];
const text = (t: string, marks?: PMJson["marks"]): PMJson => (marks ? { type: "text", text: t, marks } : { type: "text", text: t });
const linked = (href: string, title: string | null = null) => para(text("see", [{ type: "link", attrs: { href, title } }]), text(" after"));
/** Text and marks of a body after a save and a reload. */
const reloaded = (content: PMJson[]) => {
  const body = contentToBody(content);
  const back = bodyToContent(body);
  return { body, ...back };
};

describe("link destinations (C-S1)", () => {
  it("keeps the link, its text and its address whatever the address contains", () => {
    // [href as pasted, href after a reload (the parser percent-encodes like the browser does)]
    const cases: Array<[string, string]> = [
      ["https://a.com/x y", "https://a.com/x%20y"],
      ["https://a.com/a)b", "https://a.com/a)b"],
      ["https://a.com/a(b", "https://a.com/a(b"],
      ["https://a.com/a)![t](https://evil.example/p.png", "https://a.com/a)!%5Bt%5D(https://evil.example/p.png"],
      ["https://a.com/<b>", "https://a.com/%3Cb%3E"],
      ["https://a.com/?q=a&amp;b", "https://a.com/?q=a&amp;b"],
      ["https://a.com/x\\", "https://a.com/x%5C"],
      ["https://a.com/x\\)", "https://a.com/x%5C)"],
      ['https://a.com/"q"', "https://a.com/%22q%22"],
    ];
    for (const [href, after] of cases) {
      const { content, lossless, body } = reloaded(linked(href));
      expect(lossless, body).toBe(true);
      expect(content, body).toEqual(linked(after));
      // And the saved form is stable from then on.
      expect(contentToBody(content)).toBe(body);
    }
  });

  it("never lets an address add blocks, images or raw HTML to the body", () => {
    for (const href of ["https://a.com/x\n\n# heading", "https://a.com/x\r\n- item", "https://a.com/x\t<img src=x onerror=alert(1)>"]) {
      const { content, lossless, body } = reloaded(linked(href));
      expect(lossless, body).toBe(true);
      expect(content, body).toHaveLength(1);
      expect(content[0].content?.map((n) => n.text)).toEqual(["see", " after"]);
      expect(body).not.toMatch(/\n/);
    }
    // Line breaks and tabs are dropped as a browser drops them from a URL.
    expect(reloaded(linked("https://a.com/x\n\n# heading")).content).toEqual(linked("https://a.com/x#%20heading"));
  });

  it("keeps titles", () => {
    expect(reloaded(linked("https://a.com/a)b", 'say "hi"')).content).toEqual(linked("https://a.com/a)b", 'say "hi"'));
  });

  it("writes ordinary addresses as before", () => {
    for (const body of ["A [link](https://example.com/path?a=1&b=2#top) here.", "[term](term:bawa)", "[x](https://en.wikipedia.org/wiki/Bawa)"]) {
      expect(roundTrip(body)).toBe(body);
    }
  });
});

describe("typed < and & (C-S2)", () => {
  it("comes back as typed after a save and a reload", () => {
    for (const typed of [
      "AT&amp;T &copy; &lt;b&gt;",
      "&#169; &#xA9; &#x1F600;",
      "<img src=x onerror=alert(1)>",
      "a <b>bold</b> c",
      "x <!-- c --> y",
      "<?php echo 1 ?> and <!DOCTYPE html> and <![CDATA[x]]>",
      "<https://example.com> and <me@example.com> and <1+x@example.com>",
      "a < b, c <= d, e<f, 1<2, x <",
      "R&D, AT&T, fish & chips, &, &;, &foo;",
      "\\<b> and \\&amp;",
      "&amp;&amp; x <b>y</b> &copy;<i> z",
      "*<b>* _&amp;_ [<i>] `",
    ]) {
      const { content, lossless, body } = reloaded(para(text(typed)));
      expect(lossless, body).toBe(true);
      expect(content, body).toEqual(para(text(typed)));
    }
  });

  it("stores typed tags and entities as text, not markup", () => {
    expect(contentToBody(para(text("<img src=x onerror=alert(1)>")))).toBe("\\<img src=x onerror=alert(1)>");
    expect(contentToBody(para(text("AT&amp;T &copy; &#169;")))).toBe("AT\\&amp;T \\&copy; \\&#169;");
    expect(contentToBody(para(text("<https://example.com>")))).toBe("\\<https://example.com>");
    // Readers with HTML on (checks, Word export) see text too.
    const html = new MarkdownIt("commonmark", { html: true });
    const body = contentToBody(para(text("<img src=x onerror=alert(1)> <!-- c --> <a href='x'>")));
    const kinds = html.parseInline(body, {})[0].children!.map((t) => t.type);
    expect(kinds).toEqual(["text"]);
  });

  it("leaves ordinary text as it was", () => {
    for (const plain of ["a < b", "a <= b", "R&D", "AT&T", "fish & chips", "&foo;", "x < y > z", "<- arrow", "ශ්‍රී <ලංකා>"]) {
      expect(contentToBody(para(text(plain)))).toBe(plain);
    }
  });

  it("keeps <sub> and <sup> as markup", () => {
    for (const body of ["H<sub>2</sub>O and E = mc<sup>2</sup>", "x<SUP>n</SUP>"]) {
      expect(roundTrip(body)).toBe(body);
    }
  });

  it("guards a < whose tag would be completed by the next, formatted, piece of text", () => {
    for (const content of [para(text("x <"), text("a@b.co>", [{ type: "italic" }])), para(text("x <"), text("b>", [{ type: "bold" }]))]) {
      const { content: back, lossless, body } = reloaded(content);
      expect(lossless, body).toBe(true);
      expect(back, body).toEqual(content);
    }
  });

  it("leaves code spans alone", () => {
    expect(roundTrip("use `<b>` and `&amp;`")).toBe("use `<b>` and `&amp;`");
  });
});

describe("the sample documents", () => {
  it("read back unchanged after a save", () => {
    let checked = 0;
    for (const sample of [BASIC_SAMPLE, LETTERS_OF_THE_ISLAND, HARBOUR_ALMANAC]) {
      for (const segment of trimd.parse3md(sample).document.segments) {
        for (const { body } of Object.values(segment.variants)) {
          const parsed = bodyToContent(body);
          if (!parsed.lossless) continue;
          checked++;
          const saved = contentToBody(parsed.content);
          expect(bodyToContent(saved).content, body).toEqual(parsed.content);
          // Nothing in them is escaped by the < and & rule.
          expect(saved, body).not.toMatch(/\\[<&]/);
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});
