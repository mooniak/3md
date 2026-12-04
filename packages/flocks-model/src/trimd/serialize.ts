/**
 * Multilingual Markdown (MLMD, formerly 3md) v0.2 serializer. Writes `mlmd: "0.2"`.
 *
 * Guarantee (with markers on): parse3md(serialize3md(doc)).document deep-equals
 * `doc` for any document that passes validate3md, with version set to 0.2.
 */

import { stringify as stringifyYaml } from "yaml";
import { MONO_LANG, type LangCode } from "../languages";
import type { SegmentAttrs, SegmentKind } from "../types";
import { parseBody } from "./parse";
import { EMPTY, PAGEBREAK, TODO, escapeBodyLines, escapePart, hasTilde, neutralizeStructureLines } from "./scan";
import { LEGACY_VERSION_KEY, TRIMD_VERSION, VERSION_KEY, type TrimdDocument, type TrimdSegment, type TrimdVariant } from "./types";

export interface SerializeOptions {
  /**
   * Write segment markers (ids, workflow, stale flags). Default true.
   * Without markers the output is plain v0.1-style text: readable, but ids and
   * states do not survive a round trip. Markers that carry structure are still
   * written: tabs, `kind=raw` and `span` segments, and the segment after those.
   */
  markers?: boolean;
}

/** Inline form is used only when every variant fits on one short line. */
const INLINE_MAX = 80;
const SEP = "\n෴\n";

const blank = (): TrimdVariant => ({
  body: "",
  omitted: false,
  workflow: "draft",
  stale: false,
  origin: "human",
});

function placeholder(v: TrimdVariant): string | null {
  if (v.omitted) return EMPTY;
  if (v.body === "") return TODO;
  return null;
}

function prefixLines(kind: SegmentKind, attrs: SegmentAttrs, body: string): string {
  switch (kind) {
    case "heading": {
      const hashes = "#".repeat(attrs.level ?? 1);
      return body ? `${hashes} ${body}` : hashes;
    }
    case "list_item": {
      const indent = " ".repeat(3 * (attrs.depth ?? 0));
      // CommonMark has `1.` and `1)`; `(1)` is written `1)` with `delim=parens` in the marker.
      const marker = attrs.ordered ? (attrs.delim === "paren" || attrs.delim === "parens" ? "1) " : "1. ") : "- ";
      const hang = " ".repeat(indent.length + marker.length);
      return body
        .split("\n")
        .map((line, i) => (i === 0 ? indent + marker + line : hang + line))
        .join("\n");
    }
    case "quote":
      return body
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    default:
      return body;
  }
}

/** A numbered list item's numbering, for its marker (the depth and `1.` / `1)` are in the text). */
function listTokens(seg: TrimdSegment): string[] {
  const a = seg.attrs;
  if (seg.kind !== "list_item" || !a.ordered) return [];
  const tokens: string[] = [];
  if (a.format) tokens.push(`list=${a.format}`);
  if (a.delim === "parens") tokens.push("delim=parens");
  if (a.latin) tokens.push("latin");
  if (a.start !== undefined) tokens.push(`start=${a.start}`);
  return tokens;
}

