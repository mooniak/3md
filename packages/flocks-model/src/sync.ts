/**
 * Derived sync state: is a translation up to date with its source?
 *
 * Every text change bumps a variant's `revision`. A translation records the
 * source revision it was written against in `basis`. When the source moves
 * ahead, the translation becomes stale automatically, with no manual status.
 */

import { MONO_LANG, type LangCode } from "./languages";
import type { SyncState, Variant } from "./types";

type SyncInput = Pick<Variant, "lang" | "body" | "omitted" | "basis">;
type SourceInput = Pick<Variant, "body" | "revision">;

export function syncState(
  variant: SyncInput | undefined,
  source: SourceInput | undefined,
  sourceLang: LangCode
): SyncState {
  if (variant?.lang === MONO_LANG) return "mono";
  if (variant?.lang === sourceLang) return "source";
  if (!variant) return "missing";
  if (variant.omitted) return "omitted";
  if (variant.body.trim() === "") return "missing";
  if (!source || source.body.trim() === "") return "synced";
  if (variant.basis === null || variant.basis < source.revision) return "stale";
  return "synced";
}

/**
 * Apply a text edit: bumps `revision`, and for translations records the source
 * revision the writer was looking at.
 */
export function applyEdit<V extends Pick<Variant, "body" | "revision" | "basis" | "lang">>(
  variant: V,
  body: string,
  sourceLang: LangCode,
  sourceRevisionSeen: number | null
): V {
  if (body === variant.body) return variant;
  const isTranslation = variant.lang !== sourceLang && variant.lang !== MONO_LANG;
  return {
    ...variant,
    body,
    revision: variant.revision + 1,
    basis: isTranslation ? sourceRevisionSeen : null,
  };
}

/** "Still accurate": confirm a translation against the current source without editing it. */
export function confirmSynced<V extends Pick<Variant, "basis">>(variant: V, sourceRevision: number): V {
  return { ...variant, basis: sourceRevision };
}
