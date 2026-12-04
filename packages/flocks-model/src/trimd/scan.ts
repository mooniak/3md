/**
 * Line-level scanning shared by the 3md parser and serializer.
 *
 * This is deliberately not a full CommonMark parser: it recognises only the
 * block constructs that map to segment kinds. Everything inside a body is left
 * to CommonMark.
 */

import type { SegmentAttrs, SegmentKind } from "../types";

export const SEPARATOR = "෴";
export const TODO = "{{todo}}";
export const EMPTY = "{{empty}}";
/** A page break block, on a line of its own (no text in any language). */
export const PAGEBREAK = "{{pagebreak}}";

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;

export const SEGMENT_ID = /^[A-Za-z0-9_-]+$/;

/**
 * Marker token keys this version defines (SPEC.md §8.7), besides the declared language tags and
 * `zxx`. A tool's own tokens must not use them; a reserved token with a value this version doesn't
 * define is ignored, with a warning.
 */
export const RESERVED_TOKENS: ReadonlySet<string> = new Set([
  "kind",
  "span",
  "mono",
  "multi",
  "stale",
  "machine",
  "level",
  "list",
  "delim",
  "latin",
  "start",
]);

/** Segment kinds a marker can set with `kind=` (the others come from the text). */
export const MARKER_KINDS: ReadonlySet<string> = new Set(["raw", "tab"]);

const isSpaceOrTab = (c: string | undefined) => c === " " || c === "\t";

/**
 * An ATX heading line: what `/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/` matches (level
 * from group 1, body from group 2), found without the regex: it backtracks quadratically on a heading
 * with a long run of spaces before a character other than `#`.
 */
export function matchHeading(line: string): { level: number; body: string } | null {
  let i = 0;
  while (i < 3 && line[i] === " ") i++;
  let level = 0;
  while (line[i + level] === "#") level++;
  if (level < 1 || level > 6) return null;
  let start = i + level;
  if (start === line.length) return { level, body: "" };
  if (!isSpaceOrTab(line[start])) return null;
  while (start < line.length && isSpaceOrTab(line[start])) start++;
  // The body ends before trailing spaces, or before a closing run of `#` that follows a space.
  let end = line.length;
  while (end > start && isSpaceOrTab(line[end - 1])) end--;
  let hashes = end;
  while (hashes > start && line[hashes - 1] === "#") hashes--;
  if (hashes < end) {
    let gap = hashes;
    while (gap > start && isSpaceOrTab(line[gap - 1])) gap--;
    if (gap < hashes) end = gap;
  }
  const body = line.slice(start, end);
  // `.` doesn't match line terminators.
  return /[\n\r\u2028\u2029]/.test(body) ? null : { level, body };
}

export interface Fence {
  ch: string;
  len: number;
}

export function fenceOpen(line: string): (Fence & { info: string }) | null {
  const m = FENCE_OPEN.exec(line);
  if (!m) return null;
  if (m[2][0] === "`" && m[3].includes("`")) return null;
  return { ch: m[2][0], len: m[2].length, info: m[3].trim() };
}

export function closesFence(line: string, fence: Fence): boolean {
  const m = FENCE_CLOSE.exec(line);
  return !!m && m[1][0] === fence.ch && m[1].length >= fence.len;
}

export function isBlank(line: string): boolean {
  return line.trim() === "";
}

export function isSeparatorLine(line: string): boolean {
  return line.trim() === SEPARATOR;
}

/** Width of leading whitespace, counting a tab as 4. */
export function indentWidth(line: string): number {
  let w = 0;
  for (const c of line) {
    if (c === " ") w += 1;
    else if (c === "\t") w += 4;
    else break;
  }
  return w;
}

// --- Escapes ---------------------------------------------------------------
// A body line that is exactly `෴`, `{{todo}}`, `{{empty}}` or `{{pagebreak}}` (optionally
// preceded by backslashes) gains one backslash when written and loses one
// when read.

