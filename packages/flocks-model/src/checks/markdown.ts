/**
 * Read a variant's CommonMark body into what the checks need: plain text per
 * paragraph, formatting runs, bold/italic spans, links, bare URLs and emails.
 *
 * markdown-it is used only here, so the rest of the model stays parser-free.
 */

import MarkdownIt from "markdown-it";
import { splitParagraphs } from "../alignment";
import type { SegmentKind } from "../types";

type Token = ReturnType<InstanceType<typeof MarkdownIt>["parseInline"]>[number];

// html: true so `<sub>`/`<sup>` (allowed inline, see DATA_MODEL) arrive as
// tags we can read as formatting instead of literal text. Made on first use, not at import.
let md: InstanceType<typeof MarkdownIt> | undefined;
const parser = () => (md ??= new MarkdownIt("commonmark", { html: true }));

export type Mark = "bold" | "italic" | "code" | "link" | "subscript" | "superscript" | "strikethrough";

const MARK_ORDER: readonly Mark[] = ["bold", "italic", "strikethrough", "code", "subscript", "superscript", "link"];

/** A stretch of text with one combination of marks. */
export interface FormatRun {
  marks: Mark[];
  text: string;
}

export interface ParsedParagraph {
  text: string;
  /** Formatting runs: adjacent runs with the same marks merged, whitespace-only plain runs dropped. */
  runs: FormatRun[];
}

export interface ParsedLink {
  href: string;
  text: string;
}

export interface ParsedBody {
  paragraphs: ParsedParagraph[];
  /** Paragraphs joined with a blank line */
  text: string;
  /** Text of each bold span */
  bold: string[];
  /** Text of each italic span */
  italic: string[];
  links: ParsedLink[];
  /** URLs written as plain text (not inside a link) */
  bareUrls: string[];
  /** Email addresses written as plain text (not inside a link) */
  bareEmails: string[];
  /** Plain text with bare URLs and emails blanked out, for number extraction */
  numberText: string;
}

const URL_PATTERN = /https?:\/\/[^\s<>]+/gi;

/** `text` without a run of trailing characters in `chars` (a loop: a `/[…]+$/` regex is quadratic on long runs). */
export function trimEndChars(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}

function trimUrl(url: string): string {
  return trimEndChars(url, ".,;:!?'\")]}");
}

const isLocalChar = (c: number) => isAsciiAlnum(c) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45; // . _ % + -
const isDomainChar = (c: number) => isAsciiAlnum(c) || c === 46 || c === 45; // . -
const isAsciiLetter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isAsciiAlnum = (c: number) => isAsciiLetter(c) || (c >= 48 && c <= 57);

/**
 * Email addresses in plain text as `[start, end)` ranges: what the regular expression
 * `/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g` matches, found in linear time (the regex
 * backtracks quadratically on a long word without `@`).
 */
export function findEmails(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  let from = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    // The local part: the run of local characters just before the @ (none of them is an @).
    let start = at;
    while (start > from && isLocalChar(text.charCodeAt(start - 1))) start--;
    if (start === at) continue;
    // The domain: the longest run of domain characters, backed off to its last `.` + 2 or more letters.
    let end = at + 1;
    while (end < text.length && isDomainChar(text.charCodeAt(end))) end++;
    let match = -1;
    for (let dot = end - 1, letters = 0; dot >= at + 2; dot--) {
      const c = text.charCodeAt(dot);
      if (c === 46 && letters >= 2) {
        match = dot + 1 + letters;
        break;
      }
      letters = isAsciiLetter(c) ? letters + 1 : 0;
    }
    if (match < 0) continue;
    found.push([start, match]);
    from = match;
  }
  return found;
}

interface Walker {
  bold: string[];
  italic: string[];
  links: ParsedLink[];
  bareUrls: string[];
  bareEmails: string[];
  numberText: string[];
}

function addPlain(w: Walker, text: string, inLink: boolean): void {
  if (inLink) {
    w.numberText.push(text);
    return;
  }
  const urls: string[] = [];
  let rest = text.replace(URL_PATTERN, (m) => {
    urls.push(trimUrl(m));
    return " ";
  });
  const emails: string[] = [];
  const ranges = findEmails(rest);
  if (ranges.length) {
    let blanked = "";
    let last = 0;
    for (const [start, end] of ranges) {
      emails.push(trimEndChars(rest.slice(start, end), "."));
      blanked += rest.slice(last, start) + " ";
      last = end;
    }
    rest = blanked + rest.slice(last);
  }
  w.bareUrls.push(...urls);
  w.bareEmails.push(...emails);
  w.numberText.push(rest);
}

function sortMarks(marks: Iterable<Mark>): Mark[] {
  const set = new Set(marks);
  return MARK_ORDER.filter((m) => set.has(m));
}

function sameMarks(a: Mark[], b: Mark[]): boolean {
  return a.length === b.length && a.every((m, i) => m === b[i]);
}

const HTML_MARK: Record<string, Mark> = { sub: "subscript", sup: "superscript", s: "strikethrough", del: "strikethrough" };

