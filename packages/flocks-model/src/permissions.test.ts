import { describe, expect, it } from "vitest";
import { canComment, canDeleteComment, canEditComment, canResolveComment, canSetLimits, workflowActions, type DocumentPermissions } from "./permissions";

const owner: DocumentPermissions = { role: "owner", writable: ["si", "ta", "en"] };
const admin: DocumentPermissions = { role: "admin", writable: ["si", "ta", "en"] };
const writerTa: DocumentPermissions = { role: "editor", writable: ["ta"] };
const viewer: DocumentPermissions = { role: "viewer", writable: [] };

const allowed = (p: DocumentPermissions, lang: string, workflow: "draft" | "review" | "approved", locked = false) =>
  workflowActions(p, lang, { workflow, locked })
    .filter((a) => a.allowed)
    .map((a) => (a.kind === "workflow" ? a.to : a.locked ? "lock" : "unlock"));

describe("workflow actions", () => {
  it("a writer moves their language between draft and review, and can't approve or lock", () => {
    expect(allowed(writerTa, "ta", "draft")).toEqual(["review"]);
    expect(allowed(writerTa, "ta", "review")).toEqual(["draft"]);
    expect(allowed(writerTa, "ta", "approved")).toEqual([]);
    expect(allowed(writerTa, "ta", "review", true)).toEqual([]);
    expect(allowed(writerTa, "si", "draft")).toEqual([]);
  });

  it("owner and admin can do everything", () => {
    expect(allowed(owner, "si", "review")).toEqual(["draft", "approved", "lock"]);
    expect(allowed(admin, "ta", "approved", true)).toEqual(["draft", "review", "unlock"]);
  });

  it("viewers can't change status", () => {
    expect(allowed(viewer, "si", "draft")).toEqual([]);
  });

  it("labels say what happens", () => {
    expect(workflowActions(owner, "si", { workflow: "approved", locked: false }).map((a) => a.label)).toEqual(["Withdraw approval", "Mark as in review", "Lock"]);
  });
});

describe("limits and comments", () => {
  const mine = { authorId: "me", parentId: null };
  const theirs = { authorId: "them", parentId: null };
  const reply = { authorId: "me", parentId: "root" };

  it("only owner/admin set limits", () => {
    expect([owner, admin, writerTa, viewer].map(canSetLimits)).toEqual([true, true, false, false]);
  });

  it("writers and up comment; viewers read", () => {
    expect([owner, writerTa, viewer].map(canComment)).toEqual([true, true, false]);
  });

  it("authors edit and delete their own; owner/admin delete and resolve any", () => {
    expect(canEditComment(writerTa, "me", mine)).toBe(true);
    expect(canEditComment(writerTa, "me", theirs)).toBe(false);
    expect(canEditComment(owner, "me", theirs)).toBe(false);
    expect(canDeleteComment(writerTa, "me", theirs)).toBe(false);
    expect(canDeleteComment(admin, "me", theirs)).toBe(true);
    expect(canResolveComment(writerTa, "me", mine)).toBe(true);
    expect(canResolveComment(writerTa, "me", theirs)).toBe(false);
    expect(canResolveComment(owner, "me", theirs)).toBe(true);
    expect(canResolveComment(owner, "me", reply)).toBe(false);
    expect(canEditComment(viewer, "me", mine)).toBe(false);
  });
});
