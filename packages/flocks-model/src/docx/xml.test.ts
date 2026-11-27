import { describe, expect, it } from "vitest";
import { openReviewDocx, ReviewFileError } from "./read";
import { decodeEntities, descendants, MAX_XML_DEPTH, parseXml, textOf } from "./xml";
import { zip } from "./zip";

describe("decodeEntities", () => {
  it("decodes character references", () => {
    expect(decodeEntities("&lt;a&gt; &amp; &#x0DC3; &#3523; &quot;&apos;")).toBe("<a> & ස ස \"'");
  });

  it("turns references to characters that can't exist into U+FFFD instead of throwing", () => {
    expect(decodeEntities("a&#x110000;b")).toBe("a�b");
    expect(decodeEntities("&#99999999999;")).toBe("�");
    expect(decodeEntities("&#xD800;&#xDFFF;")).toBe("��");
    expect(decodeEntities("&#0;")).toBe("�");
    expect(() => parseXml(`<r a="&#x110000;">&#x7FFFFFFF;</r>`)).not.toThrow();
  });
});

describe("parseXml nesting", () => {
  const nested = (depth: number) => "<a>".repeat(depth) + "x" + "</a>".repeat(depth);

  it("reads deeply nested elements up to the limit", () => {
    const doc = parseXml(nested(MAX_XML_DEPTH));
    expect(textOf(doc)).toBe("x");
    expect(descendants(doc, "a")).toHaveLength(MAX_XML_DEPTH - 1);
  });

  it("refuses deeper nesting with a clear error, not a stack overflow", () => {
    expect(() => parseXml(nested(MAX_XML_DEPTH + 1))).toThrow(/nested too deeply/);
    expect(() => parseXml(nested(200_000))).toThrow(/nested too deeply/);
  });

  it("is reported to the user as a damaged file", async () => {
    const bytes = await zip([{ name: "word/document.xml", data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${nested(100_000)}</w:document>` }]);
    await expect(openReviewDocx(bytes)).rejects.toBeInstanceOf(ReviewFileError);
  });

  it("doesn't fail on a damaged relationships part", async () => {
    const bytes = await zip([
      { name: "_rels/.rels", data: `<Relationships>&#x110000;${nested(100_000)}</Relationships>` },
      { name: "word/document.xml", data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>` },
    ]);
    const file = await openReviewDocx(bytes);
    expect(file.stamp).toBeNull();
  });
});