const ESCAPABLE_LINE = /^(\\*)(෴|\{\{todo\}\}|\{\{empty\}\}|\{\{pagebreak\}\})$/;

export function escapeBodyLines(body: string): string {
  return body
    .split("\n")
    .map((l) => (ESCAPABLE_LINE.test(l) ? "\\" + l : l))
    .join("\n");
}

export function unescapeBodyLines(body: string): string {
  return body
    .split("\n")
    .map((l) => {
      const m = ESCAPABLE_LINE.exec(l);
      return m && m[1].length > 0 ? l.slice(1) : l;
    })
    .join("\n");
}

/** Same rule applied to a single inline part. */
export function escapePart(part: string): string {
  return ESCAPABLE_LINE.test(part) ? "\\" + part : part;
}

// --- Inline separators -----------------------------------------------------

function closingBackticks(text: string, from: number, run: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "`") {
      let r = 0;
      while (text[i + r] === "`") r++;
      if (r === run) return i;
      i += r;
    } else {
      i++;
    }
  }
  return -1;
}

/**
 * Positions of inline separators: single `~` characters that are not
 * backslash-escaped, not inside a code span, and not part of a `~~` run.
 */
export function findSeparators(text: string): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      i += 2;
    } else if (c === "`") {
      let run = 0;
      while (text[i + run] === "`") run++;
      const close = closingBackticks(text, i + run, run);
      i = close >= 0 ? close + run : i + run;
    } else if (c === "~") {
      let run = 0;
      while (text[i + run] === "~") run++;
      if (run === 1) out.push(i);
      i += run;
    } else {
      i++;
    }
  }
  return out;
}

export function splitAt(text: string, positions: number[]): string[] {
  const parts: string[] = [];
  let start = 0;
  for (const p of positions) {
    parts.push(text.slice(start, p).trim());
    start = p + 1;
  }
  parts.push(text.slice(start).trim());
  return parts;
}

/** True if any text line contains a `~` (so the inline form can't be used). */
export function hasTilde(text: string): boolean {
  return text.includes("~");
}

// --- Block constructs ------------------------------------------------------

export interface Construct {
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /** Body with block markup removed */
  body: string;
  /** Leading indent (list items) */
  indent: number;
  /** Index of the first line within the scanned lines */
  offset: number;
}

export function startsConstruct(line: string): boolean {
  return (
    matchHeading(line) !== null || LIST_ITEM.test(line) || QUOTE.test(line) || fenceOpen(line) !== null
  );
}

/**
 * Split a run of non-blank lines into block constructs. Blank lines are
 * allowed only inside fenced code.
 */
export function scanConstructs(lines: string[]): Construct[] {
  const out: Construct[] = [];
  let j = 0;
  while (j < lines.length) {
    const line = lines[j];
    const start = j;

    const fence = fenceOpen(line);
    if (fence) {
      j++;
      const body: string[] = [];
      while (j < lines.length && !closesFence(lines[j], fence)) body.push(lines[j++]);
      j++; // closing fence (or past the end)
      const attrs: SegmentAttrs = fence.info ? { info: fence.info } : {};
      out.push({ kind: "code", attrs, body: body.join("\n"), indent: 0, offset: start });
      continue;
    }

    const heading = matchHeading(line);
    if (heading) {
      j++;
      out.push({
        kind: "heading",
        attrs: { level: heading.level },
        body: heading.body,
        indent: 0,
        offset: start,
      });
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const indent = indentWidth(item[1]);
      const contentIndent = indent + item[2].length + item[3].length;
      const continuation = new RegExp(`^ {0,${contentIndent}}`);
      const body = [item[4]];
      j++;
      while (j < lines.length && !startsConstruct(lines[j]) && !isBlank(lines[j])) {
        body.push(lines[j++].replace(continuation, ""));
      }
      out.push({
        kind: "list_item",
        attrs: { ordered: /\d/.test(item[2]), depth: 0, ...(item[2].endsWith(")") ? { delim: "paren" as const } : {}) },
        body: body.join("\n"),
        indent,
        offset: start,
      });
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      let m: RegExpExecArray | null;
      while (j < lines.length && (m = QUOTE.exec(lines[j]))) {
        body.push(m[1]);
        j++;
      }
      out.push({ kind: "quote", attrs: {}, body: body.join("\n"), indent: 0, offset: start });
      continue;
    }

    const body: string[] = [];
    while (j < lines.length && !isBlank(lines[j]) && (j === start || !startsConstruct(lines[j]))) {
      body.push(lines[j++].replace(/^[ \t]+/, ""));
    }
    out.push({ kind: "paragraph", attrs: {}, body: body.join("\n"), indent: 0, offset: start });
  }
  return out;
}

