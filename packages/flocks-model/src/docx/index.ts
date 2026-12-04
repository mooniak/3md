/** DOCX review copies (docs/redesign/DOCX_ROUNDTRIP.md). Framework-free. */
export { writeReviewDocx, reviewFileName, defaultOrientation, type PageOrientation, fileTimestamp, DOCX_MIME, type ExportableDocument, type ReviewExport, type ReviewExportInput } from "./write";
export { chooseStamp, isReviewStamp, newExportId, sameStamp, stampFromXml, stampToXml, STAMP_FORMAT, STAMP_NAMESPACE, STAMP_VERSION, type ReviewLayout, type ReviewStamp, type StampRow, type StampVariant } from "./stamp";
export { bodyParagraphs, type Inline, type TextRun } from "./inline";
export type { ExportComment, FileComment } from "./comments";
export { inlinesToMarkdown, paragraphsToBody } from "./markdown";
export { diffReview, MAX_BODY_BYTES, oversizedText, wordDiff, type CommentTarget, type CurrentComment, type CurrentRow, type DiffPart, type ReviewChange, type ReviewDiff, type Shape } from "./diff";
export { MAX_REVIEW_FILE_BYTES, openReviewDocx, readReviewRows, REVIEW_FILE_TOO_LARGE, ReviewFileError, type ReadComment, type ReadResult, type ReadRow, type ReadWarning, type ReadWarningCode, type ReviewFile } from "./read";
