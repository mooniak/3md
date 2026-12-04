# Multilingual Markdown Specification

This directory contains the specification documents for **Multilingual Markdown** (MLMD),
formerly **3md** (Trilingual Markdown): a plain-text format for one document written in
several languages, kept aligned block by block. Files end in `.mlmd`; the legacy `.3md` is
still read.

## Specification Documents

### [SPEC.md](SPEC.md)
The complete specification, version 0.2:
- Frontmatter (`mlmd: "0.2"`, anchor language, titles, tool namespaces)
- The language declaration, `{{langs|…}}`, with any number of BCP-47 language tags
- The inline (`~`) and block (`෴`) forms, and when `~` is a separator
- Segment markers: stable ids and per-language state, reserved tokens
- Placeholders (`{{todo}}`, `{{empty}}`), segment kinds (lists, tabs, page breaks, …),
  inline formatting, escapes
- How 3md 0.1 files are read, and what readers, writers and validators must do

This is the canonical reference for implementing Multilingual Markdown tools.

### [3MD_V0.2.md](3MD_V0.2.md)
What changed from 3md 0.1 to Multilingual Markdown 0.2, with links into SPEC.md.

### [PROJECT.md](PROJECT.md)
The Multilingual Markdown project container v0.1: several documents in order, as one
`.mlmdz` file (`project.json` + `documents/<id>.mlmd`; legacy `.3mdz`), and the frontmatter
keys of documents exported for re-import.

### [ERRORS.md](ERRORS.md)
Error handling guide, written for 3md 0.1 with notes on what changed in 0.2. The issue codes of
the 0.2 reference implementation are listed in [SPEC.md §13](SPEC.md#13-conformance).

### [IMPLEMENTATION.md](IMPLEMENTATION.md)
Implementation guidelines for tool builders: parsing strategies, edge cases, output formats,
testing.

### [archive/SPEC-0.1.md](archive/SPEC-0.1.md)
The 3md 0.1 specification (three languages, `si`, `ta` and `en`), kept for reference.

## Examples

The [examples/](examples/) directory contains documents that demonstrate the format and serve as
test cases.

Multilingual Markdown 0.2 (`.mlmd`):

- **[minimal.mlmd](examples/minimal.mlmd)** - The smallest valid document
- **[colombo.mlmd](examples/colombo.mlmd)** - A real-world document about Colombo, as a 0.2 writer writes it
- **[harbour.mlmd](examples/harbour.mlmd)** - Four languages (one right-to-left) and most of 0.2: markers, `{{todo}}`, numbered lists, a raw table, tabs, a page break, inline formatting
- **[one-language.mlmd](examples/one-language.mlmd)** - A document with one language

3md 0.1 (`.3md`, legacy fixtures; every 0.2 reader reads them):

- **[simple-inline.3md](examples/simple-inline.3md)** - Basic inline separators (~)
- **[block-separator.3md](examples/block-separator.3md)** - Block separators (෴) with multi-line content
- **[mixed.3md](examples/mixed.3md)** - Mixed inline and block separators
- **[colombo.3md](examples/colombo.3md)** - Comprehensive real-world example about Colombo city
- **[minimal.3md](examples/minimal.3md)** - Minimal valid 3md document

The 0.1 parser in [../parser](../parser/) splits the `.3md` examples into one file per language
(`.si.md`, `.ta.md`, `.en.md`).

## Specification Status

**Current Version:** 0.2 (Multilingual Markdown)
**Previous Version:** 0.1.0 (3md)
**Status:** Draft
**Last Updated:** 2026-12-04

The specification is under active development. Breaking changes may occur before version 1.0.

## Implementation Conformance

[SPEC.md §13](SPEC.md#13-conformance) defines conforming documents, readers, validators and
writers. In short, a conforming implementation:

1. Reads the version from `mlmd` (or the legacy `3md` key) and reads files without one as 0.1
2. Accepts any number of declared languages (lowercase BCP-47 tags)
3. Handles the inline (`~`, exactly *N* − 1 per line) and block (`෴`) forms
4. Reads segment markers, keeps tokens and frontmatter keys it doesn't know
5. Never loses text: what it can't read as structure it keeps, and reports
6. Reads every example in the examples/ directory without errors

The reference implementation of 0.2 is
[`packages/flocks-model/src/trimd/`](../packages/flocks-model/src/trimd/) (`parse3md`,
`serialize3md`, `validate3md`; the code keeps its 3md-era names).

## Contributing

To propose changes to the specification:

1. Open an issue describing the problem or use case
2. Discuss the proposed change with maintainers
3. Submit a pull request with specification updates
4. Update the examples if the syntax changes

## License

The Multilingual Markdown specification is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

You are free to:
- Implement the specification in any software
- Use Multilingual Markdown files for any purpose
- Build tools and services around the format
- Modify and adapt the specification with attribution

## Related Documents

- [Root README](../README.md) - Overview and use cases
- [Reference implementation, 0.2](../packages/flocks-model/README.md)
- [Parser, 0.1](../parser/README.md) - Reference TypeScript parser for 3md 0.1
- [Documentation](../docs/) - Additional guides and articles
