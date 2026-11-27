/**
 * Content checks across languages (P7a). Framework-free.
 *
 *   checkSegment(input, config?)      -> CheckIssue[]
 *   runDocumentChecks(doc, config?)   -> { bySegment, counts }
 *   textStats(body, kind?, lang?)     -> { characters, words, paragraphs }
 */

export * from "./types";
export { checkSegment, runDocumentChecks, isRuleEnabled, emptyCounts } from "./engine";
export type { DocumentCheckInput, DocumentCheckSegment, DocumentCheckResult, SeverityCounts } from "./engine";
export { RULES, RULE_IDS } from "./rules";
export type { CheckRule } from "./rules";
export type { CheckContext } from "./context";
export { buildContext } from "./context";
export { parseBody, plainText } from "./markdown";
export type { ParsedBody, ParsedParagraph, ParsedLink, FormatRun, Mark } from "./markdown";
export { extractNumbers, toAsciiDigits } from "./numbers";
export type { NumberMatch } from "./numbers";
export { textStats, variantStats, countWords, countWordsByWhitespace, countCharacters } from "./stats";
export type { TextStats } from "./stats";
