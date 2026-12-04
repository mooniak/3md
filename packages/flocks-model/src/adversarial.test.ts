/**
 * Text that used to make a regular expression backtrack for seconds (quadratic time): every scan of
 * user text must stay linear. 40,000 characters, under 50 ms each.
 */
import { describe, expect, it } from "vitest";
import { checkSegment } from "./checks/engine";
import { findEmails, parseBody } from "./checks/markdown";
import { inlinesToMarkdown } from "./docx/markdown";
import { matchHeading, parseMarker } from "./trimd/scan";

const N = 40_000;
const LIMIT_MS = 50;

function fast<T>(f: () => T): T {
  f(); // warm up (first parse compiles markdown-it's rules)
  const start = performance.now();
  const result = f();
  expect(performance.now() - start).toBeLessThan(LIMIT_MS);
  return result;
}

describe("linear-time scans of user text", () => {
  it("emails: one long word with no @", () => {
    expect(fast(() => parseBody("a".repeat(N))).bareEmails).toEqual([]);
  });

  it("emails: many @ signs, many dots", () => {
    fast(() => parseBody("a@".repeat(N / 2)));
    fast(() => parseBody("a@b" + ".".repeat(N)));
    fast(() => parseBody("a@" + "b.".repeat(N / 2)));
  });

  it("URLs: trailing punctuation", () => {
    const url = "http://x.com/" + ".".repeat(N) + "a";
    expect(fast(() => parseBody(url)).bareUrls).toEqual([url]);
    expect(fast(() => parseBody("http://x.com/a" + ".".repeat(N))).bareUrls).toEqual(["http://x.com/a"]);
  });

  it("URLs: trailing slashes when comparing languages", () => {
    const url = "http://x.com" + "/".repeat(N) + "a";
    expect(fast(() => checkSegment({ kind: "paragraph", variants: { en: url, si: url }, langs: ["en", "si"], sourceLang: "en" }))).toEqual([]);
  });

  it("3md markers: an unclosed marker with a long run of spaces", () => {
    expect(fast(() => parseMarker("<!-- @a" + " ".repeat(N) + "x"))).toBeNull();
    expect(fast(() => parseMarker("<!-- @a" + " x".repeat(N / 2) + " -->"))?.tokens).toHaveLength(N / 2);
  });

  it("docx: a bold run with a long run of spaces inside", () => {
    expect(fast(() => inlinesToMarkdown([{ text: "a" + " ".repeat(N) + "a", bold: true }]))).toBe("**a" + " ".repeat(N) + "a**");
  });

  it("3md headings: a long run of spaces before a character other than #", () => {
    expect(fast(() => matchHeading("# a" + " ".repeat(N) + "#x"))?.body).toBe("a" + " ".repeat(N) + "#x");
    expect(fast(() => matchHeading("# a" + " \t".repeat(N / 2) + "x\u2028"))).toBeNull();
  });

  it("docx: many hard breaks before text", () => {
    const items = [...Array.from({ length: N / 2 }, () => ({ break: true as const })), { text: "x" }];
    fast(() => inlinesToMarkdown(items));
  });
});

