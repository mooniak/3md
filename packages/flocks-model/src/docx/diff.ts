/**
 * The three-way comparison of an uploaded review copy (docs/redesign/DOCX_ROUNDTRIP.md §5).
 *
 * - base:   the stamp (what was exported)
 * - theirs: the file now (`readReviewRows`)
 * - ours:   the document in the app now
 *
 * The result is a list of proposed changes in document order. A change is a `conflict` when the
 * app changed the same thing since the export. Whether this user may apply a change (permissions,
 * locks, read-only rows) is decided by the caller, which knows the editor's state.
 */

import { MONO_LANG, type LangCode } from "../languages";
import { delimOf, formatOf } from "../lists";
import type { SegmentAttrs, SegmentKind } from "../types";
import type { ReadResult } from "./read";
import type { ReviewStamp } from "./stamp";

/** The document as the app has it now. */
export interface CurrentRow {
  id: string;
  kind: SegmentKind;
  attrs: SegmentAttrs;
  /** Per language: the text the user sees now, and the server revision it is based on */
  variants: Record<LangCode, { body: string; revision: number | null; omitted: boolean }>;
}

/** A comment as the app has it now (`DocComment` fits). */
export interface CurrentComment {
  id: string;
  parentId: string | null;
  segmentId: string;
  lang: LangCode | null;
  resolvedAt: string | null;
}

/** Where a new comment goes: an existing row, or a row the copy adds. */
export type CommentTarget = { segmentId: string } | { insertId: string };

export interface Shape {
  kind: SegmentKind;
  attrs: SegmentAttrs;
}

interface Base {
  /** Stable within one comparison */
  id: string;
  /** The app changed the same thing since the export */
  conflict: boolean;
}

export type ReviewChange =
  | (Base & { type: "text"; segmentId: string; lang: LangCode; base: string; theirs: string; ours: string })
  | (Base & { type: "kind"; segmentId: string; base: Shape; theirs: Shape; ours: Shape })
  | (Base & { type: "insert"; newId: string; afterId: string | null; shape: Shape; variants: Record<LangCode, string> })
  | (Base & { type: "delete"; segmentId: string; ours: Record<LangCode, string> })
  | (Base & { type: "merge"; segmentIds: string[] })
  | (Base & { type: "move"; segmentId: string; afterId: string | null })
  /** A comment written in the copy: a new thread (`parentId` null) or a reply (to an app thread, or to a new one) */
  | (Base & {
      type: "comment";
      newId: string;
      parentId: string | null;
      /** True when `parentId` is the `newId` of another comment change */
      parentIsNew: boolean;
      target: CommentTarget | null;
      lang: LangCode | null;
      author: string;
      text: string;
      /** Marked resolved in the copy */
      resolved: boolean;
    })
  /** A thread of the app marked resolved in the copy */
  | (Base & { type: "resolve"; commentId: string; author: string; text: string });

/** The most a row's text may hold in one language (UTF-8 bytes; the server refuses more). */
export const MAX_BODY_BYTES = 1024 * 1024;

let utf8: TextEncoder | undefined;
const byteLength = (text: string) => (text.length * 3 <= MAX_BODY_BYTES ? text.length : (utf8 ??= new TextEncoder()).encode(text).length);

/** Languages whose text in this change is larger than a row may hold (`MAX_BODY_BYTES`). */
export function oversizedText(change: ReviewChange): string[] {
  const bodies: Array<[string, string]> = change.type === "text" ? [[change.lang, change.theirs]] : change.type === "insert" ? Object.entries(change.variants) : [];
  return bodies.filter(([, body]) => byteLength(body) > MAX_BODY_BYTES).map(([lang]) => lang);
}

export interface ReviewDiff {
  changes: ReviewChange[];
  /** Rows of the copy that the app no longer has (deleted since the export); their edits aren't applied */
  goneRows: string[];
}

const STRUCTURE_KEYS = ["level", "ordered", "depth", "format", "delim"] as const;

function sameShape(a: Shape, b: Shape): boolean {
  if (a.kind !== b.kind) return false;
  return STRUCTURE_KEYS.every((k) => effectiveAttr(a, k) === effectiveAttr(b, k));
}

