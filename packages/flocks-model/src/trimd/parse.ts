/**
 * Multilingual Markdown (MLMD, formerly 3md) parser: reads v0.2 (`mlmd: "0.2"`, or the legacy
 * `3md: "0.2"`) and v0.1 (no version key). See `spec/SPEC.md`.
 *
 * Never throws on content: problems are reported as issues and the text is
 * kept (usually as a mono segment) so nothing is lost.
 */

import { parse as parseYaml } from "yaml";
import { isValidLangCode, MONO_LANG, type LangCode } from "../languages";
import { isListDelim, isListFormat, MAX_LIST_DEPTH } from "../lists";
import { MAX_TAB_LEVEL, WORKFLOWS, type SegmentAttrs, type SegmentKind, type Workflow } from "../types";
import {
  EMPTY,
  MARKER_KINDS,
  PAGEBREAK,
  RESERVED_TOKENS,
  TODO,
  closesFence,
  fenceOpen,
  findSeparators,
  isBlank,
  parseMarker,
  scanConstructs,
  splitAt,
  splitVariantLines,
  trimBlankLines,
  unescapeBodyLines,
  type Construct,
  type Fence,
  type Marker,
} from "./scan";
import {
  LEGACY_VERSION_KEY,
  TRIMD_VERSION,
  UNVERSIONED,
  VERSION_KEY,
  type ParseResult,
  type TrimdDocument,
  type TrimdIssue,
  type TrimdSegment,
  type TrimdVariant,
} from "./types";

export interface ParseOptions {
  /** Id generator for segments without a marker. */
  idFactory?: () => string;
}

export function randomSegmentId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return "s" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

const LANGS_LINE = /^\{\{langs((?:\|[^|{}]*)+)\}\}$/;

interface PendingMarker {
  marker: Marker;
  line: number;
  kind: string | null;
  mono: boolean;
  multi: boolean;
  span: boolean;
  workflows: Record<string, Workflow>;
  stale: string[];
  machine: string[];
  /** Numbered list tokens (`list=`, `delim=`, `latin`, `start=`) */
  list: SegmentAttrs;
  /** `kind=tab`: the tab's level (`level=2`, `level=3` for child tabs) */
  level: number | null;
  extra: Record<string, string>;
}

class BodyParser {
  readonly segments: TrimdSegment[] = [];
  private readonly usedIds = new Set<string>();
  private pending: PendingMarker | null = null;
  private listStack: number[] = [];

  constructor(
    private readonly langs: LangCode[],
    private readonly issues: TrimdIssue[],
    private readonly newId: () => string
  ) {}

  private issue(line: number, severity: TrimdIssue["severity"], code: string, message: string) {
    this.issues.push({ line, severity, code, message });
  }

  // --- Markers -------------------------------------------------------------

  setMarker(marker: Marker, line: number) {
    if (this.pending) {
      this.issue(this.pending.line, "warning", "orphan-marker", `Marker @${this.pending.marker.id} has no content`);
    }
    const known = new Set([...this.langs, MONO_LANG]);
    const p: PendingMarker = {
      marker,
      line,
      kind: null,
      mono: false,
      multi: false,
      span: false,
      workflows: {},
      stale: [],
      machine: [],
      list: {},
      level: null,
      extra: {},
    };
    for (const [key, value] of marker.tokens) {
      if (key === "kind" && value !== null && MARKER_KINDS.has(value)) p.kind = value;
      else if (key === "mono" && value === null) p.mono = true;
      else if (key === "multi" && value === null) p.multi = true;
      else if (key === "span" && value === null) p.span = true;
      else if (key === "stale" && value) p.stale = value.split(",").filter(Boolean);
      else if (key === "machine" && value) p.machine = value.split(",").filter(Boolean);
      else if (key === "list" && isListFormat(value)) p.list.format = value;
      else if (key === "delim" && isListDelim(value)) p.list.delim = value;
      else if (key === "latin" && value === null) p.list.latin = true;
      else if (key === "start" && value === "continue") p.list.start = "continue";
      else if (key === "start" && value !== null && /^\d{1,9}$/.test(value)) p.list.start = Number(value);
      else if (key === "level" && value !== null && /^[1-9]$/.test(value)) p.level = Math.min(MAX_TAB_LEVEL, Number(value));
      else if (known.has(key) && value && (WORKFLOWS as readonly string[]).includes(value)) {
        p.workflows[key] = value as Workflow;
      } else if (!RESERVED_TOKENS.has(key) && !known.has(key)) {
        p.extra[key] = value ?? "";
      } else {
        this.issue(line, "warning", "bad-marker-token", `Ignoring marker token "${key}${value === null ? "" : "=" + value}"`);
      }
    }
    this.pending = p;
  }

