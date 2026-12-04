/**
 * The Multilingual Markdown project container v0.1 (`spec/PROJECT.md`; formerly the 3md project
 * container): several MLMD documents that belong together, in order, as one `.mlmdz` file. A ZIP
 * with `project.json` at the root and `documents/<document-id>.mlmd`, one per document. Containers
 * written before the rename (`.3mdz`, `"3md-project"`, `documents/<id>.3md`) are read the same way.
 *
 * Framework-free: runs in browsers, webviews and Node (the ZIP code uses the platform's
 * `CompressionStream` / `DecompressionStream`).
 */

import { NotAZipError, unzip, zip, ZipLimitError, type ZipEntry } from "../docx/zip";
import type { LangCode } from "../languages";
import { parse3md } from "./parse";
import { SEGMENT_ID } from "./scan";
import { serialize3md } from "./serialize";
import type { ParseResult, TrimdDocument } from "./types";

/** The container version this code writes. Readers accept any `0.x`; a newer major is refused. */
export const PROJECT_FORMAT_VERSION = "0.1";

/** The file extension of a Multilingual Markdown project container. */
export const PROJECT_EXTENSION = ".mlmdz";

/** The extension of containers written before the rename; readers accept it. */
export const LEGACY_PROJECT_EXTENSION = ".3mdz";

/** The manifest key that holds the container version. */
export const PROJECT_VERSION_KEY = "mlmd-project";

/** The version key of manifests written before the rename; readers accept it. */
export const LEGACY_PROJECT_VERSION_KEY = "3md-project";

/** The manifest's name inside the container. */
export const PROJECT_MANIFEST = "project.json";

export interface TrimdProjectEntry {
  /** Document id (`[A-Za-z0-9_-]+`), the same as the document's `document` frontmatter key */
  id: string;
  /** Path of the document inside the container: `documents/<id>.mlmd` (`.3md` in older containers) */
  path: string;
  /** Per-language document title */
  title: Record<LangCode, string>;
}

export interface TrimdProjectManifest {
  /** Container format version, `"0.1"` (read from `"3md-project"` in older containers) */
  "mlmd-project": string;
  id: string;
  title: string;
  /** The project's languages, in its column order */
  langs: LangCode[];
  /** The project's source language, one of `langs` */
  source: LangCode;
  /** ISO 8601 time the container was written */
  exported: string;
  /** The documents, in the project's order */
  documents: TrimdProjectEntry[];
}

export interface TrimdProject {
  manifest: TrimdProjectManifest;
  /** In the manifest's order. Each document's parse issues are in its `result`. */
  documents: Array<{ entry: TrimdProjectEntry; result: ParseResult }>;
}

/** Where a document lives inside the container. */
export const projectDocumentPath = (documentId: string) => `documents/${documentId}.mlmd`;

const MAJOR = Number(PROJECT_FORMAT_VERSION.split(".")[0]);
const VERSION = /^(\d+)\.(\d+)$/;