describe("same results as before", () => {
  it("finds emails as the old pattern did", () => {
    const cases: Array<[string, string[]]> = [
      ["write to a.b+c@x-y.example.org.", ["a.b+c@x-y.example.org"]],
      ["a@b@c.com", ["b@c.com"]],
      ["x@y.c and @z.com and q@w.co", ["q@w.co"]],
      ["user@host.c0m user@host.com", ["user@host.com"]],
      ["me@a.b.cde.f fx", ["me@a.b.cde"]],
      ["first@a.io,second@b.io", ["first@a.io", "second@b.io"]],
      ["%+-.@x.yz", ["%+-.@x.yz"]],
      ["a@.b.cd", ["a@.b.cd"]],
      ["a@b.cd.ef@g.hi", ["a@b.cd.ef"]],
      ["no email here", []],
    ];
    for (const [text, emails] of cases) expect(parseBody(text).bareEmails, text).toEqual(emails);
  });

  it("trims trailing punctuation from URLs", () => {
    expect(parseBody("see https://e.org/a_(b)).").bareUrls).toEqual(["https://e.org/a_(b"]);
    expect(parseBody("(https://e.org/x?y=1&z=2!)").bareUrls).toEqual(["https://e.org/x?y=1&z=2"]);
  });

  it("parses markers", () => {
    expect(parseMarker("<!-- @s1 kind=heading level=2 si=approved -->")).toEqual({
      id: "s1",
      tokens: [
        ["kind", "heading"],
        ["level", "2"],
        ["si", "approved"],
      ],
    });
    expect(parseMarker("  <!--@x-->  ")).toEqual({ id: "x", tokens: [] });
    expect(parseMarker("<!--\t@a-b_c\tfoo  -->")).toEqual({ id: "a-b_c", tokens: [["foo", null]] });
    expect(parseMarker("<!-- @a!b -->")).toEqual({ id: "a", tokens: [["!b", null]] });
    expect(parseMarker("<!-- a -->")).toBeNull();
    expect(parseMarker("<!-- @ -->")).toBeNull();
    expect(parseMarker("<!-->")).toBeNull();
    expect(parseMarker("<!-- @a x\u2028y -->")).toBeNull();
    expect(parseMarker("<!-- @a --> x")).toBeNull();
  });

  it("moves whitespace out of emphasis", () => {
    expect(inlinesToMarkdown([{ text: "  ", bold: true }])).toBe("");
    expect(inlinesToMarkdown([{ text: "a" }, { text: " b\u00a0", italic: true }, { text: "c" }])).toBe("a *b*\u00a0c");
    expect(inlinesToMarkdown([{ text: "x" }, { break: true }, { break: true }])).toBe("x");
  });
});

/** Every string up to `max` characters long over `alphabet` (small alphabets: exhaustive comparison). */
function* strings(alphabet: string[], max: number): Generator<string> {
  let level = [""];
  yield "";
  for (let n = 1; n <= max; n++) {
    const next: string[] = [];
    for (const s of level) for (const c of alphabet) next.push(s + c);
    yield* next;
    level = next;
  }
}

describe("identical to the regular expressions they replace", () => {
  it("emails", () => {
    const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    const differ: string[] = [];
    for (const s of strings(["a", "1", ".", "@", "%", " "], 7)) {
      const old = [...s.matchAll(EMAIL)].map((m) => [m.index, m.index + m[0].length]);
      if (JSON.stringify(findEmails(s)) !== JSON.stringify(old)) differ.push(s);
    }
    expect(differ).toEqual([]);
  });

  it("markers", () => {
    const MARKER = /^<!--\s*@([A-Za-z0-9_-]+)(.*?)\s*-->$/;
    const old = (line: string) => {
      const m = MARKER.exec(line.trim());
      return m ? m[1] + "|" + m[2].trim() : null;
    };
    const now = (line: string) => {
      const m = parseMarker(line);
      return m ? m.id + "|" + m.tokens.map(([k, v]) => (v === null ? k : `${k}=${v}`)).join(" ") : null;
    };
    const differ: string[] = [];
    for (const body of strings(["@", "a", " ", "-", ">", "\u2028"], 6)) {
      for (const line of [`<!--${body}-->`, `<!--${body}`, ` <!-- ${body} --> `]) {
        const expected = old(line);
        if (now(line) !== (expected === null ? null : expected.replace(/\s+/g, " "))) differ.push(line);
      }
    }
    expect(differ).toEqual([]);
  });

  it("headings", () => {
    const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
    const differ: string[] = [];
    for (const s of strings(["#", " ", "\t", "a", "\r"], 8)) {
      const m = HEADING.exec(s);
      if (JSON.stringify(matchHeading(s)) !== JSON.stringify(m ? { level: m[1].length, body: m[2] ?? "" } : null)) differ.push(s);
    }
    expect(differ).toEqual([]);
  });
});
