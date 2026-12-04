# Multilingual Markdown Implementation Guide

**For Developers and Tool Builders**

This document gives technical guidance for implementing Multilingual Markdown (MLMD, formerly
3md) readers, writers, validators and converters. It is informative: the rules are in
[SPEC.md](SPEC.md), and where this guide and the specification disagree, the specification
wins. Section references (§) are to SPEC.md.

The reference implementation of 0.2 is
[`packages/flocks-model/src/trimd/`](../packages/flocks-model/src/trimd/) (TypeScript:
`parse3md`, `serialize3md`, `validate3md`; the code keeps its 3md-era names). Reading its tests
alongside this guide is the quickest way to see the edge cases.

---

## Table of Contents

1. [Reader Architecture](#reader-architecture)
2. [Errors and Validation](#errors-and-validation)
3. [Writing Documents](#writing-documents)
4. [Output Formats](#output-formats)
5. [Implementation Tips](#implementation-tips)
6. [Testing](#testing)
7. [Performance](#performance)
8. [Reference Implementations](#reference-implementations)

---

## Reader Architecture

### Pipeline

```
.mlmd (or .3md) text
    ↓
1. Decode UTF-8, drop a BOM, turn CRLF and CR into LF                      §2.2
    ↓
2. Frontmatter: `---` … `---`, YAML read as plain data                      §3, §3.9
   Version: `mlmd`, else legacy `3md`, else 0.1                            §3.1
    ↓
3. Language declaration {{langs|…}}: the column order                      §4
    ↓
4. Body, line by line:                                                     §5.3
   - marker line (outside fenced code) → applies to the next segment       §8
     `kind=raw` / `span` → a region up to the next marker line              §8.5
   - blank line (outside fenced code) → ends the chunk
   - other lines → the current chunk (track fences: blank lines and
     marker-like lines inside a fence belong to the code)
    ↓
5. Each chunk:
   - separator lines (෴, outside fences)  → block form, N groups            §6.3, §6.4
   - else {{pagebreak}} lines (outside fences) → page breaks                §9.9
   - else block constructs (heading, list item, quote, fence, paragraph)
     → each one inline form (exactly N − 1 separators) or language-neutral  §6.1, §6.2
    ↓
6. Apply the pending marker to the first segment pushed:
   id, kind (raw, tab), workflow, stale, machine, list tokens, tool tokens  §8.2
    ↓
7. Document model: frontmatter, languages, anchor language, segments
```

Note what is *not* in the pipeline: there is no "split on `\n\n` and look for `~`" step, no
global escape pass, and no CommonMark parse of the whole document. A reader recognises only the
block constructs of §9; the text inside each variant is handed to CommonMark later, by whatever
renders it.

### Document model

```typescript
interface Document {
  version: string;                      // "0.2", or "0.1" for a file without a version key
  langs: string[];                      // declared order, lowercase BCP-47
  anchorLang: string;                   // frontmatter `source`, default langs[0]
  title: Record<string, string>;        // per language
  meta: Record<string, unknown>;        // every other frontmatter key, kept as is
  segments: Segment[];
}

interface Segment {
  id: string;                           // from the marker, or generated
  kind: "paragraph" | "heading" | "list_item" | "quote" | "code" | "raw" | "tab" | "page_break";
  attrs: {
    level?: number;                     // heading 1–6, tab 1–3
    ordered?: boolean; depth?: number;  // list items
    format?: string; delim?: string; latin?: boolean; start?: number | "continue";
    info?: string;                      // code fence info string
  };
  // One entry per declared language, or a single "zxx" entry (language-neutral),
  // or none (page break).
  variants: Record<string, Variant>;
  extra: Record<string, string>;        // marker tokens this reader doesn't know, kept
}

interface Variant {
  body: string;                         // CommonMark; "" = {{todo}}
  omitted: boolean;                     // {{empty}}
  workflow: "draft" | "review" | "approved";
  stale: boolean;
  origin: "human" | "machine";
}
```

This is the shape of the reference implementation's `TrimdDocument` (it calls the anchor
language `sourceLang`).

---

## Errors and Validation

### Keep the text, report the problem

0.1 asked parsers to fail fast. **0.2 readers never fail on content** (§13.2): anything they
can't read as structure is kept, as language-neutral text or a `raw` segment, and reported as an
issue with a line number, a severity and a code. A writer that writes the model back loses
nothing.

```
warning line 12 separator-count: Expected 2 separators (~) but found 1; kept as language-neutral text

සිංහල~தமிழ்

Possible fixes:
1. Add the missing variant:     සිංහල~தமிழ்~English
2. Mark it as not written yet:  සිංහල~தமிழ்~{{todo}}
3. Leave it out on purpose:     සිංහල~தமிழ்~{{empty}}
```

Only a missing or unusable language declaration leaves nothing to read.

### Two kinds of check

- **Reading** reports what it met in the text: `separator-count`, `variant-count`,
  `orphan-marker`, `duplicate-id`, … (the table in §13.2).
- **Validation** checks a document model, whether it came from a file or from an editor, before
  it is written: ids, kinds, workflow values, text that would read back as structure, reserved
  tokens (the table in §13.3). A model with no validation errors writes and reads back to the
  same model.

[ERRORS.md](ERRORS.md) is the older, 0.1 error guide; its notes say what changed.

---

## Writing Documents

A writer turns a document model into text that reads back to the same model (§13.4). The
reference writer, `serialize3md`, does this:

1. Frontmatter: `mlmd: "0.2"` first, then `source` (only when it isn't the first language),
   `title`, then every other key of `meta` as it was. Never a `3md` key.
2. `{{langs|…}}`.
3. For each segment, a blank line (none between consecutive list items), its marker line, its
   text.
4. Marker: `@id`, then `kind=raw` or `span` if needed, `kind=tab` and `level=`, `mono`/`multi`
   only where the reading rules would get it wrong, `<lang>=review|approved`, `stale=`,
   `machine=`, list tokens, then tool tokens as they were.
5. Text: inline form when every variant is a placeholder or a single short line without `~`;
   otherwise block form, the block markup repeated in each variant (§6.5).
6. Escapes: whole lines that are `෴`, `{{todo}}`, `{{empty}}` or `{{pagebreak}}` get a backslash
   (§11). A line that would read as a marker or a fence gets a backslash before its `<` or
   fence character (§10.6) — the validator reports such text first.

A cheap way to check a writer: for every document model that validates, `read(write(model))`
equals `model`. The reference tests do this for every sample.

### Tool data

Put your tool's own data under one frontmatter key named after it (§3.6), and your own marker
tokens behind a prefix (`acme.note=…`, §8.7). Keep every key and token you don't understand.

---

## Output Formats

### Per-language Markdown

```
document.mlmd → reader → si.md, ta.md, en.md
```

For each language, take each segment's variant in that language (or its language-neutral text),
with the block markup of its kind (§14). Skip `{{empty}}` variants; decide what `{{todo}}`
becomes (nothing, or a visible gap).

```markdown
# හැඳින්වීම

මෙය සරල ලේඛනයකි.

1. පළමු මූලධර්මය
2. දෙවන මූලධර්මය
```

### JSON

A JSON form of the document model above is a convenient interchange for tools that don't want to
parse text:

```json
{
  "version": "0.2",
  "langs": ["si", "ta", "en"],
  "anchorLang": "si",
  "title": { "en": "Colombo" },
  "meta": {},
  "segments": [
    {
      "id": "intro",
      "kind": "heading",
      "attrs": { "level": 1 },
      "variants": {
        "si": { "body": "හැඳින්වීම", "omitted": false, "workflow": "approved", "stale": false, "origin": "human" },
        "ta": { "body": "அறிமுகம்", "omitted": false, "workflow": "review", "stale": true, "origin": "human" },
        "en": { "body": "Introduction", "omitted": false, "workflow": "draft", "stale": false, "origin": "human" }
      },
      "extra": {}
    }
  ]
}
```

### HTML with language attributes

```html
<article lang="si">
  <h1>හැඳින්වීම</h1>
  <p>මෙය සරල ලේඛනයකි.</p>
</article>

<article lang="ta">
  <h1>அறிமுகம்</h1>
  <p>இது ஒரு எளிய ஆவணம்.</p>
</article>

<article lang="ar" dir="rtl">
  <h1>مقدمة</h1>
  <p>هذه وثيقة بسيطة.</p>
</article>
```

Set `dir="rtl"` for right-to-left languages.

### Parallel view

Side by side, one column per language, one row per segment. Because segments are aligned, row
*k* of every column is the same piece of the document. This is the natural view for editors
aligning and reviewing languages.

### Word / DOCX and InDesign

- One document per language, or one document with a column (or table column) per language.
- Map segment kinds to paragraph styles (Heading 1–6, list levels, quote, code); tabs and page
  breaks to section or page breaks.
- InDesign: one story per language (ICML or IDML), with paragraph styles named after the kinds.

### HTML embeds

Embedded media (iframes, video, audio, SVG) is HTML. Write it in a fenced code block (as 0.1
did) or in a `raw` segment. A renderer that knows a code block is an embed (for example by its
info string, ` ```html `) may output it as HTML rather than `<pre><code>`, after sanitising it
(§15).

---

## Implementation Tips

### 1. Finding separators

A separator is a single `~` that isn't escaped, isn't in a code span and isn't part of a `~~`
run (§6.2). Scan the line once:

```python
def find_separators(text: str) -> list[int]:
    out, i = [], 0
    while i < len(text):
        c = text[i]
        if c == '\\':                       # escaped character: skip both
            i += 2
        elif c == '`':                      # code span: skip to the matching run
            run = len(text[i:]) - len(text[i:].lstrip('`'))
            close = text.find('`' * run, i + run)
            # (a matching run must be exactly `run` long; see the reference scan.ts)
            i = close + run if close >= 0 else i + run
        elif c == '~':
            run = len(text[i:]) - len(text[i:].lstrip('~'))
            if run == 1:
                out.append(i)
            i += run
        else:
            i += 1
    return out
```

Then use the inline form only if `len(seps) == len(langs) - 1`. Any other non-zero count: keep
the line whole, as language-neutral text, and report `separator-count`.

### 2. Block form

Split the chunk's lines into groups at lines whose trimmed text is `෴`, **ignoring lines inside
fenced code**. Exactly *N* groups, or keep the whole chunk as one language-neutral `raw` segment
(`variant-count`). Then scan each group into block constructs; if all groups (other than
placeholders) have the same shapes, make one segment per position (§6.4).

### 3. Escapes

MLMD's own escapes are whole lines only (§11): a line (or an inline part) that is exactly `෴`,
`{{todo}}`, `{{empty}}` or `{{pagebreak}}`, after any number of backslashes, loses one backslash
when read and gains one when written. Don't touch any other backslash: `\~`, `\*` and `\\` are
CommonMark's and stay in the text.

### 4. Markers

A marker line, trimmed, matches `<!--`, optional spaces, `@id`, tokens, `-->`. Match it without a
backtracking regular expression (an unclosed comment followed by many spaces is quadratic with
`/^<!--\s*@([\w-]+)(.*?)\s*-->$/`). Keep tokens you don't know in `extra`; ignore, with a
warning, reserved tokens with values you don't know (§8.7).

### 5. Entity resolution

```python
def resolve(entities: dict, entity_id: str, lang: str) -> str:
    entity = entities.get(entity_id)
    if entity is None:
        return entity_id                      # and report it
    return entity.get(lang, entity.get('primary', entity_id))

# [[id]] → resolve(...); [[id|display]] → display
pattern = r'\[\[([^|\]]+)(?:\|([^\]]+))?\]\]'
```

### 6. Frontmatter

Read it as plain data (§3.9): with PyYAML, `yaml.safe_load`; with JavaScript's `yaml`, the core
schema without custom tags. Limit its size, refuse alias bombs, and keep every key you don't
know.

```python
def read_version(meta: dict) -> str:
    for key in ('mlmd', '3md'):              # 3md: files written before the rename
        if key in meta:
            return str(meta[key])
    return '0.1'
```

---

## Testing

### What to test

1. **Valid documents**: every example in [examples/](examples/), `.mlmd` and `.3md`, reads with
   no errors; one, two, three and more languages; a right-to-left language; every segment kind.
2. **Round trips**: for each, `read(write(read(text)))` equals `read(text)`; for the `.mlmd`
   examples, `write(read(text))` equals `text` (they are written in the reference writer's form).
3. **Separators**: `~200`, `~~strike~~`, `` `~/path` ``, `\~`, a wrong count, `~` in a
   paragraph of several lines.
4. **Escapes and placeholders**: text that is literally `{{todo}}`, `෴` or `{{pagebreak}}`; the
   same inside fenced code (no escape).
5. **Markers**: duplicate ids, orphan markers, unknown tokens kept, reserved tokens with unknown
   values ignored, `kind=raw` regions with blank lines and fences.
6. **Legacy**: a 0.1 file (no version key), a `3md: "0.2"` file, a `.3md` file name.
7. **Untrusted input**: YAML tags, alias bombs, huge frontmatter, very long lines of spaces.
8. **Unicode**: ZWJ and ZWNJ in Sinhala and Tamil text survive unchanged.

The reference tests are in `packages/flocks-model/src/trimd/*.test.ts`, with a shared corpus in
`packages/flocks-model/src/__fixtures__/samples/`.

---

## Performance

- Reading is one pass over the lines; keep it linear in the document's length. Avoid regular
  expressions that backtrack on long runs of spaces or `#` (the reference matches ATX headings
  and markers by hand for this reason).
- Large documents can be read as a stream of chunks: a chunk ends at a blank line or a marker
  outside fenced code, except inside a `kind=raw` or `span` region, which ends at the next
  marker.
- Cache parsed documents by path and modification time if your tool opens the same files often.

---

## Reference Implementations

- **Multilingual Markdown 0.2**: [`packages/flocks-model`](../packages/flocks-model/)
  (TypeScript), `src/trimd/`: reader, writer, validator, and the project container
  ([PROJECT.md](PROJECT.md)). Used by Flocks Writer and Flocks Press.
- **3md 0.1**: [`parser/`](../parser/) (TypeScript): splits a 0.1 document into one Markdown file
  per language; a library, a CLI and a remark plugin.

---

## Contributing

See the Contributing section of [spec/README.md](README.md#contributing).

---

**Document Version:** 0.2
**Last Updated:** 2026-12-04
