/**
 * A minimal ZIP writer for OOXML packages: no dependencies, UTF-8 names, entries either
 * deflated (with the platform's `CompressionStream`, when present) or stored.
 *
 * Framework-free. Reading (for the upload side) comes with the reader.
 */

export interface ZipEntry {
  /** Path inside the archive, `/`-separated, no leading slash */
  name: string;
  data: Uint8Array | string;
}

let crcTable: Uint32Array | null = null;

function table(): Uint32Array {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  return crcTable;
}

export function crc32(data: Uint8Array): number {
  const t = table();
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = t[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function" || typeof ReadableStream !== "function") return null;
  try {
    const source = new ReadableStream<BufferSource>({
      start(controller) {
        controller.enqueue(new Uint8Array(data));
        controller.close();
      },
    });
    const reader = source.pipeThrough(new CompressionStream("deflate-raw")).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  } catch {
    return null;
  }
}

/** Inflate, giving up as soon as the output passes `maxSize` (counted as it streams, so a bomb never fills memory). */
async function inflateRaw(data: Uint8Array, maxSize: number, name: string): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") throw new Error("This browser can't read compressed files (no DecompressionStream).");
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(new Uint8Array(data));
      controller.close();
    },
  });
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxSize) {
        reader.cancel().catch(() => {});
        throw new ZipLimitError(`${name} inflates to more than its directory entry says`);
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ZipLimitError) throw e;
    throw new NotAZipError(`Damaged ZIP entry ${name}`);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Thrown when a file isn't a ZIP archive this reader understands (so not a .docx). */
export class NotAZipError extends Error {}

/** Thrown when an archive is bigger than the reader's limits allow (a zip bomb, or simply too large). */
export class ZipLimitError extends Error {}

export interface UnzipLimits {
  /** Entries in the central directory */
  maxEntries: number;
  /** Inflated bytes of one entry */
  maxEntrySize: number;
  /** Inflated bytes of all the entries read */
  maxTotalSize: number;
  /** Inflated ÷ compressed bytes, checked for entries over `ratioFloor` inflated bytes */
  maxRatio: number;
  ratioFloor: number;
}

/**
 * Far above any Word file a person writes (a long book's document.xml is a few MB and compresses
 * about 10:1), far below what would hang or crash the tab.
 */
export const UNZIP_LIMITS: UnzipLimits = {
  maxEntries: 2000,
  maxEntrySize: 20 * 1024 * 1024,
  maxTotalSize: 50 * 1024 * 1024,
  maxRatio: 200,
  ratioFloor: 1024 * 1024,
};

export interface UnzipOptions {
  /** Which entries to inflate (by name); the others are skipped unread. Default: all. */
  include?: (name: string) => boolean;
  limits?: Partial<UnzipLimits>;
}

interface DirectoryEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  start: number;
}

/**
 * Read a ZIP archive's entries (stored or deflated), keyed by name. Sizes and offsets come from the
 * central directory, so archives written with data descriptors (as Word does) read fine.
 *
 * Built for untrusted files: offsets are bounds-checked, entries may not share their data, and
 * inflating stops at the limits (`UNZIP_LIMITS`) with a `ZipLimitError`.
 */
export async function unzip(bytes: Uint8Array, options: UnzipOptions = {}): Promise<Map<string, Uint8Array>> {
  const limits = { ...UNZIP_LIMITS, ...options.limits };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22) throw new NotAZipError("Not a ZIP archive");
  let eocd = bytes.length - 22;
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  while (eocd >= stop && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < stop) throw new NotAZipError("Not a ZIP archive");
  const count = view.getUint16(eocd + 10, true);
  if (count > limits.maxEntries) throw new ZipLimitError(`The archive has ${count} entries (at most ${limits.maxEntries} are read)`);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();

  // The whole directory first, so a bad archive is refused before anything is inflated.
  const entries: DirectoryEntry[] = [];
  const locals = new Set<number>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new NotAZipError("Damaged ZIP directory");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const compressedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    if (at + 46 + nameLength > bytes.length) throw new NotAZipError("Damaged ZIP directory");
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw new NotAZipError("Damaged ZIP entry");
    if (locals.has(local)) throw new ZipLimitError("The archive has entries that share their data (a zip bomb)");
    locals.add(local);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressedSize > bytes.length) throw new NotAZipError(`Damaged ZIP entry ${name}`);
    entries.push({ name, method, crc, compressedSize, size, start });
    at += 46 + nameLength + extraLength + commentLength;
  }

  const out = new Map<string, Uint8Array>();
  let total = 0;
  for (const { name, method, crc, compressedSize, size, start } of entries) {
    if (name.endsWith("/") || (options.include && !options.include(name))) continue;
    // The sizes in the directory are checked up front; inflating then stops at the declared size.
    if (size > limits.maxEntrySize) throw new ZipLimitError(`${name} is too large`);
    if (total + size > limits.maxTotalSize) throw new ZipLimitError("The archive is too large");
    if (size > limits.ratioFloor && size > compressedSize * limits.maxRatio) throw new ZipLimitError(`${name} is compressed too far (a zip bomb)`);
    const data = bytes.subarray(start, start + compressedSize);
    let raw: Uint8Array;
    if (method === 0) raw = data;
    else if (method === 8) raw = await inflateRaw(data, size, name);
    else throw new NotAZipError(`Unsupported compression in ${name}`);
    if (raw.length !== size || crc32(raw) !== crc) throw new NotAZipError(`Damaged ZIP entry ${name}`);
    total += raw.length;
    out.set(name, raw);
  }
  return out;
}

/** DOS date/time fields for a JS date (local time, as ZIP tools expect). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Build a ZIP archive. Entries keep their order (OOXML wants `[Content_Types].xml` first). */
export async function zip(entries: ZipEntry[], options: { compress?: boolean; date?: Date } = {}): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(options.date ?? new Date());
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const raw = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const crc = crc32(raw);
    const deflated = options.compress === false ? null : await deflateRaw(raw);
    const useDeflate = deflated !== null && deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    locals.push(local, body);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);

    offset += local.length + body.length;
  }

  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
