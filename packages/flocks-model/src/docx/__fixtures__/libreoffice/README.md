# Review copies saved by LibreOffice

Made on 2026-11-26 with LibreOffice 26.8.3.1 (macOS), from review copies of the sample documents
(`src/samples/`, segment ids `seg-0`, `seg-1`, … as in `../../testing.ts`). Read by `../../libreoffice.test.ts`.

| File | Made from | What was done in LibreOffice |
|---|---|---|
| `letters-si-resaved.docx` | Letters of the Island, Sinhala only | opened and saved as .docx |
| `harbour-table-resaved.docx` | The Harbour Almanac, side by side | opened and saved as .docx |
| `letters-en-edited.docx` | Letters of the Island, English only | "Brahmi" → "the Brahmi script"; "basic letters" made bold; Enter after "Printing reached the island…" and typed "Type foundries followed soon after."; a new Heading 2 "Further reading" at the end; the paragraph "A good typeface is invisible…" deleted; "Conjuncts" changed from Heading 3 to Heading 2 |
| `letters-si-edited.docx` | Letters of the Island, Sinhala only | "ඉතිහාසය" → "ඉතිහාසය සහ සම්ප්‍රදාය"; Enter after "අද සිංහල හෝඩියේ…" and typed "නව ඡේදයක්." |
| `letters-table-comments-resaved.docx` | Letters of the Island, side by side, with three app comments (a thread with a reply, and a whole-row note) | opened and saved as .docx (LibreOffice renumbers the comments and keeps the reply linked) |
| `letters-en-comments-edited.docx` | Letters of the Island, English only, with the same comments | a new comment "Check this number." on "Today the Sinhala script…"; a reply "Agreed, thanks." to "Is this right?" (made through the API, LibreOffice didn't link it to its thread); "Whole-row note" marked resolved |
| `letters-table-edited.docx` | Letters of the Island, side by side | "தீவின் எழுத்துகள்" → "தீவின் அழகிய எழுத்துகள்"; a table row added ("අලුත් පේළිය", "புதிய வரிசை", "A new row") |

The edits (text, structure and comments) were made through LibreOffice's own scripting API (`scripts/docx-fixtures/lo_edit.py`), which edits
the document model the way typing does, then saved with the "MS Word 2007 XML" filter.

## Making them again

1. Write review copies of the samples (any script calling `writeReviewDocx` with `sampleDocument(SAMPLES.letters)` etc.).
2. Copy `lo_edit.py` into a throwaway LibreOffice profile and run it inside LibreOffice (its standalone Python is
   blocked by macOS Gatekeeper on a fresh install; running inside `soffice` works):
   ```sh
   P=/tmp/lo-profile; mkdir -p $P/user/Scripts/python && cp scripts/docx-fixtures/lo_edit.py $P/user/Scripts/python/edit.py
   LO_JOB=job.json LO_OUT=log.txt soffice -env:UserInstallation=file://$P --headless --norestore \
     'vnd.sun.star.script:edit.py$main?language=Python&location=user'
   ```
   `job.json` is a list of `{"in": path, "out": path, "edits": [...]}`; the edit operations are listed in the script.
3. A plain re-save is `soffice --headless --convert-to 'docx:MS Word 2007 XML' file.docx`.

To render a copy to PDF headless on macOS with Sinhala and Tamil visible, point fontconfig at the system fonts
(headless LibreOffice otherwise only sees its bundled fonts, which have neither script): a `fonts.conf` listing
`/System/Library/Fonts`, `/System/Library/Fonts/Supplemental`, `/Library/Fonts` and `~/Library/Fonts`, passed as
`FONTCONFIG_FILE`.
