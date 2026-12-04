# Multilingual Markdown project container v0.1

Status: draft (2026-11-27; renamed 2026-12-04). Implemented in
`packages/flocks-model/src/trimd/project.ts` (`readProject3mdz`, `writeProject3mdz`) and
`exportDocument.ts` (`documentToTrimd`). Written by Flocks Writer's project export; read by
Flocks Press's import.

A **Multilingual Markdown project** is several Multilingual Markdown documents
([SPEC.md](SPEC.md), version 0.2) that belong together, in order: the chapters of a book, the
pages of a site. The container carries them as one file, with a small manifest that says what
the project is and in which order its documents come.

**Formerly the 3md project container.** Containers written before the rename use the extension
`.3mdz`, the manifest key `"3md-project"` and document paths ending in `.3md`. Readers MUST
accept them and read them exactly as the current forms (§4); writers use the current forms
(§5).

## 1. The file

- A ZIP archive with the extension **`.mlmdz`** (legacy: `.3mdz`).
- At its root, **`project.json`**: the manifest (§2).
- One **`documents/<document-id>.mlmd`** per document, UTF-8, each a complete Multilingual
  Markdown document.
- Entries may be stored or deflated. Names are UTF-8.
- Anything else in the archive is ignored by readers of v0.1 (later versions may add entries,
  for example images).

```
harbour-book.mlmdz
├── project.json
└── documents/
    ├── 3f0c2a8e-….mlmd
    └── 9b7d41c2-….mlmd
```

## 2. `project.json`

```json
{
  "mlmd-project": "0.1",
  "id": "<project id>",
  "title": "<string>",
  "langs": ["si", "ta", "en"],
  "source": "si",
  "exported": "<ISO 8601>",
  "documents": [
    { "id": "<doc id>", "path": "documents/<doc id>.mlmd", "title": { "si": "..." } }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `mlmd-project` | Container version, `"<major>.<minor>"`. This text describes `"0.1"`. Legacy name: `3md-project`. |
| `id` | The project's id in the app that wrote it (stable across exports). |
| `title` | The project's title, a single string. |
| `langs` | The project's languages, lowercase BCP-47 tags, in column order (as `{{langs|…}}`). |
| `source` | The project's anchor language, one of `langs` (the key keeps its older name, as in a document's frontmatter, SPEC.md §3.2). |
| `exported` | When the container was written, ISO 8601. |
| `documents` | The documents. **Their order is the project's order.** |

Each entry of `documents`:

| Key | Meaning |
| --- | --- |
| `id` | The document's id, `[A-Za-z0-9_-]+` (a UUID fits). Unique in the project. |
| `path` | Where the document is in the archive. Writers use `documents/<id>.mlmd`. |
| `title` | The document's title per language (as its frontmatter `title`). May be `{}`. |

A document may have fewer languages than the project, or other ones; its own `{{langs|…}}`
and `source` decide how it is read.

## 3. Documents exported for re-import

A document written so that it can be read back in, by the app that wrote it or by another
(as in a project container, or as a single `.mlmd` export), carries these frontmatter keys.
Readers keep frontmatter keys they don't know (SPEC.md §3.7), so these need nothing new from a
Multilingual Markdown reader; the reference parser puts them in `TrimdDocument.meta`. They are
defined here, by the container format, so they sit at the top level rather than under a tool's
namespace (SPEC.md §3.6).

```yaml
---
mlmd: "0.2"
source: si
title:
  si: වරාය
  en: The Harbour
document: 9b7d41c2-5a0e-4c47-a1f3-0e6a2f1d7c55   # the document's id
project: 3f0c2a8e-77d1-4b9e-9c2a-51e0b4d2a913    # its project's id
exported: 2026-11-27T08:30:00.000Z               # when it was exported
flocks:                                          # Flocks Writer's own data (SPEC.md §3.6)
  styles: { version: 1, langs: { … } }           # optional: the document's stylesheet
---
```

| Key | Meaning |
| --- | --- |
| `document` | The document's id. Inside a container, the same as its manifest entry's `id`. |
| `project` | The id of the project it belongs to. |
| `exported` | ISO 8601 time of the export. |
| `flocks.styles` | Optional. The document's stylesheet as Flocks Writer keeps it (`Stylesheet`: `StyleKey` × language → font, size, line height, …; `packages/flocks-model/src/styles.ts`), under the tool's namespace (SPEC.md §3.6). Readers may use it to seed their own styles. Older containers put it at the top level as `styles`; readers SHOULD accept that too. |

**Every segment carries a marker** (`<!-- @id … -->`, SPEC.md §8) in such exports, so every
segment has a stable id that a later export can be matched against, along with its workflow
state per language and its `stale=` and `machine=` flags.

## 4. Reading

A reader:

1. Opens the ZIP (whatever its extension: `.mlmdz` or `.3mdz`) and reads `project.json`. No
   `project.json`: not a Multilingual Markdown project; refuse it.
2. Reads the version from `mlmd-project`, or from `3md-project` when there is no `mlmd-project`.
   Neither: refuse it. **A newer major version is refused**, with a message that says the
   project needs a newer app (for example: *"This project was written in Multilingual Markdown
   project format 1.0, which is newer than this app reads (0.1). Update the app to open it."*).
   A newer minor version is read; keys it doesn't know are ignored.
3. Checks the manifest: `id`, `title`, `langs`, `source` (one of `langs`), `exported`, and
   `documents` with a unique `id` and a `path` that stays inside the archive (relative, no
   `..`, no leading `/`, no `\`). The path's extension doesn't matter: older containers use
   `documents/<id>.3md`.
4. Reads each listed document from its `path`, in the manifest's order, as Multilingual
   Markdown (SPEC.md; a document's own version key, `mlmd` or the legacy `3md`, decides how).
   A listed document that is missing is an error. Problems inside a document are that
   document's parse issues, not the container's; a document whose `document` key differs from
   its entry's `id` gets a warning.

Readers should treat containers as untrusted: limit entry count, inflated sizes and ratios
(the reference reader uses the same ZIP limits as its Word import).

## 5. Writing

A writer names the file `<name>.mlmdz`, puts `project.json` first, then the documents in the
manifest's order, each at `documents/<id>.mlmd`, written with markers and the §3 keys. It
writes `"mlmd-project": "0.1"`, and each document with `mlmd: "0.2"`.

## 6. Not covered yet

- Media (images) in the container.
- Project-level styles or metadata beyond the manifest (each document carries its own `flocks.styles`).
- Sections or nesting of documents: the order is flat.
- Comments. A later "bundle" format may carry them as side files keyed by segment id and
  language.
