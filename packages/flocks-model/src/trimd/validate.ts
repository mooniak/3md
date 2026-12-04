/**
 * Structural validation of a Multilingual Markdown (MLMD, formerly 3md) document, or anything
 * mapped to one. A document with no errors serializes and re-parses without loss. The codes and
 * the rules they check are listed in `spec/SPEC.md` §13.3.
 */

import { isValidLangCode, MONO_LANG } from "../languages";
import { MAX_LIST_DEPTH } from "../lists";
import { MAX_TAB_LEVEL, SEGMENT_KINDS, WORKFLOWS } from "../types";
import { fenceOpen, parseMarker, RESERVED_TOKENS, SEGMENT_ID, startsConstruct } from "./scan";
import { segmentText } from "./serialize";
import { LEGACY_VERSION_KEY, VERSION_KEY, type TrimdDocument, type TrimdIssue } from "./types";

const TOKEN = /^[^\s=]+$/;
const TOKEN_VALUE = /^[^\s]*$/;
/** Frontmatter keys the writer takes from the document's own fields, so `meta` can't hold them. */
const FIELD_KEYS = [VERSION_KEY, LEGACY_VERSION_KEY, "source", "title"];
/** Kinds whose text is a single block. Paragraph segments may hold several paragraphs. */
const SINGLE_BLOCK_KINDS = new Set(["heading", "list_item", "quote", "tab"]);

