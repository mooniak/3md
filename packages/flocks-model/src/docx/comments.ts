/**
 * Comments in a review copy (DOCX_ROUNDTRIP.md, milestone 5): the app's open threads written as Word
 * comments (replies linked through commentsExtended.xml, which Word and LibreOffice both read), and the
 * comments of an uploaded copy read back.
 */

import type { LangCode } from "../languages";
import { escapeXml } from "./stamp";
import { childrenNamed, isElement, type XmlElement } from "./xml";

/** What the writer needs of an app comment (`DocComment` fits). */
export interface ExportComment {
  id: string;
  parentId: string | null;
  segmentId: string;
  lang: LangCode | null;
  authorName: string;
  body: string;
  createdAt: string;
  resolvedAt: string | null;
}

/** A comment as written into the copy. */
export interface WordComment {
  wordId: string;
  paraId: string;
  parentParaId: string | null;
  author: string;
  date: string;
  text: string;
  comment: ExportComment;
}

export const W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml";
export const W15_NS = "http://schemas.microsoft.com/office/word/2012/wordml";
const MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const XML_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => Array.from(w)[0])
    .join("")
    .toUpperCase() || "?";

/**
 * Number the open threads (roots and their replies, oldest first) that sit on rows written into the
 * copy. `placeOf(root)` says which language's text a thread is attached to, or null to leave it out.
 */
export function numberComments(comments: ExportComment[], placeOf: (root: ExportComment) => LangCode | null): {
  list: WordComment[];
  /** Word ids per `${segmentId}\u0000${lang}`, in order */
  at: Map<string, string[]>;
} {
  const byTime = [...comments].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const roots = byTime.filter((c) => c.parentId === null && c.resolvedAt === null);
  const replies = new Map<string, ExportComment[]>();
  for (const c of byTime) {
    if (c.parentId === null) continue;
    const thread = replies.get(c.parentId);
    if (thread) thread.push(c);
    else replies.set(c.parentId, [c]);
  }
  const list: WordComment[] = [];
  const at = new Map<string, string[]>();
  for (const root of roots) {
    const lang = placeOf(root);
    if (lang === null) continue;
    const key = `${root.segmentId}\u0000${lang}`;
    const thread = [root, ...(replies.get(root.id) ?? [])];
    let ids = at.get(key);
    if (!ids) at.set(key, (ids = []));
    let rootParaId: string | null = null;
    for (const c of thread) {
      const n = list.length;
      const paraId = (n + 1).toString(16).toUpperCase().padStart(8, "0");
      const wordId = String(n);
      list.push({ wordId, paraId, parentParaId: c === root ? null : rootParaId, author: c.authorName, date: c.createdAt, text: c.body, comment: c });
      if (c === root) rootParaId = paraId;
      ids.push(wordId);
    }
  }
  return { list, at };
}

export function commentsXml(list: WordComment[]): string {
  const comments = list
    .map((c) => {
      const lines = c.text.split("\n");
      const paragraphs = lines
        .map((line, i) => {
          const last = i === lines.length - 1;
          const ref = i === 0 ? `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>` : "";
          const text = line ? `<w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>` : "";
          return `<w:p${last ? ` w14:paraId="${c.paraId}" w14:textId="77777777"` : ""}><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>${ref}${text}</w:p>`;
        })
        .join("");
      const date = c.date.replace(/\.\d+Z$/, "Z");
      return `<w:comment w:id="${c.wordId}" w:author="${escapeXml(c.author)}" w:date="${escapeXml(date)}" w:initials="${escapeXml(initials(c.author))}">${paragraphs}</w:comment>`;
    })
    .join("");
  return `${XML_HEAD}<w:comments xmlns:w="${W_NS}" xmlns:w14="${W14_NS}" xmlns:mc="${MC_NS}" mc:Ignorable="w14">${comments}</w:comments>`;
}

export function commentsExtendedXml(list: WordComment[]): string {
  const items = list
    .map((c) => `<w15:commentEx w15:paraId="${c.paraId}"${c.parentParaId ? ` w15:paraIdParent="${c.parentParaId}"` : ""} w15:done="0"/>`)
    .join("");
  return `${XML_HEAD}<w15:commentsEx xmlns:w15="${W15_NS}" xmlns:mc="${MC_NS}" mc:Ignorable="w15">${items}</w15:commentsEx>`;
}

// -- Reading ---------------------------------------------------------------------------------

/** A comment found in an uploaded copy (its place in the text is added by the reader). */
export interface FileComment {
  wordId: string;
  author: string;
  date: string | null;
  text: string;
  /** The comment it replies to (Word id), from commentsExtended.xml */
  parentWordId: string | null;
  /** Marked resolved ("done") in the word processor */
  done: boolean;
}

function commentText(el: XmlElement): { text: string; lastParaId: string | null } {
  const lines: string[] = [];
  let lastParaId: string | null = null;
  const runText = (node: XmlElement): string =>
    node.children
      .map((c) => {
        if (!isElement(c)) return "";
        if (c.name === "w:t") return c.children.filter((x): x is string => typeof x === "string").join("");
        if (c.name === "w:tab") return "\t";
        if (c.name === "w:br" || c.name === "w:cr") return "\n";
        if (c.name === "w:del" || c.name === "w:delText" || c.name === "w:instrText") return "";
        return runText(c);
      })
      .join("");
  for (const p of childrenNamed(el, "w:p")) {
    lines.push(runText(p));
    lastParaId = p.attrs["w14:paraId"] ?? lastParaId;
  }
  return { text: lines.join("\n").trim(), lastParaId };
}

export function readFileComments(comments: XmlElement | null, extended: XmlElement | null): Map<string, FileComment> {
  const out = new Map<string, FileComment>();
  if (!comments) return out;
  const byParaId = new Map<string, string>();
  const parentOf = new Map<string, string>();
  const doneOf = new Map<string, boolean>();
  for (const ex of childrenNamed(extended ?? undefined, "w15:commentEx")) {
    const paraId = ex.attrs["w15:paraId"];
    if (!paraId) continue;
    if (ex.attrs["w15:paraIdParent"]) parentOf.set(paraId, ex.attrs["w15:paraIdParent"]);
    doneOf.set(paraId, ex.attrs["w15:done"] === "1" || ex.attrs["w15:done"] === "true");
  }
  const raw: Array<{ wordId: string; author: string; date: string | null; text: string; paraId: string | null }> = [];
  for (const c of childrenNamed(comments, "w:comment")) {
    const wordId = c.attrs["w:id"];
    if (wordId === undefined) continue;
    const { text, lastParaId } = commentText(c);
    raw.push({ wordId, author: c.attrs["w:author"] ?? "", date: c.attrs["w:date"] ?? null, text, paraId: lastParaId });
    if (lastParaId) byParaId.set(lastParaId, wordId);
  }
  for (const r of raw) {
    const parentPara = r.paraId ? parentOf.get(r.paraId) : undefined;
    out.set(r.wordId, {
      wordId: r.wordId,
      author: r.author,
      date: r.date,
      text: r.text,
      parentWordId: parentPara ? (byParaId.get(parentPara) ?? null) : null,
      done: r.paraId ? (doneOf.get(r.paraId) ?? false) : false,
    });
  }
  return out;
}
