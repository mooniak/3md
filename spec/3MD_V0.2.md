# 3md v0.2: changes from v0.1

Status: draft. Implemented in `packages/flocks-model/src/trimd/` (used by Flocks Writer
and Flocks Publisher). Written in Flocks Writer (`docs/redesign/3MD_V0.2.md`) and moved here
on 2026-11-27. Several documents travel together in a 3md project container: see
[PROJECT.md](PROJECT.md).

Every valid v0.1 document is still valid in v0.2 and parses the same way, with
the exceptions noted under "Breaking".

## 1. Any number of languages

```
{{langs|si|ta|en|dv}}
```

- One or more lowercase BCP-47 tags (`si`, `ta`, `en`, `pt-br`, …), with no duplicates.
- `zxx` is reserved for language-neutral content and must not be declared.
- The order is the column order. The source language is `langs[0]` unless the frontmatter sets `source`.

## 2. Frontmatter

```yaml
---
3md: "0.2"
source: en            # optional; default is the first declared language
title:                # optional; per-language document title
  si: කොළඹ
  en: Colombo
entities: { … }       # as in v0.1 (becomes the glossary in Phase 4)
---
```

A file without a `3md` key is read as v0.1. Unknown keys are kept as they are.

## 3. Segment markers

An HTML comment on its own line gives the next segment a stable identity and
per-language state. CommonMark tools ignore it.

```
<!-- @s7f3a ta=review en=approved stale=ta -->
# කොළඹ~கொழும்பு~Colombo
```

| Token | Meaning |
|-------|---------|
| `@id` | segment id, `[A-Za-z0-9_-]+`. Required, and must come first. |
| `<lang>=draft\|review\|approved` | workflow state of that variant. Default is `draft`. |
| `stale=<lang>,<lang>` | these translations are behind the source |
| `machine=<lang>,…` | these variants are machine-translated |
| `kind=raw` | the segment runs until the next marker and may contain blank lines |
| `span` | the same, for paragraph segments where some language has several paragraphs (uneven paragraph counts). If the content isn't only paragraphs, it is read as `raw`. |
| `mono` / `multi` | overrides mono detection (only written when detection would get it wrong) |

Other `key=value` tokens are kept for forward compatibility. Segments without
a marker get generated ids when parsed.

## 4. Placeholders

| Placeholder | Meaning |
|-------------|---------|
| `{{todo}}` | **new**: not written yet. Makes gaps visible in the file. |
| `{{empty}}` | intentionally left out in this language (as in v0.1) |

Because of `{{todo}}`, block-form variants never need blank lines, so
blank-line block splitting works without markers.

## 5. When `~` is a separator

A line uses the inline form only if it has **exactly `N − 1`** separators. A
separator is a single `~` that isn't backslash-escaped and isn't inside a code
span. Runs of two or more tildes (`~~strikethrough~~`) are never separators.
Otherwise:

- 0 tildes in a document with more than one language: a mono (language-neutral) block, as in v0.1.
- Any other count: a parse issue is reported, and the line is kept as mono text with nothing lost.

This keeps strikethrough, `~200` and URLs from being split by accident. In a
document with only one language, `~` is never a separator.
`\~` is a normal CommonMark escape and is kept in the body.

Writers choose the inline form only when no variant contains `~` or a line
break. Otherwise they use the block (`෴`) form.

## 6. Escapes

Only two escapes are 3md-specific, and both apply to a whole variant line in
block form:

- A body line that is exactly `෴` is written `\෴`.
- A body that is exactly `{{todo}}` or `{{empty}}` is written with a leading `\`.

Everything else is plain CommonMark. Unlike v0.1, 3md does **not** rewrite `\\`.

## 7. Segment kinds and structure

Each segment maps to one `kind` (`SegmentKind` in `packages/flocks-model/src/types.ts`). In the block form, every
variant repeats the block markup (`# `, `- `, `> `). If every language has the
same sequence of block shapes, each block becomes its own aligned segment, so
a whole list written once per language (as v0.1 allows) becomes one segment
per item. If the shapes differ, the block is read as a single `raw` segment.

List nesting is inferred from indentation relative to earlier items. Writers
indent 3 spaces per level.

A numbered item is written `1.` or, for `1)` and `(1)` numbering, `1)`. How it is numbered goes in
its marker; nothing is written for the defaults:

| Token | Meaning |
|-------|---------|
| `list=<format>` | `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman`, `upper-roman` (default by depth: 1 → a → i) |
| `delim=parens` | numbers in parentheses, `(1)` (the item is written `1)`) |
| `latin` | Latin letters in every language instead of each language's own |
| `start=<n>` / `start=continue` | numbering restarts at n here, or carries on from the list above |

## Breaking

- v0.1's global `\\` → `\` rewrite is gone; backslashes are CommonMark's business.
- A multi-line paragraph containing `~` is reported as an issue and kept as mono, instead of being split.

## Not covered yet

- Tables with inline `~` in cells (v0.1 §5). For now, write tables in `raw` segments.
- Hand-written item numbers: items are written as `1.` (restarts go in the marker, `start=`), and
  numbers typed in the text aren't read.
- Thematic breaks (`---`) and setext headings are read as paragraphs.
