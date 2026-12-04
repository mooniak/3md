# Multilingual Markdown Specification

**Version:** 0.2
**Date:** 2026-12-04
**Status:** Draft
**Authors:** Pathum Egodawatta
**Formerly:** 3md (Trilingual Markdown). The 3md 0.1 specification is archived at
[archive/SPEC-0.1.md](archive/SPEC-0.1.md).

---

## 1. Introduction

### 1.1 What is Multilingual Markdown?

Multilingual Markdown (**MLMD**) is a plain-text format for one document written in several
languages that stay linked, block by block. It extends
[CommonMark](https://spec.commonmark.org/0.31.2/) 0.31.2: each heading, paragraph, list item
or other block of the document holds its text in every declared language, side by side in the
same file.

```
---
mlmd: "0.2"
---
{{langs|si|ta|en}}

# කොළඹ~கொழும்பு~Colombo

කොළඹ ශ්‍රී ලංකාවේ වාණිජ අගනුවරයි.
෴
கொழும்பு இலங்கையின் வர்த்தக தலைநகரம்.
෴
Colombo is Sri Lanka's commercial capital.
```

This specification defines:

1. the structure of a document: frontmatter, language declaration, body (§2–§4);
2. how the body is divided into **segments**, the aligned blocks, and how each segment's
   text is written per language (§5–§7);
3. **segment markers**, which give a segment a stable id and per-language state (§8);
4. the kinds of segment, and what their text may contain (§9–§11);
5. how 3md 0.1 files are read (§12), and what readers, writers and validators must do (§13).

The format started as 3md, for Sinhala, Tamil and English, the languages of Sri Lanka. Version
0.2 allows any number of languages, so it was renamed. The Kunddaliya (`෴`), a Sinhala
punctuation mark that ended sections in palm-leaf manuscripts, remains the block separator.

### 1.2 Design goals

1. **Plain text, readable by people.** A file can be read and edited in any text editor, kept
   in version control, and diffed line by line.
2. **CommonMark underneath.** The text of each language is CommonMark. A CommonMark tool shows
   an MLMD file as ordinary Markdown with a few extra lines.
3. **Alignment is explicit.** Each segment holds every language's text for the same piece of
   the document, so translations and parallel versions can't drift apart unnoticed.
4. **Nothing is lost.** A reader that meets something it doesn't understand keeps it as text
   and reports it, rather than failing or dropping it.
5. **Stable identity.** A segment can carry an id and per-language state, so tools can match an
   edited file against an earlier one.

This specification defines a storage and interchange format. Authoring tools may present it
however they like (side-by-side columns, one language at a time).

### 1.3 Relationship to CommonMark

- The text of each variant (one language's text of one segment) is CommonMark 0.31.2, with the
  additions and limits in §10.
- MLMD adds lines that CommonMark doesn't have: the language declaration (§4), separator lines
  (`෴`, §6.3), placeholders (§7), segment markers (§8, written as HTML comments, which CommonMark
  tools ignore) and page breaks (§9.9).
- A reader doesn't need a full CommonMark parser to find segments. It recognises only the
  block constructs in §9 (ATX headings, list items, block quotes, fenced code, paragraphs);
  everything inside a variant is left to CommonMark.

### 1.4 Terminology

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**,
**MAY** and **OPTIONAL** are to be interpreted as in
[RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

| Term | Meaning |
|------|---------|
| **Document** | A file conforming to this specification. |
| **Declared languages** | The languages in the document's `{{langs|…}}` line, in order (§4). *N* is their number. |
| **Segment** | One aligned unit of the document: a heading, a paragraph, a list item, a quote, a code block, a raw block, a tab title or a page break (§9). Authoring tools may call it a *block*. |
| **Variant** | One language's text of one segment. |
| **Language-neutral segment** (*mono*) | A segment with a single text that belongs to no language and is the same in all of them, such as code or a table of figures (§5.2). It has one variant, tagged `zxx`. |
| **Anchor language** | The language the other languages' variants are measured against for staleness (§3.2, §8.4). Its frontmatter key is `source`, a name kept from 0.1. |
| **Reader**, **writer** | A program that parses, or produces, documents. A **validator** checks a parsed document against §13.3. |
| **Reference implementation** | `packages/flocks-model/src/trimd/` in this repository (`parse3md`, `serialize3md`, `validate3md`; the code keeps the 3md-era names). |

### 1.5 Files

- Extension: **`.mlmd`**. The legacy extension **`.3md`** MUST be accepted by readers; it names
  the same format (a `.3md` file may be 0.1 or 0.2, §3.1).
- Encoding: UTF-8 (§2.2).
- Several documents that belong together travel in a project container, `.mlmdz`
  ([PROJECT.md](PROJECT.md)).

### 1.6 Versions

| Version | Name | Specification |
|---------|------|---------------|
| 0.1 | 3md (Trilingual Markdown) | [archive/SPEC-0.1.md](archive/SPEC-0.1.md) |
| 0.2 | Multilingual Markdown | this document |

Version numbers continue across the rename. A document says which version it is with the
frontmatter key `mlmd` (§3.1); a document without one is 0.1. Version 0.2 reads almost every
0.1 document the same way; the differences are in §12. Breaking changes may still happen
before 1.0.

---

## 2. Document structure

### 2.1 Parts

A document has three parts, in this order:

```
[frontmatter]            OPTIONAL (§3); writers always write it
language declaration     REQUIRED (§4)
body                     the segments (§5–§9)
```

```
---
mlmd: "0.2"
source: en
title:
  si: කොළඹ
  en: Colombo
---
{{langs|si|ta|en}}

<!-- @intro ta=review stale=ta -->
# කොළඹ~கொழும்பு~Colombo
```

### 2.2 Encoding and line endings

- A document MUST be UTF-8. A reader MUST remove a leading byte order mark.
- Lines end with LF, CRLF or CR; a reader treats all three as LF. Writers SHOULD write LF and
  end the file with a newline.
- A **blank line** is a line that is empty or holds only spaces and tabs.

---

## 3. Frontmatter

If the first line of the document is exactly `---`, the lines up to the next line that is
exactly `---` are the frontmatter: a YAML 1.2 mapping. Invalid YAML, or a value that isn't a
mapping, is an error (`frontmatter-invalid`), and the document is read without it. A frontmatter
that is never closed is an error (`frontmatter-unclosed`) that leaves nothing to read: the
language declaration can't be found.

Writers MUST write a frontmatter with the version key (§3.1), and SHOULD write the version key
first.

### 3.1 Version: `mlmd`

```yaml
mlmd: "0.2"
```

- The value is the version, `"<major>.<minor>"`, as a string. Writers of this version MUST write
  `mlmd: "0.2"`, quoted.
- Readers MUST find the version this way:
  1. the key **`mlmd`**, if present;
  2. otherwise the legacy key **`3md`** (files written before the rename, `3md: "0.2"`);
  3. otherwise the document is version **0.1** (§12).
- Readers SHOULD accept an unquoted number (`mlmd: 0.2`).
- If both keys are present with different values, `mlmd` wins and a reader SHOULD warn
  (`version-conflict`). A value that isn't `<major>.<minor>` is read as the reader's own
  version, with a warning (`bad-version`). A version newer than the reader's is read by the
  reader's rules, with a warning (`newer-version`); what it doesn't understand stays text (§13.2).
- Writers MUST NOT write the `3md` key. A reader that rewrites a document drops it and writes
  `mlmd`.

### 3.2 Anchor language: `source`

```yaml
source: en
```

OPTIONAL. The anchor language: one of the declared languages. Staleness (§8.4) is measured
against it. Default: the first declared language. A value that isn't a declared language is
ignored, with a warning (`bad-source`). Writers SHOULD leave it out when it is the first
declared language.

The key is named `source` for compatibility; it doesn't make the other languages translations.
Every language may be written first-hand.

### 3.3 Title: `title`

```yaml
title:
  si: කොළඹ
  en: Colombo
```

OPTIONAL. The document's title per language, a mapping from declared language tags to strings.
Entries for undeclared languages, and empty strings, are ignored. A plain string is the title in
the anchor language.

### 3.4 Entities: `entities`

As in 0.1. Reusable names with a form per language, referred to in the text as `[[id]]` or
`[[id|display text]]` (§10.4).

```yaml
entities:
  bawa:
    primary: "Geoffrey Bawa"   # REQUIRED: the canonical name
    si: "ජෙෆ්රි බාවා"          # OPTIONAL: per declared language
    ta: "ஜெஃப்ரி பாவா"
    type: person               # other fields: implementation-defined
```

Entity ids MUST be unique. A language without its own form uses `primary`.

### 3.5 Metadata and citations: `metadata`, `citations`

As in 0.1 ([archive/SPEC-0.1.md §7.4–7.5](archive/SPEC-0.1.md#74-metadata-schema)), with any
declared language as a key of `metadata`:

```yaml
metadata:
  si: { author: "…", description: "…" }
  en: { author: "…", description: "…" }
citations:
  ref-001: { type: article, author: "Smith, John", title: "Tropical Modernism", year: 2020 }
```

### 3.6 Tool namespaces

A tool that keeps data of its own in a document MUST put all of it under **one top-level key
named after the tool**, and nothing at the top level besides:

```yaml
---
mlmd: "0.2"
flocks:                       # Flocks Writer's own data
  document: 9b7d41c2-5a0e-4c47-a1f3-0e6a2f1d7c55
  exported: 2026-12-04T08:30:00.000Z
---
```

- The key SHOULD be the tool's name in lower case (`flocks`, `acme-press`). It MUST NOT be a key
  this specification or [PROJECT.md](PROJECT.md) defines.
- What goes inside is the tool's business. Other tools SHOULD NOT rely on it.
- A tool that rewrites a document MUST keep every key it doesn't understand, tool namespaces
  included, unchanged (§3.7).

Keys defined by a companion specification, such as the export keys of [PROJECT.md §3](PROJECT.md#3-documents-exported-for-re-import)
(`document`, `project`, `exported`), are not tool data and sit at the top level. A tool's own settings,
such as Flocks Writer's stylesheet, go under its namespace (`flocks: { styles: … }`).

### 3.7 Other keys

The keys this specification defines are `mlmd`, `3md` (legacy, §3.1), `source`, `title`,
`entities`, `metadata`, `citations` and `status` (deprecated, §3.8). The first four are read into
the document's version, anchor language and title. Readers MUST keep every other key, defined
here or not, and its value, as it is, and writers MUST write it back unchanged when they rewrite
the document. Future versions of this specification may define new top-level keys; tools keep
clear of them by putting their own data under one key named after the tool (§3.6).

### 3.8 Deprecated: `status`

0.1 kept one translation status per language for the whole document
(`status: { si: synced, ta: fuzzy, en: source }`, [0.1 §7.2](archive/SPEC-0.1.md#72-status-schema)).
**It is deprecated.** In 0.2, state is per segment and per language, in segment markers (§8.3,
§8.4).

- Writers SHOULD NOT add `status` to a document. A writer that rewrites a document that has it
  keeps it (§3.7).
- Readers MAY read it, for example as a default for segments without a marker (`fuzzy` →
  `stale`, `machine` → `machine`, `source` → the anchor language). The reference
  implementation keeps it as an unknown key and does not apply it; its validator warns
  (`deprecated-status`).

### 3.9 Reading frontmatter safely

A document may come from anyone. Readers MUST read the frontmatter as plain data: strings,
numbers, booleans, null, sequences and mappings, with no language-specific tags or object
construction. They SHOULD refuse alias bombs and limit the frontmatter's size. The reference
reader uses the YAML 1.2 core schema, without custom tags or merge keys, with unique keys, at
most 20 aliases and at most 64 KiB (`frontmatter-too-large`); values that aren't plain data are
left out with a warning (`frontmatter-value`).

---

## 4. Language declaration

### 4.1 Syntax

```
{{langs|si|ta|en}}
{{langs|en}}
{{langs|en|si|ta|ar}}
{{langs|pt-br|dv}}
```

The first non-blank line after the frontmatter (or of the document, without one) MUST be the
language declaration: `{{langs`, then `|` and a language tag for each language, then `}}`.
Writers write it exactly so, with nothing else on the line; readers MAY ignore spaces around it.

A document without a language declaration is an error (`missing-langs`); there is nothing to
read.

### 4.2 Rules

1. One or more languages. There is no upper limit.
2. Each is a **lowercase BCP-47 tag**: two or three letters, then any number of subtags of two
   to eight letters or digits, each after a hyphen (`si`, `ta`, `en`, `pt-br`, `zh-hant`,
   `es-419`). Pattern: `^[a-z]{2,3}(-[a-z0-9]{2,8})*$`. Others are an error (`invalid-lang`).
3. No tag twice (`duplicate-lang`).
4. `zxx` (ISO 639 "no linguistic content") is reserved for language-neutral segments (§5.2) and
   MUST NOT be declared (`reserved-lang`).

A reader drops a tag that breaks rules 2–4, reports it, and reads the document with the others.

### 4.3 Column order

The order of the declaration is the order of the variants everywhere in the document: in the
inline form, in the block form, and when a tool shows the languages side by side. It doesn't
rank the languages; the anchor language is set separately (§3.2).

---

## 5. Segments

### 5.1 Segments and variants

The body is a sequence of segments. Each segment has:

- an **id**, `[A-Za-z0-9_-]+`, unique in the document: from its marker (§8), or generated by the
  reader when it has none;
- a **kind**: `paragraph`, `heading`, `list_item`, `quote`, `code`, `raw`, `tab` or `page_break`
  (§9), with the kind's attributes (a heading's level, a list item's depth and numbering, a code
  block's info string, a tab's level);
- its **variants**: one per declared language, or a single `zxx` variant (§5.2), or none (a
  page break). Each variant has its text, and optionally a placeholder (§7) and state (§8.3, §8.4).

### 5.2 Language-neutral segments

A language-neutral segment has one text, shown in every language: code, a table of figures, a
URL. It has a single variant, tagged `zxx`. In a document with more than one language, a reader
reads these as language-neutral:

- a single-line block with no separator (§6.2);
- a block of several lines that isn't in block form (§6.3);
- a fenced code block that isn't in block form.

In a document with one language, text belongs to that language, except fenced code, which is
language-neutral. The marker tokens `mono` and `multi` override these rules (§8.6).

### 5.3 Reading the body

A reader reads the body, line by line, after the language declaration:

1. A **segment marker** line (§8), outside fenced code, applies to the next segment. A marker
   with `kind=raw` or `span` starts a region that runs to the next marker (§8.5).
2. **Blank lines**, outside fenced code, separate **chunks**. Inside a fenced code block, blank
   lines and marker-like lines belong to the code.
3. In each chunk:
   1. if it has separator lines (`෴`, outside fenced code), it is in **block form** (§6.3);
   2. otherwise, `{{pagebreak}}` lines (outside fenced code) cut it, each one a page break
      (§9.9), and the parts are read as chunks of their own;
   3. otherwise it is split into the block constructs of §9 (heading, list item, quote, fenced
      code, paragraph), and each construct is a segment, in the **inline form** (§6.1) or
      language-neutral (§5.2).

---

## 6. Writing variants: inline form and block form

### 6.1 Inline form (`~`)

A single-line segment holds its variants on one line, in declaration order, separated by `~`
(U+007E TILDE). The block markup (`# `, `- `, `1. `, `> `) is written once, at the start.

```
{{langs|si|ta|en}}

# හැඳින්වීම~அறிமுகம்~Introduction

කෙටි වාක්‍යය.~குறுகிய வாக்கியம்.~Short sentence.

- පළමු~முதல்~First
- දෙවන~இரண்டாவது~Second
```

Each part is trimmed of surrounding spaces. A part that is a placeholder (§7) is read as one.

### 6.2 When `~` is a separator

A **separator** is a single `~` that is:

- not backslash-escaped (`\~` is CommonMark's escaped tilde, a literal `~`, and stays in the text);
- not inside a code span (`` `~/path` ``);
- not part of a run of two or more tildes (`~~strikethrough~~`, `~~~`).

A line uses the inline form **only if it has exactly *N* − 1 separators**, where *N* is the
number of declared languages. Otherwise:

- no separator, in a document with more than one language: a language-neutral segment (§5.2);
- any other number: the line is kept, whole, as language-neutral text, and the reader reports
  it (`separator-count`). Nothing is lost.

The inline form is for single-line blocks only. A block of several lines with separators in it
is kept as language-neutral text and reported (`inline-multiline`). In a document with one
language, `~` is never a separator.

These rules keep `~200`, URLs with `~` and strikethrough from splitting a line by accident.

### 6.3 Block form (`෴`)

A segment whose variants need several lines, or contain a `~`, is written in block form: each
variant in full, in declaration order, separated by lines holding only `෴` (U+0DF4 SINHALA
PUNCTUATION KUNDDALIYA). Each variant repeats the block markup.

```
{{langs|si|ta|en}}

මෙය දිගු ඡේදයකි.
මෙහි රේඛා කිහිපයක් ඇත.
෴
இது நீண்ட பத்தி.
இதில் பல வரிகள் உள்ளன.
෴
This is a longer paragraph.
It has multiple lines.

## ~200 වසරක්
෴
## ~200 ஆண்டுகள்
෴
## About ~200 years
```

- A separator line is a line that is `෴` with optional spaces around it, outside fenced code.
- A chunk in block form MUST have exactly *N* groups. Any other number is an error
  (`variant-count`); the reader keeps the whole chunk as one language-neutral `raw` segment.
- Leading and trailing blank lines of each group are dropped.
- Without a `kind=raw` or `span` marker (§8.5), a variant can't contain blank lines (they end
  the chunk), except inside fenced code.
- Inside a variant, `~` is ordinary text: block form and inline form never mix.

### 6.4 Several blocks in block form

A variant in block form may hold several blocks, for example a whole list written once per
language, as 0.1 allowed:

```
1. පළමු අයිතමය
2. දෙවන අයිතමය
෴
1. முதல் உருப்படி
2. இரண்டாவது உருப்படி
෴
1. First item
2. Second item
```

The reader splits each variant (other than a placeholder) into the constructs of §9. If every
variant has **the same sequence of block shapes** (the same kinds, and for each block the same
indentation, heading level, ordered or not, and code info string), each position becomes its
own aligned segment: the example above is two list-item segments. A marker before the chunk
applies to the first of them. If the shapes differ, the chunk is one `raw` segment, with each
language's text as written.

### 6.5 Choosing a form (writers)

A writer uses the inline form only when every variant is a placeholder or fits on one line,
contains no `~` at all (escaped or not), and is short (the reference writer's limit is 80
characters). Otherwise it uses the block form. Language-neutral segments are written once, with
no separator.

### 6.6 Documents with one language

With one declared language there is nothing to separate: `~` is plain text, and every block is
that language's text (fenced code excepted, §5.2). A line that is `෴` is still a separator line,
so a writer escapes it (§11).

---

## 7. Placeholders

A variant whose whole text is one of these placeholders has no text:

| Placeholder | Meaning |
|-------------|---------|
| `{{todo}}` | Not written yet. Makes gaps visible in the file. **New in 0.2.** |
| `{{empty}}` | Intentionally left out in this language (as in 0.1). A renderer shows nothing; a validator doesn't report it as missing. |

```
{{langs|si|ta|en}}

# කොළඹ~{{todo}}~Colombo

සිංහල පාඨකයන්ට පමණි.~{{empty}}~{{empty}}
```

- A placeholder is the whole variant: a whole inline part, or a whole block-form group. It
  carries no block markup (`{{todo}}`, not `# {{todo}}`); the segment's kind comes from the other
  variants.
- Writers write `{{todo}}` for every variant that isn't written yet, so block-form variants never
  need to be blank, and blank lines always mean "next chunk".
- A variant whose text is literally `{{todo}}` or `{{empty}}` is escaped (§11).

---

## 8. Segment markers

### 8.1 Syntax

A segment marker is an HTML comment on a line of its own, just before the segment it describes.
CommonMark tools treat it as an HTML comment and show nothing.

```
<!-- @s7f3a ta=review en=approved stale=ta -->
# කොළඹ~கொழும்பு~Colombo
```

- The line, without surrounding spaces, starts with `<!--` and ends with `-->`.
- After `<!--` and optional spaces comes `@` and the segment id, `[A-Za-z0-9_-]+`. **The id is
  required and comes first.**
- Then tokens, separated by spaces: `key` or `key=value`. Keys and values contain no whitespace;
  a key contains no `=`; a list value is comma-separated (`stale=ta,en`). Writers MUST NOT write
  `--` inside a token.
- A marker applies to the next segment. A marker followed by another marker, or by the end of
  the document, has no segment; the reader ignores it, with a warning (`orphan-marker`).
- A marker line inside fenced code is code, not a marker. A line of a segment's text must never
  read as a marker (§10.6).
- An id used twice is an error (`duplicate-id`): the reader gives the second segment a new id.

### 8.2 Tokens

| Token | Meaning | Section |
|-------|---------|---------|
| `@<id>` | The segment's id. Required, first. | §8.1 |
| `<lang>=draft\|review\|approved` | Workflow state of that language's variant. Default `draft`. `<lang>` is a declared tag or `zxx`. | §8.3 |
| `stale=<lang>,…` | These variants are behind the anchor language's text. | §8.4 |
| `machine=<lang>,…` | These variants were machine-translated. | §8.4 |
| `kind=raw` | A raw segment: runs to the next marker, may contain blank lines. | §8.5, §9.7 |
| `span` | A paragraph segment that runs to the next marker (some language has several paragraphs). | §8.5 |
| `mono` / `multi` | Read the segment as language-neutral / as per-language, overriding §5.2. | §8.6 |
| `kind=tab` | The segment is a document tab's title. | §9.8 |
| `level=2\|3` | With `kind=tab`: a child tab. | §9.8 |
| `list=<format>` | How a numbered list item is numbered. | §9.4 |
| `delim=parens` | Numbers in parentheses, `(1)`. | §9.4 |
| `latin` | Latin letters in every language. | §9.4 |
| `start=<n>` / `start=continue` | Numbering restarts at *n*, or continues the list above. | §9.4 |

Writers write a token only when it says something: no `en=draft`, no empty `stale=`.

### 8.3 Workflow state

`<lang>=draft`, `<lang>=review` or `<lang>=approved` sets the workflow state of that language's
variant (`zxx=` for a language-neutral segment). Without one, a variant is `draft`. A state for a
language the segment has no variant in is ignored.

### 8.4 `stale` and `machine`

- `stale=<lang>,…`: these languages' variants are behind the anchor language's variant: the
  anchor text changed after they were written or last confirmed. Writers don't list the anchor
  language itself: its own variant is what the others are measured against.
- `machine=<lang>,…`: these variants were machine-translated (and not yet rewritten by a person).

Tags in these lists that the segment has no variant for are ignored.

### 8.5 Regions: `kind=raw` and `span`

A marker with `kind=raw` or `span` makes its segment run from the line after the marker to the
line before the next marker line, blank lines included. Leading and trailing blank lines are
dropped. The region's text is either in block form (§6.3, separator lines outside fenced code)
or a single text.

- `kind=raw`: the segment is `raw` (§9.7). Each variant is any CommonMark, kept as written.
- `span`: for a paragraph segment where some language has several paragraphs (uneven paragraph
  counts: three short paragraphs in one language, one long one in another). If every variant is
  only paragraphs (or a placeholder), the segment is a `paragraph` whose variants may contain
  blank lines; otherwise it is read as `raw`.
- A single text (no separator lines) is language-neutral in a document with more than one
  language, and belongs to the language in a one-language document, unless `mono` is given.

Because the region runs to the next marker, **the segment after a `kind=raw` or `span` segment
MUST have a marker**, and a region's text MUST NOT contain a line that reads as a marker, even
inside fenced code (§10.6).

```
<!-- @figures span -->
පළමු ඡේදය.

දෙවන ඡේදය.
෴
முதல் பத்தி.
෴
One paragraph covering both.

<!-- @next -->
...
```

### 8.6 `mono` and `multi`

- `mono`: read the segment as language-neutral, whatever §5.2 would say. For example a single
  line `a~b~c` that is a formula, not three languages, or a paragraph in a one-language document
  that belongs to no language.
- `multi`: read the segment as the declared language(s) where §5.2 would make it
  language-neutral. In 0.2 this applies to a fenced code block in a one-language document.

Writers write them only when the reading rules would get the segment wrong.

### 8.7 Reserved tokens and a tool's own tokens

These token keys are **reserved**: this version defines them, and a later version may give them
new values.

```
kind  span  mono  multi  stale  machine  level  list  delim  latin  start
```

So are the declared language tags and `zxx`, as `<lang>=` state tokens. Future versions of this
specification will add tokens without a prefix.

- A reader MUST keep the tokens whose key it doesn't know (any key that isn't reserved, prefixed
  or not) with the segment, and a writer MUST write them back unchanged. This is how a 0.2 tool
  passes on the tokens of a later version, or of another tool.
- A reserved token whose value this version doesn't define (`kind=sidebar`, `si=done`,
  `list=greek`, `start=x`) is ignored; a reader SHOULD warn (`bad-marker-token`).
- A **tool that adds tokens of its own** MUST NOT use a reserved key, and SHOULD prefix its keys
  with its name and a dot: `acme.note=check`, `acme.flag`. A validator rejects a tool token that
  uses a reserved key (`reserved-extra`) or contains whitespace, `=` in the key or `--`
  (`bad-extra`).

Not adopted in 0.2 (proposed and left out): `locked=`, length limits (`chars=`, `words=`) and
revision numbers in markers. Tools that need them use their own tokens.

### 8.8 Segments without markers

Markers are optional. A segment without one gets an id generated by the reader, its variants are
`draft`, not stale and not machine-translated, and its kind comes from its text. Such a document
reads correctly, but its ids change from one reading to the next. A writer that needs ids and
states to survive (an export meant to be read back, [PROJECT.md §3](PROJECT.md)) writes a marker
on every segment.

A writer that writes without markers MUST still write the markers that carry structure: a
`kind=tab` marker (nothing else marks a tab), the `kind=raw` or `span` marker of a segment that
needs one, and a marker on the segment after it, where the region ends (§8.5).

### 8.9 Markers and other HTML comments

Markers are read as structure first, before anything else in the line. Any other HTML comment is
ordinary text of the segment it is in; a renderer MAY drop it from its output, as 0.1 §5.12 did.
A comment that matches §8.1 is always a marker, wherever it is (outside fenced code), so text that
looks like one must be escaped (§10.6).

---

## 9. Segment kinds

| Kind | Written as | Variant text |
|------|-----------|--------------|
| `paragraph` | lines of text | CommonMark inline content; several paragraphs only in a `span` segment |
| `heading` | `#`–`######` + space + text (ATX) | inline content, one line |
| `list_item` | `- ` or `1. ` / `1) `, indented by depth | inline content, no blank lines |
| `quote` | `> ` before each line | inline content, no blank lines |
| `code` | a fenced code block | literal text |
| `raw` | anything, in a `kind=raw` region | any CommonMark |
| `tab` | `kind=tab` marker + a paragraph line | inline content, one line |
| `page_break` | `{{pagebreak}}` | none: no variants |

### 9.1 Paragraph

Lines of text up to a blank line or a line that starts a heading, list item, quote or fenced code
block. Spaces and tabs at the start of each line are not kept. A paragraph's text in one language
is a single paragraph, unless the segment is a `span` segment (§8.5).

### 9.2 Heading

An ATX heading: one to six `#`, then a space or tab and the text, on one line (up to three spaces
of indentation; a closing run of `#` after a space is dropped). The level is the number of `#`.
An empty heading is written as the `#` run alone. Setext headings (underlined with `=` or `-`)
are not recognised: they are read as paragraphs.

### 9.3 List item

A list item is a line starting with `-`, `*` or `+` (unordered), or with one to nine digits and
`.` or `)` (numbered), then a space or tab and the text. Following lines that don't start another
construct and aren't blank continue the item. Writers write `- ` for unordered items and `1. `
(or `1) `, §9.4) for numbered ones; continuation lines are indented to the text.

**Nesting** is the item's depth, 0 for the top level, at most 8. Readers infer it from
indentation relative to the earlier items of the same list: deeper than the item above means
one level deeper; equal means the same level; less means back to the level of the earlier item
with that indentation. The first item's depth is its indentation divided by 3, rounded. Writers indent
3 spaces per level. Any segment other than a list item ends the list.

```
- පළමු~முதல்~First
   - ඇතුළත~உள்ளே~Inside
- දෙවන~இரண்டாவது~Second
```

A depth that jumps by more than one level from the item above is a warning (`list-depth-jump`).

### 9.4 Numbering

The number written in the text is not read: every numbered item is written `1.` (or `1)`), and
how the list is numbered goes in the item's marker. Nothing is written for the defaults.

| Token | Meaning | Default |
|-------|---------|---------|
| `list=<format>` | `decimal`, `lower-alpha`, `upper-alpha`, `lower-roman` or `upper-roman` | by depth: `decimal` → `lower-alpha` → `lower-roman`, repeating |
| `delim=parens` | the number in parentheses, `(1)`; the item is written `1)` | `1.` gives `1.`, `1)` gives `1)` |
| `latin` | Latin letters (a, b, c) in every language, instead of each language's own letters | each language's own |
| `start=<n>` | numbering restarts at *n* here (0 to 999999999) | continues within a list, starts at 1 |
| `start=continue` | numbering carries on from the list above, across what separates them | |

These tokens apply to numbered items only. The marker wins over the text: an item written `1)`
with `delim=parens` is `(1)`. Readers also accept `delim=paren` (`1)`) and `delim=dot` (`1.`);
writers don't write them.

### 9.5 Quote

Consecutive lines starting with `>` (up to three spaces of indentation, then an optional space).
The text is the lines without the `> `. Writers write an empty quote line as `>`.

### 9.6 Code

A fenced code block: a line of three or more backticks or tildes (up to three spaces of
indentation) with an optional info string, the code, and a closing line of the same character,
at least as long. A backtick fence's info string can't contain a backtick. A code block without a
closing fence runs to the end of the document.

- The text is literal: no placeholders, escapes or inline formatting apply inside it.
- A code block is language-neutral unless it is written in block form, one fence per language.
- Writers choose a fence longer than any run of the fence character in the code, and a tilde
  fence when the info string contains a backtick. The info string MUST be one line without
  backticks (`bad-info`).

Indented code blocks (four spaces) are not recognised; use a fenced block.

### 9.7 Raw

A segment whose text is kept exactly as written: tables, HTML embeds, a structure that differs per
language, anything this version has no kind for. It is written after a `kind=raw` marker (§8.5),
or comes from a block form whose shapes differ (§6.4) or has the wrong number of variants.
Renderers pass it to CommonMark as it is.

### 9.8 Tab

A document can be divided into **tabs**, like the tabs of a word-processor document. A tab segment
is the tab's title; the tab runs from it to the next tab segment.

```
<!-- @t1 kind=tab -->
හැඳින්වීම~அறிமுகம்~Introduction

First paragraph of the tab~…~…

<!-- @t2 kind=tab level=2 -->
{{todo}}~{{todo}}~Details
```

- A marker with `kind=tab` makes the next line a tab title, written like a one-line paragraph, in
  the inline or block form. The title is written per language: a language-neutral tab is invalid
  (`mono-tab`), and so is a title of several lines (`multiline-tab`).
- `level=2` or `level=3` makes it a child tab of the tab above (default 1; readers clamp a larger
  level to 3, `bad-tab-level` in a validator).
- If the text under a `kind=tab` marker isn't a paragraph line (a heading, a list), the reader
  reads it as what it is, with a warning (`bad-tab`).
- Writers write tab markers even when they write no other markers.

### 9.9 Page break

```
{{pagebreak}}
```

A line that is exactly `{{pagebreak}}`, outside fenced code, a block form and a `kind=raw` or
`span` region, is a page break: a segment with no text in any language and no variants (`page-break-text` if a document
model gives it some). It may have a marker (for its id). Writers write it as a chunk of its own,
with blank lines around it. A variant whose text is literally `{{pagebreak}}` is escaped (§11).

---

## 10. Text in a variant

### 10.1 CommonMark inline content

The text of a paragraph, heading, list item, quote or tab variant is CommonMark 0.31.2 inline
content: emphasis (`*…*`), strong emphasis (`**…**`), code spans, links, images, autolinks, hard
line breaks and backslash escapes, plus the formatting of §10.2. A raw variant is any CommonMark.

### 10.2 Inline formatting

CommonMark has no syntax for some common formatting. MLMD writes it like this:

| Formatting | Written as | Why |
|------------|------------|-----|
| Strikethrough | `~~text~~` | GFM, the most common Markdown extension for it; a run of two tildes is never a separator (§6.2) |
| Underline | `<u>text</u>` | CommonMark has no syntax for it; `<u>` is what Markdown renderers and word processors read |
| Subscript | `<sub>text</sub>` | likewise |
| Superscript | `<sup>text</sup>` | likewise |

- These three tags are the only HTML the text of a paragraph, heading, list item, quote or tab may
  hold: lower case, no attributes, as an opening and closing pair within one paragraph. A reader
  treats any other tag, or one of these three without its partner, as text; a writer writes such
  text with the `<` escaped (`\<u>`). A reader with HTML turned off still shows well-formed text.
- Writers put the tags outside `~~`, `**` and `*` when they nest (`<u>~~**a**~~</u>b`): those
  delimiters open and close depending on the characters next to them; tags don't.
- A literal `~` in text is written `\~`, so `~~` typed as text never reads as strikethrough.
- A variant with `~~` (or any `~`) is written in block form (§6.5).

Embedded media (video, audio, iframes) is HTML: put it in a fenced code block, as 0.1 §5.8 did, or
in a `raw` segment.

### 10.3 Links and images

Links and images are CommonMark. A link or image belongs to one variant: write it in each
language's variant, with that language's text (and, if needed, its own URL).

```
[ප්‍රලේඛනය](https://docs.example.com/si)~[ஆவணம்](https://docs.example.com/ta)~[Documentation](https://docs.example.com/en)
```

There are no separators inside a link's text or an image's alt text: `[a~b~c](url)` is three
inline parts, `[a`, `b` and `c](url)` (a 0.1 file that relies on this is read differently, §12).
Reference-style links (`[text][ref]` with a `[ref]: url` line) are not supported, as in 0.1.

### 10.4 Entity references

As in 0.1: `[[entity-id]]` shows the entity's form in the variant's language (or its `primary`
name), `[[entity-id|display text]]` shows the given text. The entity is defined in the
frontmatter (§3.4). An undefined entity SHOULD be reported.

### 10.5 Tables

Tables (a GFM extension) aren't a segment kind in 0.2. Write a table in a `raw` segment: once,
language-neutral, if its cells are figures; in block form, one table per language, otherwise. The
0.1 inline-cell form (`| a~b~c | … |`) is not supported (§12).

### 10.6 Text that would read as structure

Some lines can't stay text: the reader would read them as structure. A document model MUST NOT
hold them, and a validator reports them:

| Text | Problem | Code |
|------|---------|------|
| A line that reads as a segment marker (§8.1), in any segment but code | it starts a new segment | `marker-in-body` |
| A line that opens a fenced code block, in any segment but code and raw | it swallows what follows | `fence-in-body` |
| In a paragraph or tab, any line; in a list item or quote, any line after the first: a line that starts a heading, list item, quote or fence | it starts another segment | `block-in-body` |
| A line break in a heading or tab title | they are one line | `multiline-heading`, `multiline-tab` |
| A blank line in a heading, list item, quote or tab | it ends the segment | `blank-line-in-body` |

A writer that is given such text anyway writes it with a backslash before the `<` of the comment
or the first fence character: CommonMark reads `\<` and `` \` `` as the same characters, so the
text looks the same, but its stored form changes.

---

## 11. Escapes

Only these escapes belong to MLMD. Everything else is CommonMark's (`\~`, `\*`, `\\`, …) and
stays in the text as written.

A line of a variant's text (in the block form, or in a segment with a single text), or a whole
inline part, that is exactly one of

```
෴    {{todo}}    {{empty}}    {{pagebreak}}
```

preceded by any number of backslashes, gains one backslash when written and loses one when read.
So text that is literally `෴` is written `\෴`; text that is literally `{{todo}}` is written
`\{{todo}}`; text that is `\෴` is written `\\෴`. The rule doesn't apply inside code.

```
{{langs|en|si}}

\{{todo}}~{{todo}}
```

The first variant's text is the word `{{todo}}`; the second variant isn't written yet.

Unlike 0.1, MLMD doesn't rewrite `\\` to `\`: backslashes are CommonMark's business.

---

## 12. Reading 3md 0.1 files

A document without a version key (§3.1) is 3md 0.1 ([archive/SPEC-0.1.md](archive/SPEC-0.1.md)).
Readers MUST read it, with the rules of this specification. A 0.1 document is a valid 0.2 document
(its three languages, `si`, `ta` and `en`, are one case of §4), and nearly all of it reads the
same way. The differences:

| 0.1 | Read in 0.2 as |
|-----|----------------|
| `status:` frontmatter (0.1 §7.2) | Kept as a deprecated key (§3.8). Readers MAY apply it to every segment. |
| Global `\\` → `\` rewrite (0.1 §6) | Gone: `\\` stays, and CommonMark reads it as one backslash. |
| `~` in a paragraph of several lines | Not split: kept as language-neutral text, with a warning (`inline-multiline`). |
| Separators in link text or image alt text, `[a~b~c](url)`, `![a~b~c](img.png)` (0.1 §5.7.1, §5.7.3) | Split like any inline line, which breaks the link. Readers SHOULD warn (`link-separators`); the fix is one link per language, `[a](url)~[b](url)~[c](url)`. A reader MAY rewrite such a link into one per variant before splitting; the reference implementation warns and doesn't rewrite. |
| Tables with separators in cells (0.1 §5.6.1) | Kept as language-neutral text, with a warning. |
| Indented code blocks (0.1 §5.5.3) | Read as paragraphs. |
| Setext headings (0.1 §5.2.3), thematic breaks | Read as paragraphs (language-neutral). |
| HTML comments removed when parsing (0.1 §5.12) | A comment that matches §8.1 is a marker; others stay in the text (§8.9). |
| Raw HTML (0.1 §5.11) | Kept as text; only `<u>`, `<sub>`, `<sup>` are formatting (§10.2). |
| Mixed separators in one block, an error (0.1 §4.4) | Block form wins; `~` inside a variant is text (§6.3). |
| "Fail fast" error handling (0.1 §8.4) | Keep the text and report (§13.2). |

Writers write 0.2: a document read as 0.1 and written back gets `mlmd: "0.2"`.

---

## 13. Conformance

### 13.1 Documents

A document conforms to this specification if:

1. it is UTF-8, and its frontmatter, if any, is a YAML mapping (§2.2, §3);
2. it has a valid language declaration (§4);
3. every chunk in block form has exactly *N* variants (§6.3), and every inline line it means to
   split has exactly *N* − 1 separators (§6.2);
4. its markers follow §8.1, with unique ids, and the segment after every region has a marker
   (§8.5);
5. reading it gives a document model that passes §13.3 with no errors.

### 13.2 Readers

A conforming reader:

1. reads 0.2 documents by this specification, and 0.1 documents as §12 says; accepts the `mlmd`
   and the legacy `3md` key (§3.1) and the `.mlmd` and `.3md` extensions (§1.5);
2. **never loses text**: what it can't read as structure it keeps, as language-neutral text or a
   `raw` segment, and reports;
3. reports problems as **issues**, each with a line number, a severity (error or warning) and a
   code, instead of stopping;
4. keeps unknown frontmatter keys (§3.7) and unknown marker tokens (§8.7);
5. reads the frontmatter as plain data, within limits (§3.9).

Issues the reference reader reports:

| Code | Severity | Section |
|------|----------|---------|
| `frontmatter-unclosed`, `frontmatter-invalid`, `frontmatter-too-large` | error | §3, §3.9 |
| `frontmatter-value` | warning | §3.9 |
| `version-conflict`, `bad-version`, `newer-version` | warning | §3.1 |
| `bad-source` | warning | §3.2 |
| `missing-langs`, `invalid-lang`, `duplicate-lang`, `reserved-lang` | error | §4 |
| `orphan-marker`, `bad-marker-token` | warning | §8.1, §8.7 |
| `duplicate-id` | error | §8.1 |
| `separator-count`, `inline-multiline` | warning | §6.2 |
| `link-separators` | warning | §6.2, §12 |
| `variant-count` | error | §6.3 |
| `bad-tab` | warning | §9.8 |

### 13.3 Validation

A validator checks a document model (what a reader produced, or what a tool is about to write).
A model with no errors is written and read back without loss. The reference validator,
`validate3md`, checks:

| Code | Severity | Rule | Section |
|------|----------|------|---------|
| `no-langs` | error | at least one language | §4.2 |
| `invalid-lang`, `duplicate-lang`, `reserved-lang` | error | language tags | §4.2 |
| `bad-source` | error | the anchor language is declared | §3.2 |
| `meta-field-key` | warning | `mlmd`, `3md`, `source`, `title` come from the model's own fields, not from other frontmatter | §3.1–§3.3 |
| `deprecated-status` | warning | `status` is deprecated | §3.8 |
| `bad-id`, `duplicate-id` | error | ids are `[A-Za-z0-9_-]+` and unique | §5.1, §8.1 |
| `bad-kind` | error | one of the kinds of §9 | §9 |
| `mixed-mono`, `unknown-variant` | error | a `zxx` variant is the only one; no variants for undeclared languages | §5.2 |
| `bad-workflow` | error | `draft`, `review` or `approved` | §8.3 |
| `omitted-with-text` | warning | an `{{empty}}` variant has no text | §7 |
| `blank-line-in-body`, `multiline-heading`, `multiline-tab` | error | shape of the text | §9, §10.6 |
| `marker-in-body`, `fence-in-body`, `block-in-body` | error | text that would read as structure | §10.6 |
| `bad-info` | error | code info string on one line, without backticks | §9.6 |
| `bad-level` | error | heading level 1–6 | §9.2 |
| `bad-depth` | error | list depth 0–8 | §9.3 |
| `list-depth-jump` | warning | depth rises one level at a time | §9.3 |
| `page-break-text` | error | a page break has no text | §9.9 |
| `bad-tab-level`, `mono-tab` | error | tab level 1–3; a tab title per language | §9.8 |
| `bad-extra` | error | a tool token has no whitespace, no `=` in its key, no `--` | §8.1, §8.7 |
| `reserved-extra` | error | a tool token doesn't use a reserved key or a language tag | §8.7 |

### 13.4 Writers

A conforming writer:

1. writes UTF-8 with LF line endings, the frontmatter with `mlmd: "0.2"` first, then the language
   declaration, then the segments, each after a blank line (consecutive list items may follow
   each other directly);
2. writes only documents that pass §13.3, so that reading the result gives back the same model;
3. chooses the inline or block form as §6.5 says, and escapes as §11 says;
4. keeps unknown frontmatter keys and marker tokens it read (§3.7, §8.7);
5. writes its own data in one namespace key (§3.6) and its own tokens with a prefix (§8.7).

---

## 14. Output

A renderer produces one output per language, or one with all languages side by side. For a
language *L*, each segment contributes:

- its *L* variant, with the block markup of its kind;
- its text, for a language-neutral segment;
- nothing, for an `{{empty}}` variant; for a `{{todo}}` variant, nothing or a visible gap, as the
  tool chooses;
- a page break, for `page_break`; a tab boundary, for `tab` (or a heading, in formats without
  tabs).

```
{{langs|si|ta|en}}

# හැඳින්වීම~அறிமுகம்~Introduction

පෙළ.~உரை.~Text.
```

gives, for `en`:

```markdown
# Introduction

Text.
```

A renderer that produces one HTML document for all languages SHOULD mark each language's part
with its tag (`lang="si"`) and its direction (`dir="rtl"` for right-to-left scripts).

---

## 15. Security considerations

- **Frontmatter** is untrusted: read it as plain data (§3.9). Never evaluate it.
- **HTML**: text may contain HTML (in `raw` segments, code meant as embeds). Renderers that output
  HTML MUST sanitise it.
- **Entity references** and links MUST NOT execute code.
- **Resource limits**: readers SHOULD limit document size and the frontmatter's size, and avoid
  algorithms that are quadratic in a line's length (the reference reader matches headings and
  markers without backtracking regular expressions). Containers ([PROJECT.md](PROJECT.md)) are
  ZIP files: limit entry counts and inflated sizes.
- **Unicode**: readers MUST reject invalid UTF-8 where they decode bytes, and SHOULD beware of
  bidirectional control characters in names a tool turns into file names.

---

## 16. Not covered yet

- Tables as a segment kind, and separators in table cells (§10.5).
- Hand-written item numbers: items are written `1.`, restarts go in the marker (`start=`), and
  numbers typed in the text aren't read (§9.4).
- Thematic breaks (`---`) and setext headings: read as paragraphs.
- Images and other media inside a project container ([PROJECT.md §6](PROJECT.md#6-not-covered-yet)).
- Comments on segments: a later bundle format may carry them as side files keyed by segment id and
  language.

---

## 17. Changelog

### 0.2 (2026-12-04): Multilingual Markdown

Renamed from 3md (Trilingual Markdown) to Multilingual Markdown; extension `.mlmd` (`.3md` still
read). Compared with 0.1 (details in [3MD_V0.2.md](3MD_V0.2.md)):

- Any number of languages, as lowercase BCP-47 tags (§4).
- Frontmatter: `mlmd` version key (legacy `3md`), `source` (anchor language), `title` (§3);
  tool namespaces (§3.6); `status` deprecated (§3.8).
- Segment markers: stable ids, per-language workflow state, `stale`, `machine`, regions (`kind=raw`,
  `span`), `mono`/`multi`, list numbering, tabs; a reserved token list and the rule for tools'
  own tokens (§8).
- `{{todo}}` (§7), page breaks and document tabs (§9.8, §9.9).
- The rule for when `~` is a separator: exactly *N* − 1 (§6.2).
- Several blocks per variant in block form, aligned by shape (§6.4).
- Inline formatting storage: `~~strike~~`, `<u>`, `<sub>`, `<sup>` (§10.2).
- MLMD-specific escapes limited to whole lines (§11); the global `\\` rewrite is gone.
- Readers keep text and report issues instead of failing (§13.2).

### 0.1 (2025-12-29): 3md

The first specification: three languages (`si`, `ta`, `en`), `~` and `෴` separators, `{{empty}}`,
entities, document-level `status`. Archived at [archive/SPEC-0.1.md](archive/SPEC-0.1.md).

---

## Appendix A: Grammar (informative)

Line-level structure. CommonMark inside variants is not expanded; *N* is the number of declared
languages, and the counts it implies are checked as §6 says, not by the grammar.

```ebnf
document      = [ frontmatter ] , { blank-line } , langs-line , body ;
frontmatter   = "---" , LF , yaml , LF , "---" , LF ;
langs-line    = "{{langs" , "|" , lang-tag , { "|" , lang-tag } , "}}" , LF ;
lang-tag      = letter , letter , [ letter ] , { "-" , alnum , alnum , [ alnum ] ,
                [ alnum ] , [ alnum ] , [ alnum ] , [ alnum ] , [ alnum ] } ;  (* lowercase *)

body          = { blank-line | marker-line | page-break | chunk } ;
marker-line   = "<!--" , { ws } , "@" , segment-id , { ws , { ws } , token } , { ws } , "-->" , LF ;
segment-id    = id-char , { id-char } ;                     (* [A-Za-z0-9_-] *)
token         = key , [ "=" , value ] ;                     (* no whitespace; no "=" in key *)
page-break    = "{{pagebreak}}" , LF ;

chunk         = block-form | construct , { construct } ;    (* non-blank lines *)
block-form    = variant-lines , sep-line , variant-lines , { sep-line , variant-lines } ;
sep-line      = { ws } , "෴" , { ws } , LF ;
variant-lines = placeholder , LF | construct , { construct } ;
placeholder   = "{{todo}}" | "{{empty}}" ;

construct     = heading | list-item | quote | fenced-code | paragraph ;
inline-line   = part , "~" , part , { "~" , part } ;        (* exactly N - 1 separators *)
part          = placeholder | inline-text ;
```

## Appendix B: Examples

The [examples/](examples/) directory has complete documents: `.mlmd` files for 0.2, and the 0.1
`.3md` files, kept as legacy fixtures.

### B.1 Minimal document

```
---
mlmd: "0.2"
---
{{langs|si|ta|en}}

හෙලෝ~வணக்கம்~Hello
```

### B.2 Four languages, markers, placeholders

```
---
mlmd: "0.2"
source: en
title:
  en: The Harbour
  si: වරාය
---
{{langs|en|si|ta|ar}}

<!-- @title en=approved si=approved -->
# The Harbour~වරාය~துறைமுகம்~الميناء

<!-- @lede si=review stale=ta machine=ar -->
Ships arrive at dawn.~නැව් අලුයම පැමිණේ.~கப்பல்கள் விடியலில் வருகின்றன.~تصل السفن فجراً.

<!-- @note -->
About ~200 ships a year.
෴
වසරකට නැව් ~200ක් පමණ.
෴
{{todo}}
෴
{{empty}}
```

## Appendix C: From CommonMark

To turn a CommonMark document into Multilingual Markdown:

1. Add the frontmatter `mlmd: "0.2"` and a language declaration, `{{langs|en|si}}`.
2. For each heading, paragraph and list item, add the other languages' text, in the inline form
   (`# Title~ශීර්ෂය`) or the block form, or `{{todo}}` where it isn't written yet.
3. Leave fenced code as it is: it is language-neutral.
4. Put tables and other structures in `kind=raw` segments.

---

## References

- [CommonMark Specification 0.31.2](https://spec.commonmark.org/0.31.2/)
- [GitHub Flavored Markdown: strikethrough](https://github.github.com/gfm/#strikethrough-extension-)
- [YAML 1.2](https://yaml.org/spec/1.2.2/)
- [RFC 2119: Key words for use in RFCs](https://www.rfc-editor.org/rfc/rfc2119)
- [BCP 47: Tags for Identifying Languages](https://www.rfc-editor.org/info/bcp47)
- [Unicode character U+0DF4](https://www.unicode.org/charts/PDF/U0D80.pdf)
- [Multilingual Markdown project container](PROJECT.md)
