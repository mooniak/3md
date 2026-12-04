/**
 * A small, namespace-aware XML reader for OOXML parts. Framework-free (no DOMParser), so the
 * reader also runs in workers and scripts.
 *
 * Element and attribute names are normalised to canonical prefixes by namespace URI (`w:`, `r:`,
 * …), whatever prefixes the file used. Strict OOXML namespaces map to the same prefixes.
 */

export interface XmlElement {
  /** Canonical qualified name, e.g. `w:p`; unknown namespaces keep their written prefix */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export type XmlNode = XmlElement | string;

const CANONICAL: Record<string, string> = {
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://purl.oclc.org/ooxml/wordprocessingml/main": "w",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
  "http://schemas.openxmlformats.org/package/2006/relationships": "pr",
  "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties": "cp",
  "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes": "vt",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.microsoft.com/office/word/2010/wordml": "w14",
  "http://schemas.microsoft.com/office/word/2012/wordml": "w15",
  "http://www.w3.org/XML/1998/namespace": "xml",
};

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code)) return whole;
      // Not a character (past U+10FFFF, a surrogate, NUL): the replacement character, as browsers do.
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "\uFFFD";
    }
    return ENTITIES[ref] ?? whole;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

type Scope = Map<string, string>;

function qualify(raw: string, scope: Scope, isAttr: boolean): string {
  const colon = raw.indexOf(":");
  if (colon < 0) {
    if (isAttr) return raw;
    const uri = scope.get("");
    const prefix = uri !== undefined ? CANONICAL[uri] : undefined;
    return prefix ? `${prefix}:${raw}` : raw;
  }
  const prefix = raw.slice(0, colon);
  if (prefix === "xmlns") return raw;
  const uri = prefix === "xml" ? "http://www.w3.org/XML/1998/namespace" : scope.get(prefix);
  const canonical = uri !== undefined ? CANONICAL[uri] : undefined;
  return canonical ? `${canonical}:${raw.slice(colon + 1)}` : raw;
}

/**
 * Deepest element nesting read. Word documents nest a few dozen levels (tables in tables); the readers
 * walk the tree recursively, so a hand-made file nested 100,000 deep would overflow the stack.
 */
export const MAX_XML_DEPTH = 512;

/** Parse a document. Throws on markup it can't read, or nested deeper than `MAX_XML_DEPTH`. */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: "#document", attrs: {}, children: [] };
  const stack: Array<{ el: XmlElement; scope: Scope; raw: string }> = [{ el: root, scope: new Map(), raw: "" }];
  let i = 0;
  const n = xml.length;

  while (i < n) {
    const lt = xml.indexOf("<", i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) {
      const text = xml.slice(i, textEnd);
      if (stack.length > 1) stack[stack.length - 1].el.children.push(decodeEntities(text));
    }
    if (lt < 0) break;
    i = lt;

    if (xml.startsWith("<?", i)) {
      const end = xml.indexOf("?>", i);
      if (end < 0) throw new Error("Unclosed processing instruction");
      i = end + 2;
    } else if (xml.startsWith("<!--", i)) {
      const end = xml.indexOf("-->", i);
      if (end < 0) throw new Error("Unclosed comment");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", i)) {
      const end = xml.indexOf("]]>", i);
      if (end < 0) throw new Error("Unclosed CDATA");
      stack[stack.length - 1].el.children.push(xml.slice(i + 9, end));
      i = end + 3;
    } else if (xml.startsWith("<!", i)) {
      const end = xml.indexOf(">", i);
      if (end < 0) throw new Error("Unclosed declaration");
      i = end + 1;
    } else if (xml[i + 1] === "/") {
      const end = xml.indexOf(">", i);
      if (end < 0) throw new Error("Unclosed end tag");
      const raw = xml.slice(i + 2, end).trim();
      const top = stack.pop();
      if (!top || top.raw !== raw || stack.length === 0) throw new Error(`Unexpected </${raw}>`);
      i = end + 1;
    } else {
      // Find the tag's end, skipping quoted attribute values.
      let j = i + 1;
      let quote = "";
      for (; j < n; j++) {
        const c = xml[j];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      if (j >= n) throw new Error("Unclosed tag");
      const selfClosing = xml[j - 1] === "/";
      const inner = xml.slice(i + 1, selfClosing ? j - 1 : j);
      const space = inner.search(/[\s]/);
      const rawName = space < 0 ? inner : inner.slice(0, space);
      const rawAttrs: Array<[string, string]> = [];
      if (space >= 0) {
        ATTR.lastIndex = 0;
        const attrText = inner.slice(space);
        let m: RegExpExecArray | null;
        while ((m = ATTR.exec(attrText))) rawAttrs.push([m[1], decodeEntities(m[3] ?? m[4] ?? "")]);
      }
      const parent = stack[stack.length - 1];
      let scope = parent.scope;
      for (const [k, v] of rawAttrs) {
        if (k === "xmlns" || k.startsWith("xmlns:")) {
          if (scope === parent.scope) scope = new Map(parent.scope);
          scope.set(k === "xmlns" ? "" : k.slice(6), v);
        }
      }
      const attrs: Record<string, string> = {};
      for (const [k, v] of rawAttrs) if (k !== "xmlns" && !k.startsWith("xmlns:")) attrs[qualify(k, scope, true)] = v;
      const el: XmlElement = { name: qualify(rawName, scope, false), attrs, children: [] };
      parent.el.children.push(el);
      if (!selfClosing) {
        if (stack.length > MAX_XML_DEPTH) throw new Error(`The XML is nested too deeply (more than ${MAX_XML_DEPTH} levels)`);
        stack.push({ el, scope, raw: rawName });
      }
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw new Error(`Unclosed <${stack[stack.length - 1].raw}>`);
  const top = root.children.find((c): c is XmlElement => typeof c !== "string");
  if (!top) throw new Error("No root element");
  return top;
}

export const isElement = (node: XmlNode): node is XmlElement => typeof node !== "string";

export function child(el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c): c is XmlElement => isElement(c) && c.name === name);
}

export function childrenNamed(el: XmlElement | undefined, name: string): XmlElement[] {
  return el ? el.children.filter((c): c is XmlElement => isElement(c) && c.name === name) : [];
}

/** All descendants with this name, in document order. */
export function descendants(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

/** Concatenated text content. */
export function textOf(el: XmlElement): string {
  return el.children.map((c) => (isElement(c) ? textOf(c) : c)).join("");
}