export function validate3md(doc: TrimdDocument): TrimdIssue[] {
  const issues: TrimdIssue[] = [];
  const err = (code: string, message: string) => issues.push({ line: 0, severity: "error", code, message });
  const warn = (code: string, message: string) => issues.push({ line: 0, severity: "warning", code, message });

  if (doc.langs.length === 0) err("no-langs", "A document needs at least one language");
  const seenLangs = new Set<string>();
  for (const lang of doc.langs) {
    if (!isValidLangCode(lang)) err("invalid-lang", `"${lang}" is not a lowercase BCP-47 tag`);
    if (lang === MONO_LANG) err("reserved-lang", `"${MONO_LANG}" cannot be declared`);
    if (seenLangs.has(lang)) err("duplicate-lang", `Language "${lang}" is declared twice`);
    seenLangs.add(lang);
  }
  if (doc.langs.length && !doc.langs.includes(doc.sourceLang)) {
    err("bad-source", `Source language "${doc.sourceLang}" is not declared`);
  }

  // Frontmatter (SPEC.md §3)
  for (const key of FIELD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(doc.meta, key)) {
      warn("meta-field-key", `Frontmatter key "${key}" in meta is not written; it comes from the document (version, source, title)`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(doc.meta, "status")) {
    warn("deprecated-status", `Frontmatter "status" (3md 0.1) is deprecated; per-segment states in markers replace it`);
  }

  const ids = new Set<string>();
  let prevDepth: number | null = null;

  doc.segments.forEach((seg, index) => {
    const where = `Segment ${index + 1} (@${seg.id})`;
    if (!SEGMENT_ID.test(seg.id)) err("bad-id", `${where}: id must match [A-Za-z0-9_-]+`);
    if (ids.has(seg.id)) err("duplicate-id", `${where}: duplicate id`);
    ids.add(seg.id);

    if (!SEGMENT_KINDS.includes(seg.kind)) err("bad-kind", `${where}: unknown kind "${seg.kind}"`);

    const keys = Object.keys(seg.variants);
    if (seg.kind === "page_break" && keys.length) err("page-break-text", `${where}: a page break has no text`);
    if (seg.kind === "tab") {
      const level = seg.attrs.level ?? 1;
      if (!(Number.isInteger(level) && level >= 1 && level <= MAX_TAB_LEVEL)) err("bad-tab-level", `${where}: tab level must be 1–${MAX_TAB_LEVEL}`);
      if (keys.includes(MONO_LANG)) err("mono-tab", `${where}: a tab's title is written per language`);
    }
    const mono = keys.includes(MONO_LANG);
    if (mono && keys.length > 1) err("mixed-mono", `${where}: a mono segment has only a "${MONO_LANG}" variant`);
    for (const key of keys) {
      if (key !== MONO_LANG && !seenLangs.has(key)) err("unknown-variant", `${where}: variant for undeclared language "${key}"`);
    }

    for (const [lang, v] of Object.entries(seg.variants)) {
      if (!WORKFLOWS.includes(v.workflow)) err("bad-workflow", `${where} [${lang}]: unknown workflow "${v.workflow}"`);
      if (v.omitted && v.body !== "") warn("omitted-with-text", `${where} [${lang}]: omitted variant has text`);
      if (SINGLE_BLOCK_KINDS.has(seg.kind) && /\n[ \t]*\n/.test(v.body)) {
        err("blank-line-in-body", `${where} [${lang}]: ${seg.kind} text cannot contain blank lines; use a paragraph or "raw" segment`);
      }
      if (seg.kind === "heading" && v.body.includes("\n")) {
        err("multiline-heading", `${where} [${lang}]: heading text must be one line`);
      }
      if (seg.kind === "tab" && v.body.includes("\n")) {
        err("multiline-tab", `${where} [${lang}]: a tab title must be one line`);
      }
    }

    // Text that would be read back as 3md structure (the serializer makes it literal, so it changes).
    if (seg.kind !== "code") {
      const lines = segmentText(seg, doc.langs).text.split("\n");
      if (lines.some((l) => parseMarker(l))) err("marker-in-body", `${where}: a line of its text reads as a segment marker`);
      if (seg.kind !== "raw" && lines.some((l) => fenceOpen(l))) err("fence-in-body", `${where}: a line of its text opens a code fence`);
    }
    // A line that starts a heading, list item, quote or code block can't stay in a paragraph, list item or quote block.
    if (seg.kind === "paragraph" || seg.kind === "list_item" || seg.kind === "quote" || seg.kind === "tab") {
      for (const [lang, v] of Object.entries(seg.variants)) {
        const lines = v.body.split("\n");
        const from = seg.kind === "paragraph" || seg.kind === "tab" ? 0 : 1;
        if (lines.slice(from).some((l) => startsConstruct(l.trimStart()))) {
          err("block-in-body", `${where} [${lang}]: a line starts a heading, list item, quote or code block; use a "raw" segment`);
        }
      }
    }
    if (seg.kind === "code" && seg.attrs.info !== undefined && /[\r\n`]/.test(seg.attrs.info)) {
      err("bad-info", `${where}: the code info string must be one line without backticks`);
    }

    if (seg.kind === "heading") {
      const level = seg.attrs.level;
      if (!Number.isInteger(level) || level! < 1 || level! > 6) err("bad-level", `${where}: heading level must be 1–6`);
    }

    if (seg.kind === "list_item") {
      const depth = seg.attrs.depth ?? 0;
      if (!Number.isInteger(depth) || depth < 0 || depth > MAX_LIST_DEPTH) err("bad-depth", `${where}: list depth must be 0–${MAX_LIST_DEPTH}`);
      if (prevDepth !== null && depth > prevDepth + 1) {
        warn("list-depth-jump", `${where}: list depth jumps from ${prevDepth} to ${depth}`);
      }
      prevDepth = depth;
    } else {
      prevDepth = null;
    }

    for (const [key, value] of Object.entries(seg.extra)) {
      if (!TOKEN.test(key) || !TOKEN_VALUE.test(value) || key.includes("--") || value.includes("--")) {
        err("bad-extra", `${where}: marker token "${key}" cannot contain whitespace, "=" or "--"`);
      }
      if (RESERVED_TOKENS.has(key) || seenLangs.has(key) || key === MONO_LANG) {
        err("reserved-extra", `${where}: "${key}" is a reserved marker key`);
      }
    }
  });

  return issues;
}
