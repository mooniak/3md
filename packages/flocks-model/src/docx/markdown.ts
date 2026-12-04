/**
 * Formatted runs back to a CommonMark body: the inverse of `bodyParagraphs` (inline.ts).
 *
 * `bodyToBody(paragraphsToBody(bodyParagraphs(x)))` is stable, which is how the reader recognises
 * text an editor didn't change: both sides go through the same pipe, and an unchanged variant keeps
 * its stored body exactly (including markup a word processor can't show, such as `term:` links).
 */

import type { SegmentKind } from "../types";
import { isBreak, type Inline, type TextRun } from "./inline";

type MarkKey = "link" | "bold" | "italic" | "sub" | "sup";
const ORDER: readonly MarkKey[] = ["link", "bold", "italic", "sub", "sup"];

interface Open {
  key: MarkKey;
  href?: string;
}

function marksOf(run: TextRun): Open[] {
  const out: Open[] = [];
  for (const key of ORDER) {
    if (key === "link" ? run.href : run[key]) out.push(key === "link" ? { key, href: run.href } : { key });
  }
  return out;
}

const same = (a: Open, b: Open) => a.key === b.key && a.href === b.href;

function openMark(m: Open): string {
  switch (m.key) {
    case "link":
      return "[";
    case "bold":
      return "**";
    case "italic":
      return "*";
    case "sub":
      return "<sub>";
    case "sup":
      return "<sup>";
  }
}

function closeMark(m: Open): string {
  switch (m.key) {
    case "link": {
      const href = m.href ?? "";
      return /[\s()<>]/.test(href) ? `](<${href.replace(/[<>]/g, encodeURIComponent)}>)` : `](${href})`;
    }
    case "bold":
      return "**";
    case "italic":
      return "*";
    case "sub":
      return "</sub>";
    case "sup":
      return "</sup>";
  }
}

/** Escape text so CommonMark reads it back as the same characters. */
function escapeText(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`).replace(/&(?=#?[a-zA-Z0-9]+;)/g, "\\&");
}

/** Characters that would start a block at the beginning of a line. */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)([#>+=-])/, "$1\\$2")
    .replace(/^(\s*)(\d+)([.)])/, "$1$2\\$3");
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" ") && text.trim() !== "") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * Emphasis can't open after or close before whitespace in CommonMark, so whitespace at the edges of a
 * bold or italic run is moved outside it.
 */
function expelWhitespace(items: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const item of items) {
    if (isBreak(item) || item.code || !(item.bold || item.italic)) {
      out.push(item);
      continue;
    }
    // Leading whitespace, the rest, trailing whitespace (trimStart/trimEnd: linear, unlike a regex here).
    const text = item.text;
    const lead = text.length - text.trimStart().length;
    const middle = text.slice(lead).trimEnd();
    const trail = text.slice(lead + middle.length);
    const plain = (text: string): TextRun => ({ ...item, text, bold: undefined, italic: undefined });
    if (lead) out.push(plain(text.slice(0, lead)));
    if (middle) out.push({ ...item, text: middle });
    if (trail) out.push(plain(trail));
  }
  return out;
}

/** One paragraph of runs as CommonMark inline text. */
export function inlinesToMarkdown(items: Inline[]): string {
  let out = "";
  let lineStart = true;
  const stack: Open[] = [];
  const closeTo = (depth: number) => {
    while (stack.length > depth) out += closeMark(stack.pop()!);
  };

  for (const item of expelWhitespace(items)) {
    if (isBreak(item)) {
      closeTo(0);
      out += "\\\n";
      lineStart = true;
      continue;
    }
    const wanted = marksOf(item);
    let keep = 0;
    while (keep < stack.length && keep < wanted.length && same(stack[keep], wanted[keep])) keep++;
    closeTo(keep);
    for (const m of wanted.slice(keep)) {
      out += openMark(m);
      stack.push(m);
    }
    let text = item.code ? codeSpan(item.text) : escapeText(item.text);
    if (lineStart && stack.length === 0 && !item.code) text = escapeLineStart(text);
    out += text;
    lineStart = false;
  }
  closeTo(0);
  // A hard break at the very end means nothing in CommonMark.
  let end = out.length;
  while (end >= 2 && out.startsWith("\\\n", end - 2)) end -= 2;
  return out.slice(0, end).trim();
}

/** A variant's paragraphs as its body (see DATA_MODEL.md, "What a body may contain"). */
export function paragraphsToBody(paragraphs: Inline[][], kind: SegmentKind): string {
  if (kind === "code" || kind === "raw") {
    return paragraphs.map((p) => p.map((i) => (isBreak(i) ? "\n" : i.text)).join("")).join("\n");
  }
  const parts = paragraphs.map(inlinesToMarkdown).filter((p) => p !== "");
  if (kind === "paragraph") return parts.join("\n\n");
  return parts.join(" ");
}
