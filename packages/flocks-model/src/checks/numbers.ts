/**
 * Number extraction for `matching-numbers`.
 *
 * Understands Western (0-9), Sinhala (෦-෯) and Tamil (௦-௯) digits, decimal
 * points, and thousands separators in both Western ("1,000,000") and South
 * Asian ("10,00,000") grouping. A comma that isn't a valid group separator
 * separates numbers ("1,5" is 1 and 5), as in a list.
 */

const DIGIT = "[0-9\\u0DE6-\\u0DEF\\u0BE6-\\u0BEF]";
const TOKEN = new RegExp(`${DIGIT}+(?:[.,]${DIGIT}+)*`, "g");

const WESTERN_GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const SOUTH_ASIAN_GROUPED = /^\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d+)?$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;

/** Map Sinhala and Tamil digits to ASCII. */
export function toAsciiDigits(text: string): string {
  return text.replace(/[෦-෯௦-௯]/g, (c) => {
    const code = c.charCodeAt(0);
    return String(code >= 0x0de6 && code <= 0x0def ? code - 0x0de6 : code - 0x0be6);
  });
}

export interface NumberMatch {
  /** The text as written */
  raw: string;
  value: number;
}

function interpret(token: string): number[] {
  if (WESTERN_GROUPED.test(token) || SOUTH_ASIAN_GROUPED.test(token)) {
    return [parseFloat(token.replace(/,/g, ""))];
  }
  const values: number[] = [];
  for (const piece of token.split(",")) {
    if (DECIMAL.test(piece)) values.push(parseFloat(piece));
    // "12.05.2024", "1.2.3": not one number; read the parts separately
    else for (const part of piece.split(".")) if (part) values.push(parseInt(part, 10));
  }
  return values;
}

/** Numbers in plain text, in reading order. */
export function extractNumbers(text: string): NumberMatch[] {
  const out: NumberMatch[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const raw = match[0];
    for (const value of interpret(toAsciiDigits(raw))) {
      if (Number.isFinite(value)) out.push({ raw, value });
    }
  }
  return out;
}