  /**
   * `kind=raw` and `span` segments run until the next marker and may contain
   * blank lines (several paragraphs per language, tables, …).
   */
  get pendingRegion(): "raw" | "span" | null {
    if (this.pending?.kind === "raw") return "raw";
    if (this.pending?.span) return "span";
    return null;
  }

  finish() {
    if (this.pending) {
      this.issue(this.pending.line, "warning", "orphan-marker", `Marker @${this.pending.marker.id} has no content`);
      this.pending = null;
    }
  }

  // --- Segment construction ------------------------------------------------

  private listDepth(indent: number): number {
    const st = this.listStack;
    if (st.length === 0) {
      const d = Math.min(MAX_LIST_DEPTH, Math.round(indent / 3));
      this.listStack = [...Array.from({ length: d }, (_, k) => k * 3), indent];
      return d;
    }
    while (st.length && st[st.length - 1] > indent) st.pop();
    if (!st.length || st[st.length - 1] < indent) st.push(indent);
    return Math.min(MAX_LIST_DEPTH, st.length - 1);
  }

  private push(
    kind: SegmentKind,
    attrs: SegmentAttrs,
    indent: number,
    variants: Record<string, TrimdVariant>,
    line: number
  ) {
    const p = this.pending;
    this.pending = null;

    let id = p?.marker.id;
    if (id && this.usedIds.has(id)) {
      this.issue(line, "error", "duplicate-id", `Duplicate segment id @${id}; a new id was assigned`);
      id = undefined;
    }
    if (!id) {
      do id = this.newId();
      while (this.usedIds.has(id));
    }
    this.usedIds.add(id);

    if (p?.kind === "tab") {
      // `kind=tab`: the line under the marker is the tab's title, written like a paragraph.
      if (kind === "paragraph") {
        kind = "tab";
        attrs = p.level && p.level > 1 ? { level: p.level } : {};
      } else {
        this.issue(line, "warning", "bad-tab", `Marker @${p.marker.id} says kind=tab, but its text isn't a single title line; read as ${kind}`);
      }
    }

    if (kind === "list_item") {
      attrs = { ...attrs, depth: this.listDepth(indent) };
      // Numbering from the marker (only for numbered items; it wins over the `)` in the text).
      if (attrs.ordered) attrs = { ...attrs, ...(p?.list ?? {}) };
      else delete attrs.delim;
    } else {
      this.listStack = [];
    }

    if (p) {
      for (const [lang, v] of Object.entries(variants)) {
        if (p.workflows[lang]) v.workflow = p.workflows[lang];
        if (p.stale.includes(lang)) v.stale = true;
        if (p.machine.includes(lang)) v.origin = "machine";
      }
    }

    this.segments.push({ id, kind, attrs, variants, extra: p?.extra ?? {} });
  }

  private forced(): { mono: boolean; multi: boolean } {
    return { mono: !!this.pending?.mono, multi: !!this.pending?.multi };
  }

  /** A single-variant body: either the one declared language, or mono. */
  private single(body: string, mono: boolean, code: boolean): Record<string, TrimdVariant> {
    const v = code ? variant(body) : fromPart(body);
    return mono ? { [MONO_LANG]: v } : { [this.langs[0]]: v };
  }

