import { describe, expect, it } from "vitest";
import { zip } from "../docx/zip";
import { MONO_LANG } from "../languages";
import { emptyStylesheet, updateStyle } from "../styles";
import { BASIC_SAMPLE, HARBOUR_ALMANAC, LETTERS_OF_THE_ISLAND } from "../testing/samples";
import { documentToTrimd, exportFileName, type ExportDocumentInput } from "./exportDocument";
import { parse3md } from "./parse";
import {
  PROJECT_FORMAT_VERSION,
  projectDocumentPath,
  readProject3mdz,
  writeProject3mdz,
  type TrimdProjectManifest,
} from "./project";
import { serialize3md } from "./serialize";
import type { TrimdDocument } from "./types";
import { validate3md } from "./validate";

const EXPORTED = "2026-11-27T08:30:00.000Z";

/** The samples have segments without markers: give those the same ids on every parse. */
const parseFixed = (text: string) => {
  let n = 0;
  return parse3md(text, { idFactory: () => `fixed-${n++}` });
};

/**
 * A parsed sample as the database would hold it: every variant at revision 0, translations
 * flagged stale with no basis, the others confirmed against the source's revision 0.
 */
function asLoaded(text: string, id: string): ExportDocumentInput {
  const { document } = parseFixed(text);
  return {
    id,
    projectId: "proj-1",
    langs: document.langs,
    sourceLang: document.sourceLang,
    title: document.title,
    segments: document.segments.map((s) => ({
      id: s.id,
      kind: s.kind,
      attrs: s.attrs,
      variants: Object.fromEntries(
        Object.entries(s.variants).map(([lang, v]) => [
          lang,
          {
            body: v.body,
            omitted: v.omitted,
            revision: 0,
            basis: lang === document.sourceLang || lang === MONO_LANG ? null : v.stale ? null : 0,
            workflow: v.workflow,
            origin: v.origin,
          },
        ])
      ),
    })),
  };
}

const SAMPLES = [
  { id: "doc-basic", text: BASIC_SAMPLE },
  { id: "doc-letters", text: LETTERS_OF_THE_ISLAND },
  { id: "doc-harbour", text: HARBOUR_ALMANAC },
];

