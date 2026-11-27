# 3md project container v0.1

Status: draft (2026-11-27). Implemented in `packages/flocks-model/src/trimd/project.ts`
(`readProject3mdz`, `writeProject3mdz`) and `exportDocument.ts` (`documentToTrimd`).
Written by Flocks Writer's project export; read by Flocks Publisher's import.

A **3md project** is several 3md documents (v0.2, [3MD_V0.2.md](3MD_V0.2.md)) that belong
together, in order: the chapters of a book, the pages of a site. The container carries them
as one file, with a small manifest that says what the project is and in which order its
documents come.

## 1. The file

- A ZIP archive with the extension **`.3mdz`**.
- At its root, **`project.json`**: the manifest (§2).
- One **`documents/<document-id>.3md`** per document, UTF-8, each a complete 3md document.
- Entries may be stored or deflated. Names are UTF-8.
- Anything else in the archive is ignored by readers of v0.1 (later versions may add entries,
  for example images).

```
harbour-book.3mdz
├── project.json
└── documents/
    ├── 3f0c2a8e-….3md
    └── 9b7d41c2-….3md
```

## 2. `project.json`

```json
{
  "3md-project": "0.1",
  "id": "<project id>",
  "title": "<string>",
  "langs": ["si", "ta", "en"],
  "source": "si",
  "exported": "<ISO 8601>",
  "documents": [
    { "id": "<doc id>", "path": "documents/<doc id>.3md", "title": { "si": "..." } }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `3md-project` | Container version, `"<major>.<minor>"`. This text describes `"0.1"`. |
| `id` | The project's id in the app that wrote it (stable across exports). |
| `title` | The project's title, a single string. |
| `langs` | The project's languages, lowercase BCP-47 tags, in column order (as `{{langs|…}}`). |
| `source` | The project's source language, one of `langs`. |
| `exported` | When the container was written, ISO 8601. |
| `documents` | The documents. **Their order is the project's order.** |

Each entry of `documents`:

| Key | Meaning |
| --- | --- |
| `id` | The document's id, `[A-Za-z0-9_-]+` (a UUID fits). Unique in the project. |
| `path` | Where the document is in the archive. Writers use `documents/<id>.3md`. |
| `title` | The document's title per language (as its frontmatter `title`). May be `{}`. |

A document may have fewer languages than the project, or other ones; its own `{{langs|…}}`
and `source` decide how it is read.

## 3. Documents exported for re-import

A document written so that it can be read back in, by the app that wrote it or by another
(as in a project container, or as a single `.3md` export), carries these frontmatter keys.
3md keeps unknown frontmatter keys as they are, so they need nothing new from a 3md reader;
the reference parser puts them in `TrimdDocument.meta`.

```yaml
---
3md: "0.2"
source: si
title:
  si: වරාය
  en: The Harbour
document: 9b7d41c2-5a0e-4c47-a1f3-0e6a2f1d7c55   # the document's id
project: 3f0c2a8e-77d1-4b9e-9c2a-51e0b4d2a913    # its project's id
exported: 2026-11-27T08:30:00.000Z               # when it was exported
styles: { version: 1, langs: { … } }             # optional: the document's stylesheet
---
```

| Key | Meaning |
| --- | --- |
| `document` | The document's id. Inside a container, the same as its manifest entry's `id`. |
| `project` | The id of the project it belongs to. |
| `exported` | ISO 8601 time of the export. |
| `styles` | Optional. The document's stylesheet as the writing app keeps it (Flocks Writer's `Stylesheet`: `StyleKey` × language → font, size, line height, …; `packages/flocks-model/src/styles.ts`). Readers may use it to seed their own styles. |

**Every segment carries a marker** (`<!-- @id … -->`, 3MD_V0.2 §3) in such exports, so every
segment has a stable id that a later export can be matched against, along with its workflow
state per language and its `stale=` and `machine=` flags.

## 4. Reading

A reader:

1. Opens the ZIP and reads `project.json`. No `project.json`: not a 3md project; refuse it.
2. Checks `3md-project`. **A newer major version is refused**, with a message that says the
   project needs a newer app (for example: *"This project was written in 3md project format
   1.0, which is newer than this app reads (0.1). Update the app to open it."*). A newer
   minor version is read; keys it doesn't know are ignored.
3. Checks the manifest: `id`, `title`, `langs`, `source` (one of `langs`), `exported`, and
   `documents` with a unique `id` and a `path` that stays inside the archive (relative, no
   `..`, no leading `/`, no `\`).
4. Reads each listed document from its `path`, in the manifest's order, as 3md. A listed
   document that is missing is an error. Problems inside a document are that document's
   parse issues, not the container's; a document whose `document` key differs from its entry's
   `id` gets a warning.

Readers should treat containers as untrusted: limit entry count, inflated sizes and ratios
(the reference reader uses the same ZIP limits as its Word import).

## 5. Writing

A writer puts `project.json` first, then the documents in the manifest's order, each at
`documents/<id>.3md`, written with markers and the §3 keys. It writes `"3md-project": "0.1"`.

## 6. Not covered yet

- Media (images) in the container.
- Project-level styles or metadata beyond the manifest (each document carries its own `styles`).
- Sections or nesting of documents: the order is flat.
