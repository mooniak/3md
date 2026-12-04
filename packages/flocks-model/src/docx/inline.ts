/**
 * A variant body (CommonMark, see DATA_MODEL.md) as word-processor paragraphs of formatted runs.
 *
 * Only what a body may contain is formatted: bold, italic, code spans, links, line breaks and
 * `<sub>`/`<sup>`. Anything else is written as its text. `code` and `raw` rows are literal.
 */

import MarkdownIt from "markdown-it";
import { splitParagraphs } from "../alignment";
import type { SegmentKind } from "../types";

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  sub?: boolean;
  sup?: boolean;
  /** Web or mail link. `term:` and `align:` links are written as their text. */
  href?: string;
}

export type Inline = TextRun | { break: true };

export const isBreak = (i: Inline): i is { break: true } => "break" in i;

// Made on first use, not at import: importing the model costs nothing until a copy is written.
let md: InstanceType<typeof MarkdownIt> | undefined;
const parser = () => (md ??= new MarkdownIt("commonmark", { html: true }));
const WEB_LINK = /^(https?:|mailto:)/i;

type Token = ReturnType<InstanceType<typeof MarkdownIt>["parseInline"]>[number];

function inlineRuns(text: string): Inline[] {
  const children: Token[] = parser().parseInline(text, {})[0]?.children ?? [];
  const out: Inline[] = [];
  let bold = 0;
  let italic = 0;
  let sub = 0;
  let sup = 0;
  const links: Array<string | undefined> = [];

  const push = (text: string, code = false) => {
    if (!text) return;
    const run: TextRun = { text };
    if (bold) run.bold = true;
    if (italic) run.italic = true;
    if (code) run.code = true;
    if (sub) run.sub = true;
    if (sup) run.sup = true;
    const href = links[links.length - 1];
    if (href) run.href = href;
    const last = out[out.length - 1];
    if (last && !isBreak(last) && sameFormat(last, run)) last.text += run.text;
    else out.push(run);
  };

  for (const t of children) {
    switch (t.type) {
      case "text":
        push(t.content);
        break;
      case "softbreak":
      case "hardbreak":
        out.push({ break: true });
        break;
      case "code_inline":
        push(t.content, true);
        break;
      case "strong_open":
        bold++;
        break;
      case "strong_close":
        bold = Math.max(0, bold - 1);
        break;
      case "em_open":
        italic++;
        break;
      case "em_close":
        italic = Math.max(0, italic - 1);
        break;
      case "link_open": {
        const href = String(t.attrGet("href") ?? "");
        links.push(WEB_LINK.test(href) ? href : undefined);
        break;
      }
      case "link_close":
        links.pop();
        break;
      case "html_inline": {
        const tag = t.content.trim().toLowerCase();
        if (tag === "<sub>") sub++;
        else if (tag === "</sub>") sub = Math.max(0, sub - 1);
        else if (tag === "<sup>") sup++;
        else if (tag === "</sup>") sup = Math.max(0, sup - 1);
        else push(t.content);
        break;
      }
      case "image":
        push(t.content);
        break;
      default:
        push(t.content);
    }
  }
  return out;
}

function sameFormat(a: TextRun, b: TextRun): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.code === !!b.code && !!a.sub === !!b.sub && !!a.sup === !!b.sup && a.href === b.href;
}

function literal(body: string): Inline[] {
  const out: Inline[] = [];
  body.split("\n").forEach((line, i) => {
    if (i > 0) out.push({ break: true });
    if (line) out.push({ text: line });
  });
  return out;
}

/**
 * The paragraphs of one variant. Always at least one (possibly empty) paragraph, so an empty
 * variant still has a place to write in.
 */
export function bodyParagraphs(body: string, kind: SegmentKind): Inline[][] {
  if (kind === "code" || kind === "raw") return [literal(body)];
  if (kind === "paragraph") {
    const paragraphs = splitParagraphs(body);
    return paragraphs.length ? paragraphs.map(inlineRuns) : [[]];
  }
  return [inlineRuns(body.trim())];
}
