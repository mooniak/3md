/**
 * A document's stylesheet: the font and type settings of each text style (Normal text, Heading 1–6,
 * Quote, List item), set separately for each language. Framework-free, like the rest of `src/model`.
 *
 * Inheritance keeps it small: a style stores only what was changed. Anything it leaves out comes
 * from the same language's Normal text (the font and its axes, line height, letter spacing), or
 * from the built-in defaults, which match the editor's own look (headings bold and larger, quotes in
 * italics). Sizes are in points. Each style's size is relative to Normal text: when Normal text's
 * size changes, the others scale with it unless they set their own size. The editor shows sizes
 * relative to Normal text, so each person's text-size setting still works as a zoom.
 */
import type { LangCode } from "./languages";
import type { SegmentAttrs, SegmentKind } from "./types";

export type StyleKey = "normal" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "quote" | "list";

export const STYLE_KEYS: readonly StyleKey[] = ["normal", "h1", "h2", "h3", "h4", "h5", "h6", "quote", "list"];

export const STYLE_LABELS: Record<StyleKey, string> = {
  normal: "Normal text",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  h4: "Heading 4",
  h5: "Heading 5",
  h6: "Heading 6",
  quote: "Quote",
  list: "List item",
};

/** The style a row is shown in; null for code and raw rows (always monospace). */
export function styleKeyFor(kind: SegmentKind, attrs: SegmentAttrs | undefined): StyleKey | null {
  switch (kind) {
    case "paragraph":
      return "normal";
    case "heading": {
      const level = Math.min(6, Math.max(1, Math.round(attrs?.level ?? 1)));
      return `h${level}` as StyleKey;
    }
    case "quote":
      return "quote";
    case "list_item":
      return "list";
    default:
      return null;
  }
}

/** Where a font comes from: files on this computer (not committed), Google Fonts, or the site's web fonts. */
export type FontSource = "local" | "google" | "site";

export interface FontRef {
  source: FontSource;
  /** CSS font-family name */
  family: string;
}

/** One style's settings in one language. Anything left out is inherited (see `resolveStyle`). */
export interface TextStyle {
  font?: FontRef;
  /** Variation axis values by tag (`wght`, `wdth`, `opsz`, `GRAD`, …) */
  axes?: Record<string, number>;
  /** Optical size follows the text size (CSS `font-optical-sizing: auto`). Default true. */
  autoOpsz?: boolean;
  /** Points */
  size?: number;
  /** Unitless multiple of the size */
  lineHeight?: number;
  /** Ems */
  letterSpacing?: number;
  italic?: boolean;
}

export type LangStyles = Partial<Record<StyleKey, TextStyle>>;

export interface Stylesheet {
  version: 1;
  /** By language; languages with no entry keep the editor's default look */
  langs: Record<LangCode, LangStyles>;
}

export const emptyStylesheet = (): Stylesheet => ({ version: 1, langs: {} });

/** The built-in look of each style (matches editor.css). Sizes are multiples of Normal text's. */
const BUILTIN: Record<StyleKey, { ratio: number; wght?: number; lineHeight: number; letterSpacing: number; italic: boolean }> = {
  normal: { ratio: 1, lineHeight: 1.7, letterSpacing: 0, italic: false },
  h1: { ratio: 1.75, wght: 600, lineHeight: 1.35, letterSpacing: 0, italic: false },
  h2: { ratio: 1.45, wght: 600, lineHeight: 1.35, letterSpacing: 0, italic: false },
  h3: { ratio: 1.25, wght: 600, lineHeight: 1.35, letterSpacing: 0, italic: false },
  h4: { ratio: 1.1, wght: 600, lineHeight: 1.35, letterSpacing: 0, italic: false },
  h5: { ratio: 1, wght: 600, lineHeight: 1.35, letterSpacing: 0, italic: false },
  h6: { ratio: 0.9, wght: 600, lineHeight: 1.35, letterSpacing: 0.03, italic: false },
  quote: { ratio: 1, lineHeight: 1.7, letterSpacing: 0, italic: true },
  list: { ratio: 1, lineHeight: 1.7, letterSpacing: 0, italic: false },
};

/** Normal text's size when none is set (Word's and Docs' default). */
export const DEFAULT_SIZE_PT = 11;
export const DEFAULT_WEIGHT = 400;