// --- Markers ---------------------------------------------------------------

export interface Marker {
  id: string;
  tokens: Array<[string, string | null]>;
}

/**
 * The id and the rest of a marker line: what `/^<!--\s*@([A-Za-z0-9_-]+)(.*?)\s*-->$/` matches, found
 * without the regex (it backtracks quadratically on an unclosed marker followed by a long run of spaces).
 */
function matchMarker(line: string): [id: string, rest: string] | null {
  if (!line.startsWith("<!--") || !line.endsWith("-->")) return null;
  const inner = line.slice(4, Math.max(4, line.length - 3));
  let i = 0;
  while (i < inner.length && /\s/.test(inner[i])) i++;
  if (inner[i] !== "@") return null;
  const idStart = ++i;
  while (i < inner.length && /[A-Za-z0-9_-]/.test(inner[i])) i++;
  if (i === idStart) return null;
  // `.` doesn't match line terminators; the trailing `\s*` does.
  const rest = inner.slice(i).trimEnd();
  if (/[\n\r\u2028\u2029]/.test(rest)) return null;
  return [inner.slice(idStart, i), rest];
}

export function parseMarker(line: string): Marker | null {
  const m = matchMarker(line.trim());
  if (!m) return null;
  const rest = m[1].trim();
  const tokens: Array<[string, string | null]> = rest
    ? rest.split(/\s+/).map((t) => {
        const eq = t.indexOf("=");
        return eq < 0 ? [t, null] : [t.slice(0, eq), t.slice(eq + 1)];
      })
    : [];
  return { id: m[0], tokens };
}

/**
 * Split lines into variant groups at separator lines (outside fenced code).
 * Returns null if there are no separators.
 */
export function splitVariantLines(lines: string[]): string[][] | null {
  const groups: string[][] = [[]];
  let fence: Fence | null = null;
  let found = false;
  for (const line of lines) {
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      groups[groups.length - 1].push(line);
      continue;
    }
    if (isSeparatorLine(line)) {
      groups.push([]);
      found = true;
      continue;
    }
    const open = fenceOpen(line);
    if (open) fence = open;
    groups[groups.length - 1].push(line);
  }
  return found ? groups : null;
}

/** Drop leading and trailing blank lines. */
export function trimBlankLines(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && isBlank(lines[a])) a++;
  while (b > a && isBlank(lines[b - 1])) b--;
  return lines.slice(a, b);
}

/**
 * A segment's written lines, with the ones the parser would read as 3md structure instead of as the
 * block's text made literal: a segment marker (it would start a new segment, with its own id and
 * states) and, when `fences` is set (blocks other than code and raw), a code fence opening (it would
 * swallow the blocks after it). 3md has no escape for these lines, so a backslash goes before the `<`
 * or the fence: CommonMark reads `\<` and `` \` `` as the same literal characters, which is how the
 * editor (no HTML) shows the line anyway. `validate3md` reports such text.
 */
export function neutralizeStructureLines(text: string, fences: boolean): string {
  if (!text.includes("<!--") && !(fences && (text.includes("```") || text.includes("~~~")))) return text;
  return text
    .split("\n")
    .map((line) => {
      if (parseMarker(line)) return line.replace("<", "\\<");
      if (fences && fenceOpen(line)) return line.replace(/[`~]/, "\\$&");
      return line;
    })
    .join("\n");
}