function fenced(body: string, info: string | undefined): string {
  // The info string stays on the fence line; a backtick fence can't have a backtick in it, a tilde fence can.
  const oneLine = (info ?? "").replace(/[\r\n]+/g, " ");
  const ch = oneLine.includes("`") ? "~" : "`";
  const longest = Math.max(0, ...(body.match(ch === "`" ? /`+/g : /~+/g) ?? []).map((run) => run.length));
  const fence = ch.repeat(Math.max(3, longest + 1));
  return `${fence}${oneLine}\n${body}\n${fence}`;
}

interface SegmentText {
  text: string;
  inline: boolean;
}

/** The segment as written (before `neutralizeStructureLines`). */
export function segmentText(seg: TrimdSegment, langs: LangCode[]): SegmentText {
  if (seg.kind === "page_break") return { text: PAGEBREAK, inline: true };
  const mono = MONO_LANG in seg.variants;
  const variants = mono ? [seg.variants[MONO_LANG]] : langs.map((l) => seg.variants[l] ?? blank());
  const single = variants.length === 1;

  if (seg.kind === "code") {
    const chunks = variants.map((v) =>
      single ? fenced(v.body, seg.attrs.info) : placeholder(v) ?? fenced(v.body, seg.attrs.info)
    );
    return { text: chunks.join(SEP), inline: false };
  }

  if (seg.kind === "raw") {
    const chunks = variants.map((v) => placeholder(v) ?? escapeBodyLines(v.body));
    return { text: chunks.join(SEP), inline: false };
  }

  if (single) {
    const v = variants[0];
    const body = placeholder(v) ?? escapeBodyLines(v.body);
    return { text: prefixLines(seg.kind, seg.attrs, body), inline: !v.body.includes("\n") };
  }

  const inline = variants.every(
    (v) => v.omitted || (!v.body.includes("\n") && !hasTilde(v.body) && v.body.length <= INLINE_MAX)
  );
  if (inline) {
    const parts = variants.map((v) => placeholder(v) ?? escapePart(v.body));
    return { text: prefixLines(seg.kind, seg.attrs, parts.join("~")), inline: true };
  }

  const chunks = variants.map(
    (v) => placeholder(v) ?? prefixLines(seg.kind, seg.attrs, escapeBodyLines(v.body))
  );
  return { text: chunks.join(SEP), inline: false };
}

/** Would the parser read this text as a mono segment, with no mono/multi flag? */
function inferredMono(text: string, langs: LangCode[], region: string | null): boolean {
  const lines = region ? [`<!-- @probe ${region} -->`, ...text.split("\n")] : text.split("\n");
  let n = 0;
  const segments = parseBody(lines, 1, langs, [], () => `probe${n++}`);
  return segments.length > 0 && MONO_LANG in segments[0].variants;
}

const BLANK_LINE = /\n[ \t]*\n/;

/**
 * Segments that may contain blank lines need a marker that extends them to
 * the next marker: raw blocks, and paragraph segments holding several
 * paragraphs in some language (uneven paragraph counts).
 */
function regionToken(seg: TrimdSegment): string | null {
  if (seg.kind === "raw") return "kind=raw";
  if (seg.kind === "paragraph" && Object.values(seg.variants).some((v) => BLANK_LINE.test(v.body))) {
    return "span";
  }
  return null;
}

/** A tab block: `kind=tab`, and its level when it is a child tab. Its title is written like a paragraph. */
function tabTokens(seg: TrimdSegment): string[] {
  if (seg.kind !== "tab") return [];
  const level = seg.attrs.level ?? 1;
  return level > 1 ? ["kind=tab", `level=${level}`] : ["kind=tab"];
}

function markerLine(seg: TrimdSegment, text: string, langs: LangCode[]): string {
  const tokens = [`@${seg.id}`];
  const region = regionToken(seg);
  if (region) tokens.push(region);
  tokens.push(...tabTokens(seg));

  const mono = MONO_LANG in seg.variants;
  const inferred = inferredMono(text, langs, region);
  if (mono && !inferred) tokens.push("mono");
  if (!mono && inferred) tokens.push("multi");

  const keys = [...langs, MONO_LANG].filter((l) => seg.variants[l]);
  for (const lang of keys) {
    const wf = seg.variants[lang].workflow;
    if (wf !== "draft") tokens.push(`${lang}=${wf}`);
  }
  const stale = langs.filter((l) => seg.variants[l]?.stale);
  if (stale.length) tokens.push(`stale=${stale.join(",")}`);
  const machine = keys.filter((l) => seg.variants[l].origin === "machine");
  if (machine.length) tokens.push(`machine=${machine.join(",")}`);

  tokens.push(...listTokens(seg));

  for (const [key, value] of Object.entries(seg.extra)) {
    tokens.push(value === "" ? key : `${key}=${value}`);
  }
  return `<!-- ${tokens.join(" ")} -->`;
}

export function serialize3md(doc: TrimdDocument, options: SerializeOptions = {}): string {
  const markers = options.markers ?? true;

  // A Map, so keys like `__proto__`, `constructor` and `toString` are written like any other key.
  const frontmatter = new Map<string, unknown>([[VERSION_KEY, TRIMD_VERSION]]);
  if (doc.sourceLang && doc.sourceLang !== doc.langs[0]) frontmatter.set("source", doc.sourceLang);
  const titled = doc.langs.filter((l) => doc.title[l]);
  if (titled.length) frontmatter.set("title", Object.fromEntries(titled.map((l) => [l, doc.title[l]])));
  for (const [key, value] of Object.entries(doc.meta)) {
    // The version is written once, under `mlmd`; a legacy `3md` key in `meta` is dropped.
    if (!frontmatter.has(key) && key !== LEGACY_VERSION_KEY && key !== "source" && key !== "title") frontmatter.set(key, value);
  }

  const out = ["---", stringifyYaml(frontmatter).trimEnd(), "---", `{{langs|${doc.langs.join("|")}}}`];

  let prev: { kind: SegmentKind; inline: boolean } | null = null;
  let afterRegion = false;
  for (const seg of doc.segments) {
    const written = segmentText(seg, doc.langs);
    const { inline } = written;
    const text = seg.kind === "code" ? written.text : neutralizeStructureLines(written.text, seg.kind !== "raw");
    const tight =
      prev?.kind === "list_item" && seg.kind === "list_item" && (markers || (prev.inline && inline));
    if (!tight) out.push("");
    // Some markers carry structure, so they are written even without markers (SPEC.md §8.8): a tab
    // block is only a tab because of its marker, and a raw or span segment runs to the next marker,
    // so it and the segment after it keep theirs.
    const region = regionToken(seg) !== null;
    if (markers || seg.kind === "tab" || region || afterRegion) out.push(markerLine(seg, text, doc.langs));
    afterRegion = region;
    out.push(text);
    prev = { kind: seg.kind, inline };
  }
  return out.join("\n") + "\n";
}
