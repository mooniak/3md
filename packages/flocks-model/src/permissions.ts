/**
 * Who may do what in a document. Pure rules, shared by the in-memory backend
 * (which enforces them) and the UI (which hides what you can't do).
 *
 * Roles are the database's project roles. In CLAUDE.md terms:
 *   owner, admin → "editors": may do everything
 *   editor       → a "writer": writes only the languages granted in
 *                  `project_member_languages` (plus language-neutral `zxx`)
 *   viewer       → reads only
 *
 * Decided 2026-11-18 (docs/redesign/REVIEW.md §6):
 *   - Lossless row operations (insert an empty row, merge, move, change kind) are
 *     open to any writer, in every language.
 *   - Split and delete need write permission on every language whose variant in
 *     the row is non-empty.
 *   - Writers may move a variant they write between draft and review; only
 *     owner/admin approve, lock and unlock. Locked variants reject body edits and deletion.
 */
import { MONO_LANG, type LangCode } from "./languages";
import { WORKFLOWS, type Workflow } from "./types";

export type ProjectRole = "owner" | "admin" | "editor" | "viewer";

export interface DocumentPermissions {
  role: ProjectRole;
  /** Document languages the current user may write (every one for owner/admin). */
  writable: LangCode[];
}

/** Owner or admin: an "editor" in CLAUDE.md terms. */
export const isManager = (p: Pick<DocumentPermissions, "role">) => p.role === "owner" || p.role === "admin";

/** Anyone but a viewer. */
export const isWriter = (p: Pick<DocumentPermissions, "role">) => p.role !== "viewer";

export function canWriteLang(p: DocumentPermissions, lang: LangCode): boolean {
  if (!isWriter(p)) return false;
  if (isManager(p) || lang === MONO_LANG) return true;
  return p.writable.includes(lang);
}

/** Insert an empty row, merge, move, change kind. */
export const canChangeRows = isWriter;

/** Split or delete a row: every language with text in it must be writable. */
export function canRewriteRow(p: DocumentPermissions, bodies: Record<LangCode, string>): boolean {
  if (!isWriter(p)) return false;
  return Object.entries(bodies).every(([lang, body]) => body === "" || canWriteLang(p, lang));
}

/** Change a variant's workflow from `from` to `to`. */
export function canSetWorkflow(p: DocumentPermissions, lang: LangCode, from: Workflow, to: Workflow): boolean {
  if (isManager(p)) return true;
  if (!canWriteLang(p, lang)) return false;
  return from !== "approved" && to !== "approved";
}

/** Lock or unlock a variant. */
export const canSetLock = isManager;

/** Set or clear a row's length limits (decided 2026-11-18: owner/admin only). */
export const canSetLimits = isManager;

/** Approve, lock or mark a whole section in one go. */
export const canBulkReview = isManager;

// -- Workflow actions (the status menu) ------------------------------------------------

export interface VariantState {
  workflow: Workflow;
  locked: boolean;
}

export type WorkflowAction =
  | { kind: "workflow"; to: Workflow; label: string; allowed: boolean }
  | { kind: "lock"; locked: boolean; label: string; allowed: boolean };

export const WORKFLOW_LABELS: Record<Workflow, string> = { draft: "Draft", review: "In review", approved: "Approved" };

/**
 * The status actions for one variant, in menu order, each with whether this user may take it.
 * Mirrors `set_variant_state`: writers of the language move draft <-> review while the variant
 * is neither approved nor locked; owner/admin do anything. Actions that wouldn't change
 * anything are left out; actions nobody here may take are listed as not allowed (the UI shows
 * them disabled only to people who could normally change status, so writers aren't nagged).
 */
export function workflowActions(p: DocumentPermissions, lang: LangCode, state: VariantState): WorkflowAction[] {
  const manager = isManager(p);
  const out: WorkflowAction[] = [];
  for (const to of WORKFLOWS) {
    if (to === state.workflow) continue;
    const allowed = manager || (!state.locked && canSetWorkflow(p, lang, state.workflow, to));
    const label = to === "review" ? "Mark as in review" : to === "approved" ? "Approve" : state.workflow === "approved" ? "Withdraw approval" : "Back to draft";
    out.push({ kind: "workflow", to, label, allowed });
  }
  out.push({ kind: "lock", locked: !state.locked, label: state.locked ? "Unlock" : "Lock", allowed: canSetLock(p) });
  return out;
}

// -- Comments ----------------------------------------------------------------------------

export interface CommentAuthorship {
  authorId: string | null;
  /** Replies are null; the thread's root has no parent */
  parentId: string | null;
}

/** Start a thread or reply: writers and up (viewers read comments). */
export const canComment = isWriter;

/** Edit a comment's text: its author only. */
export const canEditComment = (p: DocumentPermissions, userId: string | null, c: CommentAuthorship) => isWriter(p) && !!userId && c.authorId === userId;

/** Delete a comment (a thread's root takes its replies): its author, or owner/admin. */
export const canDeleteComment = (p: DocumentPermissions, userId: string | null, c: CommentAuthorship) =>
  isManager(p) || (isWriter(p) && !!userId && c.authorId === userId);

/** Resolve or reopen a thread (roots only): the thread's author, or owner/admin. */
export const canResolveComment = (p: DocumentPermissions, userId: string | null, c: CommentAuthorship) =>
  c.parentId === null && (isManager(p) || (isWriter(p) && !!userId && c.authorId === userId));
