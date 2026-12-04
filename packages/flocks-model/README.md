# @mooniak/flocks-model

The document model shared by **Flocks Writer** (`mooniak/tritext-content-hub`) and
**Flocks Press** (`mooniak/flocks-press`). One implementation, used by both apps.

- Domain types: documents, segments (the unit of alignment), variants (one language's
  text for one segment), sync state, workflow
- Language registry (BCP-47 tag, name, script, direction)
- Multilingual Markdown (MLMD, formerly 3md) v0.2 parser, serializer and validator (`trimd`;
  the name is kept from the 3md days); see `../../spec/SPEC.md`. Writes `mlmd: "0.2"`, reads
  `mlmd`, the legacy `3md` key, and 0.1 files (no key)
- The Multilingual Markdown project container (`.mlmdz`, legacy `.3mdz`; `../../spec/PROJECT.md`):
  `trimd.readProject3mdz`, `trimd.writeProject3mdz`, and `trimd.documentToTrimd` for exports
  meant for re-import
- List numbering, including each language's own letters
- Sections, alignment shapes, fractional ranks, permissions
- Styles vocabulary (`StyleKey`, `TextStyle`, `FontRef`)
- Content checks and the Word review-copy round trip
- `./body`: CommonMark ↔ ProseMirror conversion of segment bodies (`prosemirror-model`
  only, no editor view), so a body means the same thing in both apps

Framework-free: no React, no Supabase, no editor view. Runs in the browser and in Node.

## How the apps use it

Neither app installs this from npm. Each one **vendors a pinned commit** with its own
`scripts/sync-flocks-model.mjs`, which records the commit and a hash of every file.
`npm test` fails if the vendored copy was edited by hand.

| App | Vendored into | What |
| --- | --- | --- |
| Flocks Writer | `src/model/` | everything under `src/` (tests and fixtures too) |
| Flocks Press | `src/flocks-model/` | the library and the sample corpus, not the tests |

**To change the model:** edit it here, run `npm test`, commit, then re-sync each app
(`npm run sync:flocks-model -- --ref <commit>`).

`src/__fixtures__/samples/` is the shared conformance corpus: real Multilingual Markdown
documents that both apps must read the same way (written before the rename, so they carry the
legacy `3md: "0.2"` key).

## Develop

```bash
npm install
npm test          # vitest (jsdom: the Word round trip uses DOMParser)
npm run type-check
```

Origin: extracted from Flocks Writer's `src/model/` and `src/editor/commonmark.ts` at
tritext-content-hub `refactor` 9c5965e (2026-11-27). Licence: MIT (repo LICENSE);
relicensing the extracted Writer code is still an open, parked decision.