  /** Inline (`~`) form or mono, for one construct from a chunk. */
  private construct(c: Construct, line: number) {
    const n = this.langs.length;
    const { mono: forceMono, multi: forceMulti } = this.forced();
    let variants: Record<string, TrimdVariant>;

    if (c.kind === "code") {
      variants = this.single(c.body, !(forceMulti && n === 1), true);
    } else if (n === 1) {
      variants = this.single(c.body, forceMono, false);
    } else if (forceMono) {
      variants = this.single(c.body, true, false);
    } else {
      const seps = findSeparators(c.body);
      if (c.body.includes("\n")) {
        if (seps.length) {
          this.issue(line, "warning", "inline-multiline", "Inline separators (~) only work on single-line blocks; kept as language-neutral text");
        }
        variants = this.single(c.body, true, false);
      } else if (seps.length === n - 1) {
        if (separatorInLinkText(c.body, seps)) {
          this.issue(line, "warning", "link-separators", "A separator (~) inside link text or image alt text splits the link; write one link per language ([a](url)~[b](url))");
        }
        const parts = splitAt(c.body, seps);
        variants = Object.fromEntries(this.langs.map((l, k) => [l, fromPart(parts[k])]));
      } else {
        if (seps.length) {
          this.issue(line, "warning", "separator-count", `Expected ${n - 1} separators (~) but found ${seps.length}; kept as language-neutral text`);
        }
        variants = this.single(c.body, true, false);
      }
    }
    this.push(c.kind, c.attrs, c.indent, variants, line);
  }

  /** Block (`෴`) form: one group of lines per language. */
  private blockForm(groups: string[][], line: number, region: "raw" | "span" | null) {
    const n = this.langs.length;
    if (groups.length !== n) {
      this.issue(line, "error", "variant-count", `Expected ${n} language variants separated by ෴ but found ${groups.length}; kept as language-neutral text`);
      const text = groups.map((g) => g.join("\n")).join("\n෴\n");
      this.push("raw", {}, 0, { [MONO_LANG]: variant(text) }, line);
      return;
    }

    const texts = groups.map((g) => trimBlankLines(g).join("\n"));
    if (region) {
      const kind = region === "span" && texts.every((t) => isPlaceholder(t) || isParagraphs(t)) ? "paragraph" : "raw";
      this.push(kind, {}, 0, this.multi(texts.map(fromBlockText)), line);
      return;
    }

    // Every non-placeholder variant must have the same sequence of block
    // shapes. One shape → one segment; several (e.g. a whole list written per
    // language) → one aligned segment per block. Otherwise → raw.
    const scanned = texts.map((text) => (isPlaceholder(text) ? null : scanConstructs(text.split("\n"))));
    const reference = scanned.find((s): s is Construct[] => s !== null);

    if (!reference) {
      this.push("paragraph", {}, 0, this.multi(texts.map(fromPart)), line);
      return;
    }
    const agree = scanned.every(
      (s) => s === null || (s.length === reference.length && s.every((c, k) => sameShape(c, reference[k])))
    );
    if (!agree) {
      this.push("raw", {}, 0, this.multi(texts.map(fromBlockText)), line);
      return;
    }

    reference.forEach((shape, k) => {
      const variants = scanned.map((s, langIndex) => {
        if (s === null) return fromPart(texts[langIndex]);
        return shape.kind === "code" ? variant(s[k].body) : fromBlockText(s[k].body);
      });
      this.push(shape.kind, shape.attrs, shape.indent, this.multi(variants), line + shape.offset);
    });
  }

  private multi(variants: TrimdVariant[]): Record<string, TrimdVariant> {
    return Object.fromEntries(this.langs.map((l, k) => [l, variants[k]]));
  }

  /** A page break (`{{pagebreak}}` on a line of its own): a block with no variants. */
  private pageBreak(line: number) {
    this.listStack = [];
    this.push("page_break", {}, 0, {}, line);
  }

