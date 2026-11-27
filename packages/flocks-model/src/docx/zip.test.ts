/**
 * The ZIP reader on hostile archives (zip bombs): it must refuse them quickly, with a clear error,
 * instead of inflating gigabytes.
 */
import { crc32 as nodeCrc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { openReviewDocx, ReviewFileError } from "./read";
import { unzip, ZipLimitError, zip } from "./zip";

const MiB = 1024 * 1024;

/**
 * One local entry of `size` zero bytes (deflated), and `count` central-directory entries that all
 * point at it (overlapping entries), named by `name(i)`.
 */
function bomb(size: number, count: number, name = (i: number) => `word/media/${i}.bin`): Uint8Array {
  const raw = Buffer.alloc(size);
  const comp = deflateRawSync(raw, { level: 9 });
  const crc = nodeCrc32(raw);
  const localName = Buffer.from(name(0));
  const local = Buffer.alloc(30 + localName.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(localName.length, 26);
  localName.copy(local, 30);
  const centrals: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const nm = Buffer.from(name(i));
    const c = Buffer.alloc(46 + nm.length);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(size, 24);
    c.writeUInt16LE(nm.length, 28);
    c.writeUInt32LE(0, 42);
    nm.copy(c, 46);
    centrals.push(c);
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(local.length + comp.length, 16);
  return new Uint8Array(Buffer.concat([local, comp, cd, end]));
}

/** Set the uncompressed size recorded in the central directory (and the local header) of a one-entry archive. */
function lieAboutSize(bytes: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  view.setUint32(22, size, true);
  const eocd = out.length - 22;
  const cd = view.getUint32(eocd + 16, true);
  view.setUint32(cd + 24, size, true);
  return out;
}

async function timed<T>(f: () => Promise<T>): Promise<{ ms: number; result: PromiseSettledResult<T> }> {
  const start = performance.now();
  const [result] = await Promise.allSettled([f()]);
  return { ms: performance.now() - start, result };
}

describe("unzip limits", () => {
  it("still reads an ordinary archive", async () => {
    const files = await unzip(await zip([{ name: "a.xml", data: "<a/>".repeat(1000) }, { name: "b.txt", data: "x" }]));
    expect(new TextDecoder().decode(files.get("b.txt"))).toBe("x");
    expect(files.get("a.xml")!.length).toBe(4000);
  });

  it("inflates only the entries asked for", async () => {
    const bytes = await zip([{ name: "word/document.xml", data: "<w:document/>" }, { name: "word/media/image1.png", data: "png" }]);
    const files = await unzip(bytes, { include: (name) => name.endsWith(".xml") });
    expect([...files.keys()]).toEqual(["word/document.xml"]);
  });

  it("refuses overlapping entries (several directory entries on one local entry)", async () => {
    const { ms, result } = await timed(() => unzip(bomb(1 * MiB, 8)));
    expect(result.status).toBe("rejected");
    expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ZipLimitError);
    expect(ms).toBeLessThan(2000);
  });

  it("refuses an archive with too many entries", async () => {
    const { result } = await timed(() => unzip(bomb(10, 5000)));
    expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ZipLimitError);
  });

  it("refuses an entry that inflates past the per-entry limit, before inflating it", async () => {
    const { ms, result } = await timed(() => unzip(bomb(50 * MiB, 1)));
    expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ZipLimitError);
    expect(ms).toBeLessThan(2000);
  });

  it("stops inflating an entry that is bigger than its directory entry says", async () => {
    // Declared as 1 KiB (passes the declared-size checks), really 50 MiB.
    const { ms, result } = await timed(() => unzip(lieAboutSize(bomb(50 * MiB, 1), 1024)));
    expect(result.status).toBe("rejected");
    expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ZipLimitError);
    expect(ms).toBeLessThan(2000);
  });

  it("refuses an entry with an extreme compression ratio", async () => {
    // 8 MiB of zeros deflate to a few KiB: far past any real Word part.
    const { result } = await timed(() => unzip(bomb(8 * MiB, 1)));
    expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ZipLimitError);
  });

  it("caps the total inflated size", async () => {
    const parts = Array.from({ length: 6 }, (_, i) => ({ name: `p${i}.bin`, data: crypto.getRandomValues(new Uint8Array(65536)) }));
    const bytes = await zip(parts, { compress: false });
    await expect(unzip(bytes, { limits: { maxTotalSize: 300_000 } })).rejects.toBeInstanceOf(ZipLimitError);
    expect((await unzip(bytes, { limits: { maxTotalSize: 400_000 } })).size).toBe(6);
  });

  it("treats out-of-range offsets as a damaged archive, not a crash", async () => {
    const bytes = new Uint8Array(await zip([{ name: "a.txt", data: "hello" }]));
    const view = new DataView(bytes.buffer);
    const cd = view.getUint32(bytes.length - 22 + 16, true);
    view.setUint32(cd + 42, 0x7fffffff, true);
    await expect(unzip(bytes)).rejects.toThrow(/damaged/i);
  });
});

describe("openReviewDocx on a zip bomb", () => {
  it("fails with a message for the user", async () => {
    const bytes = bomb(50 * MiB, 8, (i) => (i === 0 ? "word/document.xml" : `word/footer${i}.xml`));
    const error = await openReviewDocx(bytes).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReviewFileError);
    expect((error as Error).message).toMatch(/too large|can't be read/i);
  });

  it("refuses a file over the upload size limit without unpacking it", async () => {
    const error = await openReviewDocx(new Uint8Array(26 * MiB)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReviewFileError);
    expect((error as Error).message).toMatch(/MB/);
  });

  it("ignores pictures and other parts it doesn't read", async () => {
    // A huge picture that the reader never needs doesn't stop the copy from opening.
    const media = bomb(50 * MiB, 1, () => "word/media/image1.png");
    const files = await unzip(media, { include: (name) => name.endsWith(".xml") });
    expect(files.size).toBe(0);
  });
});