export type StyleProp = "font" | "axes" | "autoOpsz" | "size" | "lineHeight" | "letterSpacing" | "italic";

export interface ResolvedStyle {
  /** null: the editor's default font for the language */
  font: FontRef | null;
  axes: Record<string, number>;
  autoOpsz: boolean;
  size: number;
  lineHeight: number;
  letterSpacing: number;
  italic: boolean;
  /** Where each setting comes from: this style, Normal text, or the built-in default */
  from: Record<StyleProp, "own" | "normal" | "default">;
  /** Per axis: set here, or inherited (from Normal text or the built-in heading weight) */
  axisFrom: Record<string, "own" | "normal" | "default">;
}

const isSet = <T>(v: T | undefined): v is T => v !== undefined;

/** A style's full settings, with inheritance applied. */
export function resolveStyle(sheet: Stylesheet | null | undefined, lang: LangCode, key: StyleKey): ResolvedStyle {
  const styles = sheet?.langs[lang] ?? {};
  const own = styles[key] ?? {};
  const normal = key === "normal" ? {} : (styles.normal ?? {});
  const builtin = BUILTIN[key];
  const from = {} as ResolvedStyle["from"];

  const pick = <K extends keyof TextStyle>(prop: K & StyleProp, fallback: NonNullable<TextStyle[K]>): NonNullable<TextStyle[K]> => {
    if (isSet(own[prop])) {
      from[prop] = "own";
      return own[prop] as NonNullable<TextStyle[K]>;
    }
    if (isSet(normal[prop])) {
      from[prop] = "normal";
      return normal[prop] as NonNullable<TextStyle[K]>;
    }
    from[prop] = "default";
    return fallback;
  };

  let font: FontRef | null;
  if (own.font) {
    font = own.font;
    from.font = "own";
  } else if (normal.font) {
    font = normal.font;
    from.font = "normal";
  } else {
    font = null;
    from.font = "default";
  }

  // Axes come with their font: a style with a font of its own doesn't take Normal text's axes
  // (they were set for another font's ranges). A heading's built-in weight applies unless set.
  const axes: Record<string, number> = {};
  const axisFrom: Record<string, "own" | "normal" | "default"> = {};
  if (from.font !== "own") {
    for (const [tag, v] of Object.entries(normal.axes ?? {})) {
      axes[tag] = v;
      axisFrom[tag] = "normal";
    }
  }
  if (builtin.wght !== undefined) {
    axes.wght = builtin.wght;
    axisFrom.wght = "default";
  }
  for (const [tag, v] of Object.entries(own.axes ?? {})) {
    axes[tag] = v;
    axisFrom[tag] = "own";
  }
  from.axes = Object.values(axisFrom).includes("own") ? "own" : Object.values(axisFrom).includes("normal") ? "normal" : "default";

  const normalSize = (key === "normal" ? own.size : normal.size) ?? DEFAULT_SIZE_PT;
  let size: number;
  if (isSet(own.size)) {
    size = own.size;
    from.size = "own";
  } else {
    size = round(normalSize * builtin.ratio, 2);
    from.size = key !== "normal" && isSet(normal.size) ? "normal" : "default";
  }

  // Line height, letter spacing and italics are the style's own look first, then Normal text's
  // only for styles that look like it (a heading keeps its tighter line height).
  const looksLikeNormal = builtin.lineHeight === BUILTIN.normal.lineHeight;
  const lineHeight = looksLikeNormal ? pick("lineHeight", builtin.lineHeight) : ownOr(own.lineHeight, builtin.lineHeight, from, "lineHeight");
  const letterSpacing = pick("letterSpacing", builtin.letterSpacing);
  const italic = ownOr(own.italic, builtin.italic, from, "italic");
  const autoOpsz = pick("autoOpsz", true);

  return { font, axes, autoOpsz, size, lineHeight, letterSpacing, italic, from, axisFrom };
}

