# Multilingual Markdown 0.2: changes from 3md 0.1

Version 0.2 is now the main specification: **[SPEC.md](SPEC.md)**. This page used to hold the
0.2 changes as a list against 0.1 (the format was then called 3md); it is kept as a short
changelog so links to it keep working. The 0.1 specification is archived at
[archive/SPEC-0.1.md](archive/SPEC-0.1.md).

| Change | SPEC.md |
|--------|---------|
| Renamed: 3md (Trilingual Markdown) → **Multilingual Markdown** (MLMD); extension `.mlmd`, `.3md` still read | §1.5, §1.6 |
| Version key `mlmd: "0.2"`; the legacy `3md: "0.2"` is read; no key means 0.1 | §3.1 |
| Any number of languages, lowercase BCP-47 tags; `zxx` reserved for language-neutral text | §4 |
| Frontmatter `source` (anchor language) and per-language `title` | §3.2, §3.3 |
| A tool's own data under one key named after the tool (`flocks:`); unknown keys kept | §3.6, §3.7 |
| Document-level `status:` deprecated in favour of per-segment states | §3.8 |
| Segment markers (`<!-- @id … -->`): stable ids, workflow state per language, `stale`, `machine` | §8 |
| `kind=raw` and `span` regions (blank lines, uneven paragraph counts); `mono` / `multi` | §8.5, §8.6 |
| Reserved marker tokens, and how a tool adds its own | §8.7 |
| `{{todo}}` placeholder | §7 |
| `~` is a separator only when a line has exactly *N* − 1 of them | §6.2 |
| Several blocks per variant in block form, aligned by shape | §6.4 |
| List nesting by indentation; numbering tokens `list=`, `delim=parens`, `latin`, `start=` | §9.3, §9.4 |
| Document tabs (`kind=tab`, `level=`) and page breaks (`{{pagebreak}}`) | §9.8, §9.9 |
| Inline formatting: `~~strike~~`, `<u>`, `<sub>`, `<sup>` | §10.2 |
| MLMD's own escapes are whole lines only; the global `\\` → `\` rewrite is gone | §11 |
| Readers keep the text and report issues instead of failing | §13.2 |
| How 0.1 files read in 0.2 (the breaking differences) | §12 |

The project container that carries several documents is [PROJECT.md](PROJECT.md) (`.mlmdz`,
formerly `.3mdz`).