/** An attribute as it shows: numbering formats default by depth, and only numbered items have them. */
function effectiveAttr(s: Shape, key: (typeof STRUCTURE_KEYS)[number]) {
  if (key === "format" || key === "delim") {
    if (s.kind !== "list_item" || !s.attrs.ordered) return undefined;
    return key === "format" ? formatOf(s.attrs) : delimOf(s.attrs);
  }
  return s.attrs[key] ?? defaultAttr(s.kind, key);
}

function defaultAttr(kind: SegmentKind, key: (typeof STRUCTURE_KEYS)[number]) {
  if (kind === "heading" && key === "level") return 1;
  if (kind === "list_item" && key === "ordered") return false;
  if (kind === "list_item" && key === "depth") return 0;
  return undefined;
}

const shapeOnly = (s: Shape): Shape => ({
  kind: s.kind,
  attrs: Object.fromEntries(STRUCTURE_KEYS.filter((k) => s.attrs[k] !== undefined).map((k) => [k, s.attrs[k]])) as SegmentAttrs,
});

/** Longest increasing subsequence (indices into `values`). */
function lis(values: number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < values[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.add(i);
  return out;
}

export function diffReview(args: { stamp: ReviewStamp; read: ReadResult; current: CurrentRow[]; currentComments?: CurrentComment[]; newId?: () => string }): ReviewDiff {
  const { stamp, read } = args;
  const rowTarget: Array<CommentTarget | null> = [];
  const newId = args.newId ?? (() => globalThis.crypto.randomUUID());
  const current = new Map(args.current.map((r) => [r.id, r]));
  const baseRows = new Map(stamp.rows.map((r) => [r.id, r]));
  const baseIndex = new Map(stamp.rows.map((r, i) => [r.id, i]));
  const changes: ReviewChange[] = [];
  const goneRows: string[] = [];
  let counter = 0;
  const id = () => `c${counter++}`;
  const flowLang = stamp.layout.kind === "flow" ? stamp.layout.lang : null;

  const oursBody = (segmentId: string, lang: LangCode) => current.get(segmentId)?.variants[lang]?.body ?? "";
  /** The app changed this variant since the export. */
  const changedInApp = (segmentId: string, lang: LangCode) => {
    const b = baseRows.get(segmentId)?.variants[lang];
    const c = current.get(segmentId)?.variants[lang];
    if (!b) return false;
    return (c?.revision ?? null) !== b.revision || (c?.body ?? "") !== b.body;
  };

  // Rows of the file, with the stored row each stands for (the first of joined rows).
  const seen = new Set<string>();
  let previousId: string | null = null;
  const order: Array<{ segmentId: string; afterId: string | null }> = [];

  for (const row of read.rows) {
    rowTarget.push(null);
    const live = row.segmentIds.filter((s) => baseRows.has(s) && !seen.has(s));
    for (const s of live) seen.add(s);
    const present = live.filter((s) => current.has(s));
    goneRows.push(...live.filter((s) => !current.has(s)));

    if (present.length === 0) {
      // New text (or text of a row deleted in the app since): a new row.
      const variants = Object.fromEntries(Object.entries(row.variants).filter(([l, body]) => body.trim() !== "" && l !== MONO_LANG));
      if (Object.keys(variants).length === 0) continue;
      const nid = newId();
      changes.push({ id: id(), type: "insert", conflict: live.length > 0, newId: nid, afterId: previousId, shape: shapeOnly({ kind: row.kind, attrs: row.attrs }), variants });
      rowTarget[rowTarget.length - 1] = { insertId: nid };
      previousId = nid;
      continue;
    }

    const survivor = present[0];
    rowTarget[rowTarget.length - 1] = { segmentId: survivor };
    order.push({ segmentId: survivor, afterId: previousId });
    previousId = survivor;

    if (present.length > 1) {
      changes.push({ id: id(), type: "merge", conflict: false, segmentIds: present });
    }

    const base = baseRows.get(survivor)!;
    const ours = current.get(survivor)!;
    const theirsShape = { kind: row.kind, attrs: row.attrs };
    if (!sameShape(base, theirsShape) && !sameShape(ours, theirsShape)) {
      changes.push({ id: id(), type: "kind", conflict: !sameShape(base, ours), segmentId: survivor, base: shapeOnly(base), theirs: shapeOnly(theirsShape), ours: shapeOnly(ours) });
    }

    for (const [lang, theirs] of Object.entries(row.variants)) {
      const baseVariant = base.variants[lang];
      // Joined rows: their base and our text are the rows' texts together.
      const join = (pick: (segmentId: string) => string) =>
        present
          .map(pick)
          .filter((t) => t.trim() !== "")
          .join("\n\n");
      const baseText = present.length > 1 ? join((s) => baseRows.get(s)?.variants[lang]?.body ?? "") : (baseVariant?.body ?? "");
      const oursText = present.length > 1 ? join((s) => oursBody(s, lang)) : oursBody(survivor, lang);
      if (theirs === baseText || theirs === oursText) continue;
      const conflict = present.some((s) => changedInApp(s, lang));
      changes.push({ id: id(), type: "text", conflict, segmentId: survivor, lang, base: baseText, theirs, ours: oursText });
    }
  }

  // Rows that were in the copy and aren't any more.
  for (const base of stamp.rows) {
    if (seen.has(base.id) || !current.has(base.id)) continue;
    const ours = current.get(base.id)!;
    const langs = Object.keys(base.variants).filter((l) => base.variants[l].anchor);
    const otherText = Object.entries(ours.variants).some(([l, v]) => !langs.includes(l) && v.body.trim() !== "");
    if (flowLang && otherText) {
      // A one-language copy: removing the paragraph removes this language's text, not the row.
      for (const lang of langs) {
        const oursText = oursBody(base.id, lang);
        if (oursText === "") continue;
        changes.push({ id: id(), type: "text", conflict: changedInApp(base.id, lang), segmentId: base.id, lang, base: base.variants[lang].body, theirs: "", ours: oursText });
      }
    } else {
      changes.push({
        id: id(),
        type: "delete",
        conflict: langs.some((l) => changedInApp(base.id, l)),
        segmentId: base.id,
        ours: Object.fromEntries(Object.entries(ours.variants).map(([l, v]) => [l, v.body])),
      });
    }
  }

  // Moves: rows of the copy out of their exported order (the longest run in order stays put).
  const indices = order.map((o) => baseIndex.get(o.segmentId)!);
  const stays = lis(indices);
  order.forEach((o, i) => {
    if (!stays.has(i)) changes.push({ id: id(), type: "move", conflict: false, segmentId: o.segmentId, afterId: o.afterId });
  });

  changes.push(...commentChanges({ stamp, read, rowTarget, currentComments: args.currentComments ?? [], newId, id }));

  return { changes, goneRows };
}

const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/**
 * Comments of the copy against the ones written into it (matched by id and text, else by author and
 * text: a word processor may renumber them). New ones become comment changes; app threads marked
 * resolved in the copy become resolve changes. Edits to existing comments aren't carried back.
 */
function commentChanges(args: {
  stamp: ReviewStamp;
  read: ReadResult;
  rowTarget: Array<CommentTarget | null>;
  currentComments: CurrentComment[];
  newId: () => string;
  id: () => string;
}): ReviewChange[] {
  const { stamp, read, rowTarget, newId, id } = args;
  const written = stamp.comments ?? [];
  const current = new Map(args.currentComments.map((c) => [c.id, c]));
  const used = new Set<string>();
  const matched = new Map<string, (typeof written)[number]>();
  for (const c of read.comments) {
    const byId = written.find((w) => !used.has(w.id) && w.wordId === c.wordId && w.author === c.author && sameText(w.text, c.text));
    const byText = byId ?? written.find((w) => !used.has(w.id) && w.author === c.author && sameText(w.text, c.text));
    if (byText) {
      used.add(byText.id);
      matched.set(c.wordId, byText);
    }
  }

  const out: ReviewChange[] = [];
  for (const c of read.comments) {
    const w = matched.get(c.wordId);
    if (!w) continue;
    const now = current.get(w.id);
    if (c.done && w.parentId === null && now && now.resolvedAt === null) out.push({ id: id(), type: "resolve", conflict: false, commentId: w.id, author: c.author, text: c.text });
  }

  // New comments: threads first, then replies (a reply to a new comment joins that comment's thread).
  const fresh = read.comments.filter((c) => !matched.has(c.wordId) && c.text.trim() !== "");
  const created = new Map<string, Extract<ReviewChange, { type: "comment" }>>();
  const byWordId = new Map(read.comments.map((c) => [c.wordId, c]));
  const rootOf = (wordId: string | null, depth = 0): { app: string } | { fresh: string } | null => {
    if (wordId === null || depth > 20) return null;
    const w = matched.get(wordId);
    if (w) return current.has(w.parentId ?? w.id) ? { app: w.parentId ?? w.id } : null;
    const c = byWordId.get(wordId);
    if (!c) return null;
    return c.parentWordId === null ? { fresh: wordId } : (rootOf(c.parentWordId, depth + 1) ?? { fresh: wordId });
  };
  const ordered = [...fresh.filter((c) => !rootOf(c.parentWordId)), ...fresh.filter((c) => rootOf(c.parentWordId))];
  for (const c of ordered) {
    const root = rootOf(c.parentWordId);
    const base = { id: id(), type: "comment" as const, conflict: false, newId: newId(), author: c.author, text: c.text, resolved: c.done };
    if (root && "app" in root) {
      const app = current.get(root.app)!;
      out.push({ ...base, parentId: app.id, parentIsNew: false, target: { segmentId: app.segmentId }, lang: app.lang });
    } else if (root && "fresh" in root && created.has(root.fresh)) {
      const parent = created.get(root.fresh)!;
      out.push({ ...base, parentId: parent.newId, parentIsNew: true, target: parent.target, lang: parent.lang });
    } else {
      const change = { ...base, parentId: null, parentIsNew: false, target: c.row === null ? null : rowTarget[c.row], lang: c.lang === MONO_LANG ? null : c.lang };
      created.set(c.wordId, change);
      out.push(change);
    }
  }
  return out;
}

// -- Word diff for display ---------------------------------------------------------------------

export type DiffPart = { op: "same" | "add" | "del"; text: string };

/** Words and the spaces between them, so a diff reads naturally in any script. */
function tokens(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

/** A word-level diff of `a` → `b` (for showing a change; not used to apply anything). */
export function wordDiff(a: string, b: string): DiffPart[] {
  const x = tokens(a);
  const y = tokens(b);
  // Trim the common prefix and suffix, then LCS on the middle (bounded, to stay quick on long rows).
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endX = x.length;
  let endY = y.length;
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--;
    endY--;
  }
  const mx = x.slice(start, endX);
  const my = y.slice(start, endY);
  const parts: DiffPart[] = [];
  const push = (op: DiffPart["op"], text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.op === op) last.text += text;
    else parts.push({ op, text });
  };
  push("same", x.slice(0, start).join(""));
  if (mx.length * my.length > 250_000) {
    push("del", mx.join(""));
    push("add", my.join(""));
  } else {
    // Matching words counts far more than matching the spaces between them.
    const weight = (t: string) => (/^\s+$/.test(t) ? 1 : 100);
    const dp: number[][] = Array.from({ length: mx.length + 1 }, () => new Array(my.length + 1).fill(0));
    for (let i = mx.length - 1; i >= 0; i--) for (let j = my.length - 1; j >= 0; j--) dp[i][j] = mx[i] === my[j] ? dp[i + 1][j + 1] + weight(mx[i]) : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < mx.length && j < my.length) {
      if (mx[i] === my[j] && dp[i][j] === dp[i + 1][j + 1] + weight(mx[i])) {
        push("same", mx[i]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) push("del", mx[i++]);
      else push("add", my[j++]);
    }
    while (i < mx.length) push("del", mx[i++]);
    while (j < my.length) push("add", my[j++]);
  }
  push("same", x.slice(endX).join(""));

  // Mostly rewritten: the old text struck through, then the new, reads better than a patchwork.
  const words = (s: string) => (s.match(/[^\s]+/g) ?? []).length;
  const kept = parts.filter((p) => p.op === "same").reduce((n, p) => n + words(p.text), 0);
  if (parts.some((p) => p.op !== "same") && kept < 0.4 * Math.max(words(a), words(b))) {
    const prefix = x.slice(0, start).join("");
    const suffix = x.slice(endX).join("");
    return [
      { op: "same" as const, text: prefix },
      { op: "del" as const, text: mx.join("") },
      { op: "add" as const, text: my.join("") },
      { op: "same" as const, text: suffix },
    ].filter((p) => p.text !== "");
  }
  return parts;
}