const fail = (message: string): never => {
  throw new Error(message);
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringRecord = (v: unknown): v is Record<string, string> => isRecord(v) && Object.values(v).every((s) => typeof s === "string");

/** A relative path inside the archive, with no way out of it. */
const safePath = (p: string) => p !== "" && !p.startsWith("/") && !p.includes("\\") && p.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/** Check a manifest read from a file; returns it typed, or throws an `Error` saying what is wrong. */
function readManifest(value: unknown): TrimdProjectManifest {
  if (!isRecord(value)) fail("project.json must be a JSON object.");
  const m = value as Record<string, unknown>;
  const key = PROJECT_VERSION_KEY in m ? PROJECT_VERSION_KEY : LEGACY_PROJECT_VERSION_KEY;
  const version = m[key];
  if (typeof version !== "string") fail(`project.json has no "${PROJECT_VERSION_KEY}" version, so it isn't a Multilingual Markdown project.`);
  const parsed = VERSION.exec(version as string);
  if (!parsed) fail(`project.json has an unreadable "${key}" version "${String(version)}".`);
  if (Number(parsed![1]) > MAJOR) {
    fail(`This project was written in Multilingual Markdown project format ${version as string}, which is newer than this app reads (${PROJECT_FORMAT_VERSION}). Update the app to open it.`);
  }
  if (typeof m.id !== "string" || m.id === "") fail('project.json has no project "id".');
  if (typeof m.title !== "string") fail('project.json has no "title".');
  if (!Array.isArray(m.langs) || m.langs.length === 0 || !m.langs.every((l) => typeof l === "string")) fail('project.json needs "langs", a list of language tags.');
  if (typeof m.source !== "string" || !(m.langs as string[]).includes(m.source)) fail('project.json\'s "source" must be one of its "langs".');
  if (typeof m.exported !== "string") fail('project.json has no "exported" time.');
  if (!Array.isArray(m.documents)) fail('project.json needs "documents", a list.');

  const seen = new Set<string>();
  const documents = (m.documents as unknown[]).map((d, i): TrimdProjectEntry => {
    const where = `project.json: document ${i + 1}`;
    if (!isRecord(d)) fail(`${where} must be an object.`);
    const e = d as Record<string, unknown>;
    if (typeof e.id !== "string" || !SEGMENT_ID.test(e.id)) fail(`${where} needs an "id" (letters, digits, "-" and "_").`);
    if (seen.has(e.id as string)) fail(`${where}: the id "${e.id as string}" is listed twice.`);
    seen.add(e.id as string);
    if (typeof e.path !== "string" || !safePath(e.path)) fail(`${where} needs a "path" inside the container.`);
    if (e.title !== undefined && !isStringRecord(e.title)) fail(`${where}: "title" must map languages to text.`);
    return { id: e.id as string, path: e.path as string, title: (e.title as Record<string, string> | undefined) ?? {} };
  });

  return {
    "mlmd-project": version as string,
    id: m.id as string,
    title: m.title as string,
    langs: m.langs as string[],
    source: m.source as string,
    exported: m.exported as string,
    documents,
  };
}

async function readEntries(bytes: Uint8Array, include: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  try {
    return await unzip(bytes, { include });
  } catch (e) {
    if (e instanceof NotAZipError) throw new Error(`This isn't a Multilingual Markdown project (${PROJECT_EXTENSION}): ${e.message}.`);
    if (e instanceof ZipLimitError) throw new Error(`This Multilingual Markdown project can't be read: ${e.message}.`);
    throw e;
  }
}

/**
 * Read a `.mlmdz` container (or a legacy `.3mdz` one): the manifest, then each document it lists,
 * parsed with `parse3md`.
 *
 * Throws an `Error` with a readable message when the file isn't a container this code can read:
 * not a ZIP, no `project.json`, a malformed manifest, a newer major version, or a listed document
 * missing. Problems inside a document are not thrown; they are that document's parse issues (plus
 * a warning when its `document` key disagrees with the manifest).
 */
export async function readProject3mdz(bytes: Uint8Array): Promise<TrimdProject> {
  const head = await readEntries(bytes, (name) => name === PROJECT_MANIFEST);
  const raw = head.get(PROJECT_MANIFEST);
  if (!raw) fail(`This isn't a Multilingual Markdown project: it has no ${PROJECT_MANIFEST}.`);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch (e) {
    fail(`${PROJECT_MANIFEST} isn't valid JSON: ${(e as Error).message}`);
  }
  const manifest = readManifest(json);

  const wanted = new Set(manifest.documents.map((d) => d.path));
  const files = await readEntries(bytes, (name) => wanted.has(name));
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const documents = manifest.documents.map((entry) => {
    const data = files.get(entry.path);
    if (!data) fail(`The project lists ${entry.path}, but the file isn't in it.`);
    let text: string;
    try {
      text = decoder.decode(data);
    } catch {
      text = fail(`${entry.path} isn't UTF-8 text.`);
    }
    const result = parse3md(text);
    const declared = result.document.meta.document;
    if (declared !== undefined && declared !== entry.id) {
      result.issues.push({
        line: 0,
        severity: "warning",
        code: "project-document-id",
        message: `${entry.path} says it is document "${String(declared)}", but the project lists it as "${entry.id}"`,
      });
    }
    return { entry, result };
  });
  return { manifest, documents };
}

/**
 * Write a `.mlmdz` container. `documents` holds every document the manifest lists, by id; each is
 * written with markers (`serialize3md`), at the entry's path. The manifest is written as given,
 * with `"mlmd-project"` set to `PROJECT_FORMAT_VERSION`.
 *
 * Throws when an entry's id isn't a valid document id, its path isn't `documents/<id>.mlmd`, a
 * listed document is missing, or a document isn't listed.
 */
export async function writeProject3mdz(manifest: TrimdProjectManifest, documents: Record<string, TrimdDocument>): Promise<Uint8Array> {
  const seen = new Set<string>();
  for (const entry of manifest.documents) {
    if (!SEGMENT_ID.test(entry.id)) fail(`"${entry.id}" isn't a valid document id (letters, digits, "-" and "_").`);
    if (seen.has(entry.id)) fail(`Document "${entry.id}" is listed twice.`);
    seen.add(entry.id);
    if (entry.path !== projectDocumentPath(entry.id)) fail(`Document "${entry.id}" must be at ${projectDocumentPath(entry.id)}, not ${entry.path}.`);
    if (!Object.prototype.hasOwnProperty.call(documents, entry.id)) fail(`Document "${entry.id}" is listed but wasn't given.`);
  }
  for (const id of Object.keys(documents)) if (!seen.has(id)) fail(`Document "${id}" isn't listed in the manifest.`);
  if (!manifest.langs.includes(manifest.source)) fail(`The source language "${manifest.source}" isn't one of the project's languages.`);

  const written: TrimdProjectManifest = {
    "mlmd-project": PROJECT_FORMAT_VERSION,
    id: manifest.id,
    title: manifest.title,
    langs: manifest.langs,
    source: manifest.source,
    exported: manifest.exported,
    documents: manifest.documents.map(({ id, path, title }) => ({ id, path, title })),
  };
  const entries: ZipEntry[] = [
    { name: PROJECT_MANIFEST, data: JSON.stringify(written, null, 2) + "\n" },
    ...manifest.documents.map((entry) => ({ name: entry.path, data: serialize3md(documents[entry.id], { markers: true }) })),
  ];
  const time = new Date(manifest.exported);
  return zip(entries, Number.isNaN(time.getTime()) ? {} : { date: time });
}
