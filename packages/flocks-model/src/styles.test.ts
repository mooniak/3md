import { describe, expect, it } from "vitest";
import {
  editorRules,
  emptyStylesheet,
  fontsUsed,
  normalizeStylesheet,
  resolveStyle,
  setAxis,
  styleDeclarations,
  styleKeyFor,
  updateStyle,
  type Stylesheet,
} from "./styles";

const november: Stylesheet = {
  version: 1,
  langs: {
    si: {
      normal: { font: { source: "local", family: "November SiL Variable" }, axes: { wght: 350, wdth: 83 }, size: 12 },
      h1: { axes: { wght: 800 } },
      h2: { font: { source: "google", family: "Noto Serif Sinhala" }, size: 20 },
    },
  },
};

describe("styleKeyFor", () => {
  it("maps row kinds to styles", () => {
    expect(styleKeyFor("paragraph", {})).toBe("normal");
    expect(styleKeyFor("heading", { level: 3 })).toBe("h3");
    expect(styleKeyFor("heading", { level: 9 })).toBe("h6");
    expect(styleKeyFor("quote", {})).toBe("quote");
    expect(styleKeyFor("list_item", { ordered: true })).toBe("list");
    expect(styleKeyFor("code", {})).toBeNull();
    expect(styleKeyFor("raw", {})).toBeNull();
  });
});

describe("resolveStyle", () => {
  it("gives the editor's look with no stylesheet", () => {
    const normal = resolveStyle(null, "si", "normal");
    expect(normal).toMatchObject({ font: null, size: 11, lineHeight: 1.7, italic: false, autoOpsz: true, axes: {} });
    const h1 = resolveStyle(emptyStylesheet(), "si", "h1");
    expect(h1).toMatchObject({ size: 19.25, lineHeight: 1.35, axes: { wght: 600 } });
    expect(resolveStyle(null, "si", "quote").italic).toBe(true);
  });

  it("inherits Normal text's font, axes and size scale", () => {
    const h1 = resolveStyle(november, "si", "h1");
    expect(h1.font).toEqual({ source: "local", family: "November SiL Variable" });
    expect(h1.from.font).toBe("normal");
    // Width from Normal text, weight its own; size 12pt × 1.75.
    expect(h1.axes).toEqual({ wght: 800, wdth: 83 });
    expect(h1.axisFrom).toEqual({ wght: "own", wdth: "normal" });
    expect(h1.size).toBe(21);
    expect(h1.from.size).toBe("normal");
    // Quote takes Normal text's line height; a heading keeps its own.
    expect(resolveStyle(november, "si", "quote").axes).toEqual({ wght: 350, wdth: 83 });
  });

  it("doesn't carry Normal text's axes to a style with a font of its own", () => {
    const h2 = resolveStyle(november, "si", "h2");
    expect(h2.font?.family).toBe("Noto Serif Sinhala");
    expect(h2.axes).toEqual({ wght: 600 });
    expect(h2.size).toBe(20);
    expect(h2.from.size).toBe("own");
  });

  it("keeps languages apart", () => {
    expect(resolveStyle(november, "ta", "h1").font).toBeNull();
  });
});

describe("updateStyle and setAxis", () => {
  it("sets and clears settings, dropping empty styles and languages", () => {
    let sheet = updateStyle(emptyStylesheet(), "ta", "h1", { size: 24 });
    sheet = setAxis(sheet, "ta", "h1", "wdth", 75);
    expect(sheet.langs.ta.h1).toEqual({ size: 24, axes: { wdth: 75 } });
    sheet = setAxis(sheet, "ta", "h1", "wdth", undefined);
    expect(sheet.langs.ta.h1).toEqual({ size: 24 });
    sheet = updateStyle(sheet, "ta", "h1", { size: undefined });
    expect(sheet.langs).toEqual({});
  });

  it("doesn't change the sheet it was given", () => {
    const before = JSON.stringify(november);
    updateStyle(november, "si", "normal", { size: 30 });
    setAxis(november, "si", "h1", "wght", 100);
    expect(JSON.stringify(november)).toBe(before);
  });
});