  /** A run of non-blank lines between blank lines and/or markers. */
  chunk(lines: string[], startLine: number) {
    const groups = splitVariantLines(lines);
    const breaks = groups ? [] : pageBreakLines(lines);
    if (breaks.length) {
      // Page breaks (outside fenced code) cut the chunk: the lines around them are read as chunks of their own.
      let from = 0;
      for (const k of breaks) {
        if (k > from) this.chunk(lines.slice(from, k), startLine + from);
        this.pageBreak(startLine + k);
        from = k + 1;
      }
      if (from < lines.length) this.chunk(lines.slice(from), startLine + from);
      return;
    }
    if (groups) {
      this.blockForm(groups, startLine, null);
      return;
    }
    for (const c of scanConstructs(lines)) {
      this.construct(c, startLine + c.offset);
    }
  }

  /** The content of a `kind=raw` or `span` marker: may contain blank lines. */
  region(lines: string[], startLine: number, region: "raw" | "span") {
    const trimmed = trimBlankLines(lines);
    if (trimmed.length === 0) return;
    const groups = splitVariantLines(trimmed);
    if (groups) {
      this.blockForm(groups, startLine, region);
      return;
    }
    const { mono: forceMono } = this.forced();
    const mono = this.langs.length > 1 || forceMono;
    const text = trimmed.join("\n");
    const kind = region === "span" && isParagraphs(text) ? "paragraph" : "raw";
    this.push(kind, {}, 0, this.single(text, mono, false), startLine);
  }
}

/**
 * Whether a separator falls inside the text of a link or the alt text of an image (`[a~b~c](url)`,
 * `![a~b~c](img.png)`): 3md 0.1 allowed it, but splitting there breaks the link (SPEC.md §12).
 */
function separatorInLinkText(body: string, seps: number[]): boolean {
  const LINK = /!?\[([^\]\n]*)\]\(/g;
  for (let m = LINK.exec(body); m; m = LINK.exec(body)) {
    const from = m.index + m[0].indexOf("[") + 1;
    const to = from + m[1].length;
    if (seps.some((k) => k >= from && k < to)) return true;
  }
  return false;
}

/** Indexes of the `{{pagebreak}}` lines outside fenced code. */
function pageBreakLines(lines: string[]): number[] {
  const out: number[] = [];
  let fence: Fence | null = null;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else if (line === PAGEBREAK) {
      out.push(k);
    } else {
      fence = fenceOpen(line);
    }
  }
  return out;
}

function variant(body: string, omitted = false): TrimdVariant {
  return { body, omitted, workflow: "draft", stale: false, origin: "human" };
}

function isPlaceholder(text: string): boolean {
  return text === TODO || text === EMPTY;
}

/** Map `{{todo}}`/`{{empty}}` placeholders and remove a single escaping backslash. */
function fromPart(part: string): TrimdVariant {
  if (part === TODO) return variant("");
  if (part === EMPTY) return variant("", true);
  return variant(unescapeBodyLines(part));
}

function fromBlockText(text: string): TrimdVariant {
  return isPlaceholder(text) ? fromPart(text) : variant(unescapeBodyLines(text));
}

/** True if the text is one or more plain paragraphs separated by blank lines. */
function isParagraphs(text: string): boolean {
  const chunks: string[][] = [[]];
  for (const line of text.split("\n")) {
    if (isBlank(line)) chunks.push([]);
    else chunks[chunks.length - 1].push(line);
  }
  return chunks
    .filter((c) => c.length > 0)
    .every((c) => {
      const constructs = scanConstructs(c);
      return constructs.length === 1 && constructs[0].kind === "paragraph";
    });
}

function sameShape(a: Construct, b: Construct): boolean {
  return (
    a.kind === b.kind &&
    a.indent === b.indent &&
    a.attrs.level === b.attrs.level &&
    a.attrs.ordered === b.attrs.ordered &&
    a.attrs.info === b.attrs.info
  );
}