function readInline(children: Token[], w: Walker): ParsedParagraph {
  const active = new Map<Mark, number>();
  const open = (m: Mark) => active.set(m, (active.get(m) ?? 0) + 1);
  const close = (m: Mark) => {
    const n = (active.get(m) ?? 0) - 1;
    if (n > 0) active.set(m, n);
    else active.delete(m);
  };

  let text = "";
  const runs: FormatRun[] = [];
  const spanStack: Array<{ mark: "bold" | "italic" | "link"; start: number; href?: string }> = [];

  const emit = (chunk: string, extra?: Mark) => {
    if (chunk === "") return;
    text += chunk;
    const marks = sortMarks(extra ? [...active.keys(), extra] : active.keys());
    const last = runs[runs.length - 1];
    if (last && sameMarks(last.marks, marks)) last.text += chunk;
    else runs.push({ marks, text: chunk });
  };

  for (const t of children) {
    switch (t.type) {
      case "text":
        emit(t.content);
        addPlain(w, t.content, active.has("link"));
        break;
      case "code_inline":
        emit(t.content, "code");
        addPlain(w, t.content, active.has("link"));
        break;
      case "softbreak":
        emit(" ");
        w.numberText.push(" ");
        break;
      case "hardbreak":
        emit("\n");
        w.numberText.push("\n");
        break;
      case "strong_open":
        open("bold");
        spanStack.push({ mark: "bold", start: text.length });
        break;
      case "em_open":
        open("italic");
        spanStack.push({ mark: "italic", start: text.length });
        break;
      case "link_open":
        open("link");
        spanStack.push({ mark: "link", start: text.length, href: String(t.attrGet("href") ?? "") });
        break;
      case "strong_close":
      case "em_close":
      case "link_close": {
        const mark = t.type === "strong_close" ? "bold" : t.type === "em_close" ? "italic" : "link";
        close(mark);
        const idx = spanStack.map((s) => s.mark).lastIndexOf(mark);
        if (idx >= 0) {
          const [span] = spanStack.splice(idx, 1);
          const spanText = text.slice(span.start);
          if (mark === "bold") w.bold.push(spanText);
          else if (mark === "italic") w.italic.push(spanText);
          else w.links.push({ href: span.href ?? "", text: spanText });
        }
        break;
      }
      case "html_inline": {
        const tag = /^<(\/?)([a-z]+)[\s>/]/i.exec(t.content);
        const mark = tag ? HTML_MARK[tag[2].toLowerCase()] : undefined;
        if (mark) (tag![1] ? close : open)(mark);
        break;
      }
      case "image":
        // Alt text isn't visible prose; leave it out.
        break;
      default:
        break;
    }
  }

  const visible = runs.filter((r) => r.marks.length > 0 || r.text.trim() !== "");
  const merged: FormatRun[] = [];
  for (const r of visible) {
    const last = merged[merged.length - 1];
    if (last && sameMarks(last.marks, r.marks)) last.text += r.text;
    else merged.push({ ...r });
  }
  return { text, runs: merged };
}

function plainParagraph(text: string, w: Walker): ParsedParagraph {
  addPlain(w, text, false);
  return { text, runs: text.trim() ? [{ marks: [], text }] : [] };
}

/**
 * Parse a variant body according to its segment kind:
 * - `code`: literal text, one paragraph.
 * - `raw`: any CommonMark blocks; each block is a paragraph.
 * - others: inline CommonMark, paragraphs separated by blank lines.
 */
export function parseBody(body: string, kind: SegmentKind = "paragraph"): ParsedBody {
  const w: Walker = { bold: [], italic: [], links: [], bareUrls: [], bareEmails: [], numberText: [] };
  const paragraphs: ParsedParagraph[] = [];
  const sep = () => w.numberText.push("\n\n");

  if (kind === "code") {
    if (body.trim() !== "") paragraphs.push(plainParagraph(body, w));
  } else if (kind === "raw") {
    for (const t of parser().parse(body, {})) {
      if (t.type === "inline") {
        const p = readInline(t.children ?? [], w);
        if (p.text.trim() !== "") paragraphs.push(p);
      } else if (t.type === "fence" || t.type === "code_block") {
        if (t.content.trim() !== "") paragraphs.push(plainParagraph(t.content.replace(/\n$/, ""), w));
      } else continue;
      sep();
    }
  } else {
    for (const src of splitParagraphs(body)) {
      const [inline] = parser().parseInline(src, {});
      const p = readInline(inline?.children ?? [], w);
      if (p.text.trim() !== "") paragraphs.push(p);
      sep();
    }
  }

  return {
    paragraphs,
    text: paragraphs.map((p) => p.text).join("\n\n"),
    bold: w.bold,
    italic: w.italic,
    links: w.links,
    bareUrls: w.bareUrls,
    bareEmails: w.bareEmails,
    numberText: w.numberText.join(""),
  };
}

/** Plain text of a body, paragraphs separated by a blank line. */
export function plainText(body: string, kind: SegmentKind = "paragraph"): string {
  return parseBody(body, kind).text;
}