function ownOr<T>(own: T | undefined, fallback: T, from: ResolvedStyle["from"], prop: StyleProp): T {
  if (own !== undefined) {
    from[prop] = "own";
    return own;
  }
  from[prop] = "default";
  return fallback;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

// -- Editing --------------------------------------------------------------------------------

/** A copy of the sheet with one style changed (`undefined` values clear a setting, so it inherits again). */
export function updateStyle(sheet: Stylesheet, lang: LangCode, key: StyleKey, patch: Partial<TextStyle>): Stylesheet {
  const styles = { ...(sheet.langs[lang] ?? {}) };
  const next: TextStyle = { ...(styles[key] ?? {}) };
  // Names and tags read from font files go into CSS: only safe ones are kept.
  patch = { ...patch };
  if (patch.font && !isSafeFamily(patch.font.family)) patch.font = undefined;
  if (patch.axes) patch.axes = Object.fromEntries(Object.entries(patch.axes).filter(([tag]) => isAxisTag(tag)));
  for (const [prop, value] of Object.entries(patch) as Array<[keyof TextStyle, unknown]>) {
    if (value === undefined) delete next[prop];
    else (next as Record<string, unknown>)[prop] = value;
  }
  if (next.axes && Object.keys(next.axes).length === 0) delete next.axes;
  if (Object.keys(next).length === 0) delete styles[key];
  else styles[key] = next;
  const langs = { ...sheet.langs };
  if (Object.keys(styles).length === 0) delete langs[lang];
  else langs[lang] = styles;
  return { version: 1, langs };
}

/** Set (or with `undefined`, clear) one axis of a style. */
export function setAxis(sheet: Stylesheet, lang: LangCode, key: StyleKey, tag: string, value: number | undefined): Stylesheet {
  if (!isAxisTag(tag)) return sheet;
  const axes = { ...(sheet.langs[lang]?.[key]?.axes ?? {}) };
  if (value === undefined) delete axes[tag];
  else axes[tag] = value;
  return updateStyle(sheet, lang, key, { axes: Object.keys(axes).length ? axes : undefined });
}

// -- Validation -----------------------------------------------------------------------------

/**
 * Family names go into CSS: no quotes, backslashes, braces, semicolons, angle brackets, control
 * characters (CSS treats \f like a newline) or line separators.
 */
export const isSafeFamily = (family: unknown): family is string =>
  typeof family === "string" && /^[^"'\\;{}<>\p{Cc}\p{Zl}\p{Zp}]{1,100}$/u.test(family) && family.trim() === family;

export const isAxisTag = (tag: unknown): tag is string => typeof tag === "string" && /^[A-Za-z0-9]{4}$/.test(tag);

const SOURCES: readonly FontSource[] = ["local", "google", "site"];
const LIMITS = {
  size: [4, 400],
  lineHeight: [0.5, 4],
  letterSpacing: [-0.5, 1],
  axis: [-10000, 10000],
} as const;

const num = (v: unknown, [min, max]: readonly [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

/** A clean stylesheet from anything (stored JSON, a pasted file): unknown keys and unsafe values are dropped. */
export function normalizeStylesheet(input: unknown): Stylesheet {
  const out = emptyStylesheet();
  const langs = (input as { langs?: unknown } | null)?.langs;
  if (!langs || typeof langs !== "object") return out;
  for (const [lang, styles] of Object.entries(langs as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9-]{2,35}$/.test(lang) || !styles || typeof styles !== "object") continue;
    const clean: LangStyles = {};
    for (const key of STYLE_KEYS) {
      const s = (styles as Record<string, unknown>)[key] as Record<string, unknown> | undefined;
      if (!s || typeof s !== "object") continue;
      const style: TextStyle = {};
      const font = s.font as { source?: unknown; family?: unknown } | undefined;
      if (font && SOURCES.includes(font.source as FontSource) && isSafeFamily(font.family)) style.font = { source: font.source as FontSource, family: font.family };
      if (s.axes && typeof s.axes === "object") {
        const axes: Record<string, number> = {};
        for (const [tag, v] of Object.entries(s.axes as Record<string, unknown>)) {
          const n = num(v, LIMITS.axis);
          if (isAxisTag(tag) && n !== undefined) axes[tag] = n;
        }
        if (Object.keys(axes).length) style.axes = axes;
      }
      if (typeof s.autoOpsz === "boolean") style.autoOpsz = s.autoOpsz;
      if (typeof s.italic === "boolean") style.italic = s.italic;
      const size = num(s.size, LIMITS.size);
      if (size !== undefined) style.size = size;
      const lineHeight = num(s.lineHeight, LIMITS.lineHeight);
      if (lineHeight !== undefined) style.lineHeight = lineHeight;
      const letterSpacing = num(s.letterSpacing, LIMITS.letterSpacing);
      if (letterSpacing !== undefined) style.letterSpacing = letterSpacing;
      if (Object.keys(style).length) clean[key] = style;
    }
    if (Object.keys(clean).length) out.langs[lang] = clean;
  }
  return out;
}

export const STYLE_LIMITS = LIMITS;

// -- CSS ------------------------------------------------------------------------------------

/** The editor's own font stack for a language (editor.css), used after a chosen font. */
export function fallbackStack(lang: LangCode): string {
  const base = lang.split("-")[0];
  if (base === "si") return `"Noto Sans Sinhala", "Noto Sans", system-ui, sans-serif`;
  if (base === "ta") return `"Noto Sans Tamil", "Noto Sans", system-ui, sans-serif`;
  return `"Noto Sans", "Noto Sans Sinhala", "Noto Sans Tamil", system-ui, sans-serif`;
}

const fmt = (n: number) => String(round(n, 4));

/**
 * CSS declarations for a resolved style. `relativeTo` (Normal text's size, in points) gives sizes
 * in ems, as the editor shows them; without it, sizes are in points (for a standalone stylesheet).
 */
export function styleDeclarations(style: ResolvedStyle, lang: LangCode, options: { relativeTo?: number; isNormal?: boolean } = {}): Record<string, string> {
  const css: Record<string, string> = {};
  // Checked here too: this is the last step before the text becomes CSS.
  css["font-family"] = style.font && isSafeFamily(style.font.family) ? `"${style.font.family}", ${fallbackStack(lang)}` : "";
  if (options.relativeTo !== undefined) css["font-size"] = options.isNormal ? "" : `${fmt(style.size / options.relativeTo)}em`;
  else css["font-size"] = `${fmt(style.size)}pt`;
  css["line-height"] = fmt(style.lineHeight);
  css["letter-spacing"] = style.letterSpacing ? `${fmt(style.letterSpacing)}em` : "normal";
  css["font-style"] = style.italic ? "italic" : "normal";
  css["font-weight"] = fmt(style.axes.wght ?? DEFAULT_WEIGHT);
  css["font-stretch"] = style.axes.wdth !== undefined ? `${fmt(style.axes.wdth)}%` : "";
  const others = Object.entries(style.axes)
    .filter(([tag]) => isAxisTag(tag) && tag !== "wght" && tag !== "wdth" && (tag !== "opsz" || !style.autoOpsz))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([tag, v]) => `"${tag}" ${fmt(v)}`);
  css["font-variation-settings"] = others.length ? others.join(", ") : "";
  css["font-optical-sizing"] = style.autoOpsz ? "" : "none";
  return css;
}

/** The selector each style's rows have in a language column of the editor. */
export function editorSelector(lang: LangCode, key: StyleKey): string | null {
  if (!/^[\w-]+$/.test(lang)) return null;
  const column = `.segment-editor[data-lang="${lang}"] .segment`;
  if (key === "normal") return `${column}[data-kind="paragraph"]`;
  if (key === "quote") return `${column}[data-kind="quote"]`;
  if (key === "list") return `${column}[data-kind="list_item"]`;
  return `${column}[data-kind="heading"][data-level="${key.slice(1)}"]`;
}

/**
 * The editor's rules for a sheet, keyed `lang:style`. Languages without styles get no rules (the
 * editor's default look); a language with any style gets a rule for every style, so inherited
 * settings show too.
 */
export function editorRules(sheet: Stylesheet, langs: readonly LangCode[]): Map<string, { selector: string; css: Record<string, string> }> {
  const out = new Map<string, { selector: string; css: Record<string, string> }>();
  for (const lang of langs) {
    if (!sheet.langs[lang]) continue;
    const normalSize = resolveStyle(sheet, lang, "normal").size;
    for (const key of STYLE_KEYS) {
      const selector = editorSelector(lang, key);
      if (!selector) continue;
      out.set(`${lang}:${key}`, { selector, css: styleDeclarations(resolveStyle(sheet, lang, key), lang, { relativeTo: normalSize, isNormal: key === "normal" }) });
    }
  }
  return out;
}

/** Every font a sheet uses (each once). */
export function fontsUsed(sheet: Stylesheet): FontRef[] {
  const seen = new Map<string, FontRef>();
  for (const styles of Object.values(sheet.langs)) {
    for (const style of Object.values(styles)) if (style?.font) seen.set(`${style.font.source}:${style.font.family}`, style.font);
  }
  return [...seen.values()];
}