describe("documentToTrimd", () => {
  it.each(SAMPLES)("keeps every segment of $id, with its stale flags, workflow and origin", ({ id, text }) => {
    const parsed = parseFixed(text).document;
    const doc = documentToTrimd(asLoaded(text, id), { exported: EXPORTED });
    expect(doc.segments).toEqual(parsed.segments);
    expect(doc.langs).toEqual(parsed.langs);
    expect(doc.sourceLang).toBe(parsed.sourceLang);
    expect(validate3md(doc).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("adds the export meta, styles only when given", () => {
    const input = asLoaded(BASIC_SAMPLE, "doc-basic");
    expect(documentToTrimd(input, { exported: EXPORTED }).meta).toEqual({ document: "doc-basic", project: "proj-1", exported: EXPORTED });
    const styles = updateStyle(emptyStylesheet(), input.sourceLang, "h1", { size: 24 });
    const doc = documentToTrimd(input, { exported: EXPORTED, styles });
    expect(doc.meta.flocks).toEqual({ styles });
    // The meta survives the file: the frontmatter keeps unknown keys.
    expect(parse3md(serialize3md(doc)).document.meta).toEqual({ document: "doc-basic", project: "proj-1", exported: EXPORTED, flocks: { styles } });
  });

  it("works out staleness from revisions, as the editor shows it", () => {
    const input: ExportDocumentInput = {
      id: "d",
      projectId: "p",
      langs: ["si", "en"],
      sourceLang: "si",
      title: {},
      name: "Notes",
      segments: [
        {
          id: "a",
          kind: "paragraph",
          attrs: {},
          variants: {
            si: { body: "මුල්", omitted: false, revision: 3, basis: null, workflow: "draft", origin: "human" },
            en: { body: "Old", omitted: false, revision: 1, basis: 2, workflow: "approved", origin: "machine" },
          },
        },
        {
          id: "b",
          kind: "paragraph",
          attrs: { limits: { chars: 10 } },
          variants: { si: { body: "අලුත්", omitted: false, revision: 1, basis: null, workflow: "draft", origin: "human" } },
        },
      ],
    };
    const doc = documentToTrimd(input, { exported: EXPORTED });
    expect(doc.title).toEqual({ si: "Notes" });
    expect(doc.segments[0].variants.en).toEqual({ body: "Old", omitted: false, workflow: "approved", stale: true, origin: "machine" });
    expect(doc.segments[0].variants.si.stale).toBe(false);
    // A language with no text yet is written as {{todo}}; limits are the app's, not the file's.
    expect(doc.segments[1].variants.en).toEqual({ body: "", omitted: false, workflow: "draft", stale: false, origin: "human" });
    expect(doc.segments[1].attrs).toEqual({});
  });

  it("exports a subset of the languages, which must include the source", () => {
    const input = asLoaded(LETTERS_OF_THE_ISLAND, "doc-letters");
    const source = input.sourceLang;
    const other = input.langs.find((l) => l !== source)!;
    const doc = documentToTrimd(input, { exported: EXPORTED, langs: [other, source] });
    expect(doc.langs).toEqual(input.langs.filter((l) => l === source || l === other));
    for (const seg of doc.segments) {
      for (const lang of Object.keys(seg.variants)) expect([source, other, MONO_LANG]).toContain(lang);
    }
    expect(() => documentToTrimd(input, { langs: [other] })).toThrow(/source language/);
    expect(() => documentToTrimd(input, { langs: [source, "xx"] })).toThrow(/no xx text/);
  });

  it("writes a marker with the id before every segment", () => {
    for (const { id, text } of SAMPLES) {
      const doc = documentToTrimd(asLoaded(text, id), { exported: EXPORTED });
      const file = serialize3md(doc);
      expect(file.match(/^<!-- @[A-Za-z0-9_-]+[ -]/gm)?.length).toBe(doc.segments.length);
      let generated = 0;
      const back = parse3md(file, { idFactory: () => `generated-${generated++}` }).document;
      expect(generated).toBe(0);
      expect(back.segments.map((s) => s.id)).toEqual(doc.segments.map((s) => s.id));
    }
  });
});

describe("exportFileName", () => {
  it("keeps any script and drops what file systems refuse", () => {
    expect(exportFileName("ලංකා දිවයිනේ ලිපි")).toBe("ලංකා දිවයිනේ ලිපි.mlmd");
    expect(exportFileName('A/B: "c"?')).toBe("A-B- -c--.mlmd");
    expect(exportFileName("..hidden.. ")).toBe("hidden.mlmd");
    expect(exportFileName("evil‮dm3.exe")).toBe("evildm3.exe.mlmd");
    expect(exportFileName("   ", ".mlmdz")).toBe("Untitled.mlmdz");
  });
});

describe("Multilingual Markdown project container", () => {
  function project(): { manifest: TrimdProjectManifest; documents: Record<string, TrimdDocument> } {
    const documents: Record<string, TrimdDocument> = {};
    for (const { id, text } of SAMPLES) documents[id] = documentToTrimd(asLoaded(text, id), { exported: EXPORTED });
    // The project's order, which is not alphabetical.
    const order = ["doc-letters", "doc-basic", "doc-harbour"];
    return {
      manifest: {
        "mlmd-project": PROJECT_FORMAT_VERSION,
        id: "proj-1",
        title: "Samples",
        langs: ["si", "ta", "en"],
        source: "si",
        exported: EXPORTED,
        documents: order.map((id) => ({ id, path: projectDocumentPath(id), title: documents[id].title })),
      },
      documents,
    };
  }

  it("round-trips a project of the three samples, in the project's order", async () => {
    const { manifest, documents } = project();
    const bytes = await writeProject3mdz(manifest, documents);
    const read = await readProject3mdz(bytes);
    expect(read.manifest).toEqual(manifest);
    expect(read.documents.map((d) => d.entry.id)).toEqual(["doc-letters", "doc-basic", "doc-harbour"]);
    for (const { entry, result } of read.documents) {
      expect(result.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(result.document).toEqual(documents[entry.id]);
      expect(result.document.meta.document).toBe(entry.id);
      expect(result.document.meta.project).toBe("proj-1");
    }
  });

  it("refuses a newer major version with a clear message, and reads a newer minor", async () => {
    const write = (manifest: unknown) => zip([{ name: "project.json", data: JSON.stringify(manifest) }]);
    const { manifest } = project();
    const empty = { ...manifest, documents: [] };
    await expect(readProject3mdz(await write({ ...empty, "mlmd-project": "1.0" }))).rejects.toThrow(
      /newer than this app reads \(0\.1\)\. Update the app/
    );
    await expect(readProject3mdz(await write({ ...empty, "mlmd-project": "0.7", future: true }))).resolves.toMatchObject({ documents: [] });
    await expect(readProject3mdz(await write({ ...empty, "mlmd-project": "one" }))).rejects.toThrow(/unreadable "mlmd-project" version/);
  });

  it("reads a container written before the rename (\"3md-project\", documents/<id>.3md, 3md: \"0.2\")", async () => {
    const { manifest, documents } = project();
    const { "mlmd-project": version, ...rest } = manifest;
    const old = { "3md-project": version, ...rest, documents: rest.documents.map((d) => ({ ...d, path: `documents/${d.id}.3md` })) };
    const bytes = await zip([
      { name: "project.json", data: JSON.stringify(old) },
      ...old.documents.map((d) => ({ name: d.path, data: serialize3md(documents[d.id]).replace('mlmd: "0.2"', '3md: "0.2"') })),
    ]);
    const read = await readProject3mdz(bytes);
    expect(read.manifest).toEqual({ ...manifest, documents: old.documents });
    for (const { entry, result } of read.documents) {
      expect(result.issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(result.document).toEqual(documents[entry.id]);
    }
  });

  it("refuses an archive without project.json, and a file that isn't a ZIP", async () => {
    const bytes = await zip([{ name: "documents/a.3md", data: BASIC_SAMPLE }]);
    await expect(readProject3mdz(bytes)).rejects.toThrow(/it has no project\.json/);
    await expect(readProject3mdz(new TextEncoder().encode(BASIC_SAMPLE))).rejects.toThrow(/isn't a Multilingual Markdown project \(\.mlmdz\)/);
  });

  it("refuses a manifest that lists a missing document or a path outside the archive", async () => {
    const { manifest } = project();
    const missing = await zip([{ name: "project.json", data: JSON.stringify(manifest) }]);
    await expect(readProject3mdz(missing)).rejects.toThrow(/lists documents\/doc-letters\.mlmd, but the file isn't in it/);
    const escape = { ...manifest, documents: [{ id: "x", path: "../x.3md", title: {} }] };
    await expect(readProject3mdz(await zip([{ name: "project.json", data: JSON.stringify(escape) }]))).rejects.toThrow(/needs a "path" inside the container/);
  });

  it("warns when a document's own id disagrees with the manifest", async () => {
    const { manifest, documents } = project();
    const one = { ...manifest, documents: [manifest.documents[1]] };
    const text = serialize3md({ ...documents["doc-basic"], meta: { ...documents["doc-basic"].meta, document: "someone-else" } });
    const bytes = await zip([
      { name: "project.json", data: JSON.stringify(one) },
      { name: "documents/doc-basic.mlmd", data: text },
    ]);
    const read = await readProject3mdz(bytes);
    expect(read.documents[0].result.issues.map((i) => i.code)).toContain("project-document-id");
  });

  it("writes only what the manifest lists, at documents/<id>.mlmd", async () => {
    const { manifest, documents } = project();
    await expect(writeProject3mdz({ ...manifest, documents: manifest.documents.slice(1) }, documents)).rejects.toThrow(/isn't listed/);
    await expect(writeProject3mdz(manifest, { "doc-basic": documents["doc-basic"] })).rejects.toThrow(/listed but wasn't given/);
    const moved = manifest.documents.map((d) => ({ ...d, path: `${d.id}.3md` }));
    await expect(writeProject3mdz({ ...manifest, documents: moved }, documents)).rejects.toThrow(/must be at documents\//);
  });
});