/** Parse the body (everything after the `{{langs}}` line). */
export function parseBody(
  lines: string[],
  firstLineNumber: number,
  langs: LangCode[],
  issues: TrimdIssue[],
  newId: () => string
): TrimdSegment[] {
  const p = new BodyParser(langs, issues, newId);
  let chunk: string[] = [];
  let chunkStart = 0;
  let fence: Fence | null = null;

  const flush = () => {
    if (chunk.length) p.chunk(chunk, chunkStart);
    chunk = [];
  };

  for (let k = 0; k < lines.length; k++) {
    const line = lines[k];
    const lineNo = firstLineNumber + k;

    if (!fence) {
      const marker = parseMarker(line);
      if (marker) {
        flush();
        p.setMarker(marker, lineNo);
        const region = p.pendingRegion;
        if (region) {
          let end = k + 1;
          while (end < lines.length && !parseMarker(lines[end])) end++;
          p.region(lines.slice(k + 1, end), lineNo + 1, region);
          k = end - 1;
        }
        continue;
      }
      if (isBlank(line)) {
        flush();
        continue;
      }
    }

    if (!chunk.length) chunkStart = lineNo;
    chunk.push(line);

    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else {
      fence = fenceOpen(line);
    }
  }
  flush();
  p.finish();
  return p.segments;
}

function readTitle(
  raw: unknown,
  langs: LangCode[],
  sourceLang: LangCode
): Record<LangCode, string> {
  if (typeof raw === "string") return { [sourceLang]: raw };
  if (!raw || typeof raw !== "object") return {};
  const title: Record<LangCode, string> = {};
  for (const lang of langs) {
    const value = (raw as Record<string, unknown>)[lang];
    if (typeof value === "string" && value !== "") title[lang] = value;
  }
  return title;
}

// -- Frontmatter ------------------------------------------------------------------------------
// A 3md file may come from anyone: the YAML is read as plain data only.

const MAX_FRONTMATTER = 64 * 1024;

/**
 * YAML 1.2 core schema with no extra tags: YAML 1.1 tags (`!!binary`, `!!set`, `!!timestamp`, ...)
 * aren't resolved into objects, merge keys aren't applied, and aliases are capped (alias bombs).
 */
const YAML_OPTIONS = { schema: "core" as const, customTags: [], resolveKnownTags: false, merge: false, uniqueKeys: true, maxAliasCount: 20 };

