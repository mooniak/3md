/**
 * CommonMark <-> ProseMirror for ONE segment body.
 *
 * A body is one or more paragraphs of inline CommonMark (see DATA_MODEL.md).
 * This module owns a small standalone schema (doc > paragraph+ with
 * bold/italic/code/link/hard break). Node and mark names match the Tiptap
 * extensions used by the editor, so the JSON moves between the two unchanged.
 *
 * Framework-free: no React, no Tiptap, no Supabase.
 */
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer } from "prosemirror-markdown";
import { Schema, type Node as PMNode } from "prosemirror-model";

export interface PMJson {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMJson[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

export const bodySchema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", group: "block", toDOM: () => ["p", 0] },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline", selectable: false, toDOM: () => ["br"] },
  },
  marks: {
    bold: { toDOM: () => ["strong", 0] },
    italic: { toDOM: () => ["em", 0] },
    code: { excludes: "_", toDOM: () => ["code", 0] },
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      toDOM: (mark) => ["a", { href: mark.attrs.href as string, title: mark.attrs.title as string | null }, 0],
    },
  },
});

const md = new MarkdownIt("commonmark", { html: false });

const parser = new MarkdownParser(bodySchema, md, {
  paragraph: { block: "paragraph" },
  softbreak: { node: "hardBreak" },
  hardbreak: { node: "hardBreak" },
  em: { mark: "italic" },
  strong: { mark: "bold" },
  code_inline: { mark: "code", noCloseToken: true },
  link: {
    mark: "link",
    getAttrs: (tok) => ({ href: tok.attrGet("href"), title: tok.attrGet("title") || null }),
  },
});

// -- What CommonMark reads as markup in text: entity references, raw HTML and autolinks --------
// (the patterns of markdown-it, which parses bodies here and, with HTML on, in checks and exports).
const ATTRIBUTE = `(?:\\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\\s*=\\s*(?:[^"'=<>\`\\x00-\\x20]+|'[^']*'|"[^"]*"))?)`;
const HTML_OR_AUTOLINK = new RegExp(
  "^(?:" +
    [
      `<[A-Za-z][A-Za-z0-9\\-]*${ATTRIBUTE}*\\s*\\/?>`, // open tag
      "<\\/[A-Za-z][A-Za-z0-9\\-]*\\s*>", // close tag
      "<!---?>|<!--(?:[^-]|-[^-]|--[^>])*-->", // comment
      "<[?][\\s\\S]*?[?]>", // processing instruction
      "<![A-Za-z][^>]*>", // declaration
      "<!\\[CDATA\\[[\\s\\S]*?\\]\\]>",
      "<[a-zA-Z][a-zA-Z0-9+.\\-]{1,31}:[^<>\\x00-\\x20]*>", // autolink
      "<[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*>", // email autolink
    ].join("|") +
    ")"
);
/** Allowed inline HTML (DATA_MODEL): written as typed, so it stays markup. */
const SUB_SUP = /^<\/?su[bp]>/i;
/** The start of a tag or autolink that text after this piece could complete. */
const OPEN_START = /^<(?:[A-Za-z/!?]|[^\s>]*$)/;
const ENTITY = /^&(?:#[xX][0-9a-fA-F]{1,6};|#[0-9]{1,7};|[A-Za-z][A-Za-z0-9]{1,31};)/;

/** Backslash-escape each `&` that starts an entity reference markdown-it would decode. */
const escapeEntities = (s: string) =>
  s.replace(/&/g, (amp, i: number) => {
    const ref = ENTITY.exec(s.slice(i))?.[0];
    return ref && (ref[1] === "#" || md.utils.unescapeAll(ref) !== ref) ? "\\&" : amp;
  });

/**
 * Text is escaped only where CommonMark would read markup: an `&` starting an entity reference, a
 * `<` starting a tag, comment or autolink (`<sub>`/`<sup>` excepted). "a < b" and "R&D" stay as
 * they are. `continued`: more text follows in this paragraph (in other marks), which could still
 * close a tag opened here, so an unclosed one is escaped too.
 */
function guardText(s: string, continued: boolean): string {
  const escaped = escapeEntities(s);
  return escaped.replace(/</g, (lt, i: number) => {
    const rest = escaped.slice(i);
    if (SUB_SUP.test(rest)) return lt;
    if (HTML_OR_AUTOLINK.test(rest) || (continued && OPEN_START.test(rest))) return "\\<";
    return lt;
  });
}

/**
 * A link destination that reads back as the same address and can't end the link early: line breaks
 * and tabs dropped (as a browser drops them from a URL), percent-encoded as the parser would
 * (spaces, `<`, `>`, `\`, controls…), parentheses and entity-like `&` backslash-escaped.
 */
const destination = (href: string) => escapeEntities(md.normalizeLink(href.replace(/[\t\n\r]/g, "")).replace(/[()]/g, "\\$&"));
const linkTitle = (title: string) => ` "${escapeEntities(title.replace(/[\r\n]+/g, " ").replace(/[\\"]/g, "\\$&"))}"`;

const serializer = new MarkdownSerializer(
  {
    paragraph(state, node) {
      state.renderInline(node);
      state.closeBlock(node);
    },
    text(state, node, parent, index) {
      // prosemirror-markdown escapes `*_[]` and backticks; `<` and `&` are guarded on what it wrote.
      const out = state as unknown as { out: string };
      const start = out.out.length;
      state.text(node.text ?? "");
      const continued = index + 1 < parent.childCount && parent.child(index + 1).isText;
      const written = out.out.slice(start);
      if (/[<&]/.test(written)) out.out = out.out.slice(0, start) + guardText(written, continued);
    },
    hardBreak(state, node, parent, index) {
      for (let i = index + 1; i < parent.childCount; i++) {
        if (parent.child(i).type !== node.type) {
          state.write("\\\n");
          return;
        }
      }
    },
  },
  {
    bold: { open: "**", close: "**", mixable: true, expelEnclosingWhitespace: true },
    italic: { open: "*", close: "*", mixable: true, expelEnclosingWhitespace: true },
    code: { open: "`", close: "`", escape: false },
    link: {
      open: "[",
      close: (_state, mark) => `](${destination(String(mark.attrs.href ?? ""))}${mark.attrs.title ? linkTitle(String(mark.attrs.title)) : ""})`,
    },
  }
);

const EMPTY: PMJson[] = [{ type: "paragraph" }];

/**
 * Parse a body into paragraph nodes. `lossless` is false when the body uses
 * CommonMark this schema cannot represent (lists, headings, tables, HTML…):
 * the text is then returned as plain paragraphs and the caller must NOT save
 * it back, or the original markup would be flattened.
 */
export function bodyToContent(body: string): { content: PMJson[]; lossless: boolean } {
  if (body.trim() === "") return { content: EMPTY, lossless: true };
  try {
    const doc = parser.parse(body);
    const content = (doc.toJSON() as PMJson).content;
    return { content: content?.length ? content : EMPTY, lossless: true };
  } catch {
    const paragraphs = body
      .split(/\n[ \t]*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((text): PMJson => ({ type: "paragraph", content: [{ type: "text", text }] }));
    return { content: paragraphs.length ? paragraphs : EMPTY, lossless: false };
  }
}

/** Serialize paragraph nodes (the children of one segment) back to a body. */
export function contentToBody(paragraphs: PMJson[]): string {
  const doc: PMNode = bodySchema.nodeFromJSON({ type: "doc", content: paragraphs.length ? paragraphs : EMPTY });
  return serializer.serialize(doc).replace(/\n{3,}/g, "\n\n").trim();
}