describe("normalizeStylesheet", () => {
  it("keeps a good sheet as it is", () => {
    expect(normalizeStylesheet(JSON.parse(JSON.stringify(november)))).toEqual(november);
  });

  it("drops unsafe and unknown values and clamps numbers", () => {
    const sheet = normalizeStylesheet({
      version: 1,
      langs: {
        si: {
          normal: { font: { source: "google", family: 'Evil"; } body { color: red' }, size: 9000, lineHeight: "2", extra: 1 },
          h1: { axes: { wght: 700, "bad tag": 1, wdth: Number.NaN }, italic: "yes" },
          bogus: { size: 10 },
        },
        'x"]': { normal: { size: 10 } },
        en: null,
      },
    });
    expect(sheet).toEqual({ version: 1, langs: { si: { normal: { size: 400 }, h1: { axes: { wght: 700 } } } } });
    expect(normalizeStylesheet(null)).toEqual(emptyStylesheet());
    expect(normalizeStylesheet({ langs: "x" })).toEqual(emptyStylesheet());
  });
});

describe("CSS", () => {
  it("writes weight and width as font-weight and font-stretch, other axes as variation settings", () => {
    const sheet = setAxis(setAxis(november, "si", "h1", "GRAD", 50), "si", "h1", "opsz", 36);
    const css = styleDeclarations(resolveStyle(sheet, "si", "h1"), "si", { relativeTo: 12 });
    expect(css).toMatchObject({
      "font-family": `"November SiL Variable", "Noto Sans Sinhala", "Noto Sans", system-ui, sans-serif`,
      "font-size": "1.75em",
      "font-weight": "800",
      "font-stretch": "83%",
      // opsz follows the size while autoOpsz is on (the default).
      "font-variation-settings": `"GRAD" 50`,
      "line-height": "1.35",
      "font-style": "normal",
    });
    const manual = styleDeclarations(resolveStyle(updateStyle(sheet, "si", "h1", { autoOpsz: false }), "si", "h1"), "si");
    expect(manual["font-variation-settings"]).toBe(`"GRAD" 50, "opsz" 36`);
    expect(manual["font-optical-sizing"]).toBe("none");
    expect(manual["font-size"]).toBe("21pt");
  });

  it("makes editor rules only for languages with styles, one per style", () => {
    const rules = editorRules(november, ["si", "ta", "en"]);
    expect(rules.size).toBe(9);
    expect(rules.get("si:normal")?.selector).toBe(`.segment-editor[data-lang="si"] .segment[data-kind="paragraph"]`);
    expect(rules.get("si:normal")?.css["font-size"]).toBe("");
    expect(rules.get("si:h3")?.selector).toBe(`.segment-editor[data-lang="si"] .segment[data-kind="heading"][data-level="3"]`);
    expect(rules.get("si:h2")?.css["font-size"]).toBe(`${Math.round((20 / 12) * 10000) / 10000}em`);
    expect(rules.get("si:list")?.selector).toContain(`[data-kind="list_item"]`);
  });

  it("never writes an unsafe family name or axis tag into CSS, even from a style not yet saved", () => {
    // A local font's name table and axis tags are whatever the file says.
    const evil = updateStyle(emptyStylesheet(), "si", "normal", { font: { source: "local", family: 'X"} body{color:red} .a{' }, axes: { '"}*{': 1, wght: 500 } });
    const evilAxis = setAxis(evil, "si", "normal", "a;b}", 3);
    const css = styleDeclarations(resolveStyle(evilAxis, "si", "normal"), "si");
    const text = Object.values(css).join(";");
    expect(text).not.toMatch(/[{}]|color:red/);
    expect(css["font-weight"]).toBe("500");
    // Control characters (CSS newlines like \f) and over-long names are refused too.
    for (const family of ["Foo\fBar", "Foo\u0085Bar", "A\u0000", "x".repeat(101), " Lead"]) {
      expect(styleDeclarations(resolveStyle(updateStyle(emptyStylesheet(), "si", "normal", { font: { source: "local", family } }), "si", "normal"), "si")["font-family"]).toBe("");
      expect(normalizeStylesheet({ langs: { si: { normal: { font: { source: "local", family } } } } })).toEqual(emptyStylesheet());
    }
    // Ordinary names still work, in any script.
    for (const family of ["Noto Sans Sinhala", "November SiL Variable", "Iskoola Pota", "ඉස්කෝල පොත", "Font-Name_2 (Beta) & Co."]) {
      expect(styleDeclarations(resolveStyle(updateStyle(emptyStylesheet(), "si", "normal", { font: { source: "local", family } }), "si", "normal"), "si")["font-family"]).toContain(`"${family}"`);
    }
  });

  it("lists the fonts a sheet uses", () => {
    expect(fontsUsed(november)).toEqual([
      { source: "local", family: "November SiL Variable" },
      { source: "google", family: "Noto Serif Sinhala" },
    ]);
  });
});