/** Plain JSON-like data: strings, finite numbers, booleans, null, arrays and plain mappings. */
function isPlainValue(value: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((v) => isPlainValue(v, depth + 1));
  if (typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Object.values(value).every((v) => isPlainValue(v, depth + 1));
}

/**
 * The top-level mapping as a plain object. Keys are copied as own properties (`__proto__` and
 * `constructor` included, never as prototypes); values that aren't plain data are dropped.
 */
function plainMapping(value: Record<string, unknown>, issues: TrimdIssue[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (!isPlainValue(v)) {
      issues.push({ line: 2, severity: "warning", code: "frontmatter-value", message: `Frontmatter key "${key}" isn't plain data; it was left out` });
      continue;
    }
    Object.defineProperty(out, key, { value: v, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

// -- Version ----------------------------------------------------------------------------------

const VERSION_VALUE = /^(\d+)\.(\d+)$/;

/** A version value as a string: `"0.2"`, or an unquoted YAML number (`0.2`). */
function versionString(value: unknown): string | null {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * The version a file declares (SPEC.md §3.1): `mlmd`, else the legacy `3md`, else 0.1. A value
 * that isn't `<major>.<minor>`, or a version newer than this reader's, is read as this reader's
 * version, with a warning.
 */
function readVersion(meta: Record<string, unknown>, issues: TrimdIssue[]): string {
  const hasKey = (key: string) => Object.prototype.hasOwnProperty.call(meta, key);
  const key = hasKey(VERSION_KEY) ? VERSION_KEY : hasKey(LEGACY_VERSION_KEY) ? LEGACY_VERSION_KEY : null;
  if (!key) return UNVERSIONED;

  const version = versionString(meta[key]);
  if (key === VERSION_KEY && hasKey(LEGACY_VERSION_KEY) && versionString(meta[LEGACY_VERSION_KEY]) !== version) {
    issues.push({ line: 0, severity: "warning", code: "version-conflict", message: `Frontmatter has both "${VERSION_KEY}" and "${LEGACY_VERSION_KEY}" with different versions; using "${VERSION_KEY}"` });
  }
  const m = version === null ? null : VERSION_VALUE.exec(version);
  if (!m) {
    issues.push({ line: 0, severity: "warning", code: "bad-version", message: `Frontmatter "${key}" should be a version like "${TRIMD_VERSION}"; read as ${TRIMD_VERSION}` });
    return TRIMD_VERSION;
  }
  const [major, minor] = TRIMD_VERSION.split(".").map(Number);
  if (Number(m[1]) > major || (Number(m[1]) === major && Number(m[2]) > minor)) {
    issues.push({ line: 0, severity: "warning", code: "newer-version", message: `This file is Multilingual Markdown ${version}, newer than this reader (${TRIMD_VERSION}); parts of it may be read as plain text` });
  }
  return version!;
}

export function parse3md(source: string, options: ParseOptions = {}): ParseResult {
  const issues: TrimdIssue[] = [];
  const newId = options.idFactory ?? randomSegmentId;
  const lines = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");

  // Frontmatter
  let i = 0;
  let meta: Record<string, unknown> = {};
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end < 0) {
      issues.push({ line: 1, severity: "error", code: "frontmatter-unclosed", message: "Frontmatter is not closed with ---" });
    } else {
      const yaml = lines.slice(1, end).join("\n");
      try {
        if (yaml.length > MAX_FRONTMATTER) {
          issues.push({ line: 2, severity: "error", code: "frontmatter-too-large", message: `Frontmatter is larger than ${MAX_FRONTMATTER / 1024} KB; it was left out` });
        } else {
          const value: unknown = parseYaml(yaml, YAML_OPTIONS);
          if (value && typeof value === "object" && !Array.isArray(value)) {
            meta = plainMapping(value as Record<string, unknown>, issues);
          } else if (value != null) {
            issues.push({ line: 2, severity: "error", code: "frontmatter-invalid", message: "Frontmatter must be a YAML mapping" });
          }
        }
      } catch (e) {
        issues.push({ line: 2, severity: "error", code: "frontmatter-invalid", message: `Invalid YAML: ${(e as Error).message}` });
      }
      i = end + 1;
    }
  }

  // Language declaration
  while (i < lines.length && isBlank(lines[i])) i++;
  const langsMatch = LANGS_LINE.exec(lines[i]?.trim() ?? "");
  const version = readVersion(meta, issues);
  delete meta[VERSION_KEY];
  delete meta[LEGACY_VERSION_KEY];

  if (!langsMatch) {
    issues.push({ line: i + 1, severity: "error", code: "missing-langs", message: "Expected a language declaration like {{langs|si|ta|en}}" });
    return { document: { version, langs: [], sourceLang: "", title: {}, meta, segments: [] }, issues };
  }

  const langs: LangCode[] = [];
  for (const code of langsMatch[1].slice(1).split("|")) {
    if (!isValidLangCode(code)) {
      issues.push({ line: i + 1, severity: "error", code: "invalid-lang", message: `"${code}" is not a lowercase BCP-47 language tag` });
    } else if (code === MONO_LANG) {
      issues.push({ line: i + 1, severity: "error", code: "reserved-lang", message: `"${MONO_LANG}" is reserved for language-neutral content` });
    } else if (langs.includes(code)) {
      issues.push({ line: i + 1, severity: "error", code: "duplicate-lang", message: `Language "${code}" is declared twice` });
    } else {
      langs.push(code);
    }
  }
  if (langs.length === 0) {
    return { document: { version, langs, sourceLang: "", title: {}, meta, segments: [] }, issues };
  }

  let sourceLang = langs[0];
  if (meta.source !== undefined) {
    if (typeof meta.source === "string" && langs.includes(meta.source)) {
      sourceLang = meta.source;
    } else {
      issues.push({ line: 0, severity: "warning", code: "bad-source", message: `Frontmatter source "${String(meta.source)}" is not a declared language; using "${sourceLang}"` });
    }
  }
  const title = readTitle(meta.title, langs, sourceLang);
  delete meta.source;
  delete meta.title;

  const segments = parseBody(lines.slice(i + 1), i + 2, langs, issues, newId);
  const document: TrimdDocument = { version, langs, sourceLang, title, meta, segments };
  return { document, issues };
}
