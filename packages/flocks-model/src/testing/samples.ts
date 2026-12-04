/**
 * The shared conformance corpus: real Multilingual Markdown (formerly 3md) documents both apps must read the same way.
 * Test-only; never imported by the library itself.
 */
import basic from "../__fixtures__/samples/basic.3md?raw";
import lettersOfTheIsland from "../__fixtures__/samples/letters-of-the-island.3md?raw";
import stressTest from "../__fixtures__/samples/stress-test.3md?raw";

/** A few aligned rows: a heading, 1:1 paragraphs, and one grouped paragraph. */
export const BASIC_SAMPLE = basic;
/** Headings, formatting and links, uneven paragraph counts, lists, a quote, code, a table, every sync state. */
export const LETTERS_OF_THE_ISLAND = lettersOfTheIsland;
/** Four languages (incl. right-to-left ar), nested lists, tables, code, every sync and workflow state. */
export const HARBOUR_ALMANAC = stressTest;
