/**
 * Every case from the legacy rule tests (legacy-app-v1:
 * src/lib/linting/rules/{semantic,structure}.test.ts), with inputs moved from
 * Lexical JSON to CommonMark and languages from names to codes.
 *
 * Deliberate behaviour changes are marked CHANGED.
 */

import { describe, expect, it } from "vitest";
import { buildContext } from "./context";
import {
  contentPresence,
  matchingEmails,
  matchingFormattingStructure,
  matchingNumbers,
  matchingParagraphCount,
  matchingUrls,
  similarBoldUsage,
  similarItalicUsage,
  type CheckRule,
} from "./rules";

/** Run one rule. The first language is the source (the legacy reference was the first filled language). */
function run(rule: CheckRule, langs: string[], variants: Record<string, string>) {
  return rule.check(buildContext({ kind: "paragraph", langs, sourceLang: langs[0], variants }));
}

/** Paragraphs as a CommonMark paragraph-segment body. */
const paras = (...ps: string[]) => ps.join("\n\n");

describe("matching-numbers (ported)", () => {
  it("no issues if numbers match across all languages", () => {
    const issues = run(matchingNumbers, ["en", "si"], {
      en: "There are 10 apples and 20 oranges.",
      si: "අපට ඇපල් 10 ක් සහ දොඩම් 20 ක් ඇත.",
      ta: "", // not a document language here: ignored
    });
    expect(issues).toHaveLength(0);
  });

  it("no issues if only one language has content", () => {
    const issues = run(matchingNumbers, ["en", "si"], { en: "A sentence with the number 42.", si: "" });
    expect(issues).toHaveLength(0);
  });

  it("detects a mismatch in the count of numbers (warning)", () => {
    const issues = run(matchingNumbers, ["en", "si"], {
      en: "The price is 100 dollars.",
      si: "මිල ඩොලර් 100 සහ ශත 50 කි.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("matching-numbers");
    expect(issues[0].message).toBe("Different number of numeric values across languages");
    expect(issues[0].severity).toBe("warning");
  });

  it("detects a mismatch in the values of numbers (error)", () => {
    const issues = run(matchingNumbers, ["en", "ta"], { en: "The code is 1234.", ta: "குறியீடு 5678." });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("matching-numbers");
    expect(issues[0].message).toContain("Numeric values don't match in Tamil");
    expect(issues[0].severity).toBe("error");
    expect(issues[0].details).toContain("Expected: 1234 but found: 5678");
  });

  it("compares sorted numbers regardless of order", () => {
    const issues = run(matchingNumbers, ["en", "si"], {
      en: "Use numbers 1, 5, and 10.",
      si: "අංක 10, 1, සහ 5 භාවිතා කරන්න.",
    });
    expect(issues).toHaveLength(0);
  });

  it("detects a value mismatch even if counts are the same", () => {
    const issues = run(matchingNumbers, ["en", "si", "ta"], {
      en: "Values are 10 and 20.",
      si: "අගයන් 10 සහ 30 වේ.",
      ta: "மதிப்புகள் 10 மற்றும் 20.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("Numeric values don't match in Sinhala");
    expect(issues[0].langs).toEqual(["en", "si"]);
    expect(issues[0].details).toContain("Expected: 10, 20 but found: 10, 30");
  });

  it("no issues if no text has numbers", () => {
    const issues = run(matchingNumbers, ["en", "si"], { en: "Hello world.", si: "හෙලෝ වර්ල්ඩ්." });
    expect(issues).toHaveLength(0);
  });
});

describe("matching-urls (ported)", () => {
  it("no issues if URLs match", () => {
    const issues = run(matchingUrls, ["en", "ta"], {
      en: "Visit https://example.com for more info.",
      ta: "மேலும் தகவலுக்கு https://example.com ஐப் பார்வையிடவும்.",
    });
    expect(issues).toHaveLength(0);
  });

  it("no issues despite different casing and trailing slashes", () => {
    const issues = run(matchingUrls, ["en", "ta"], {
      en: "Visit HTTPS://EXAMPLE.COM/ for more info.",
      ta: "மேலும் தகவலுக்கு https://example.com ஐப் பார்வையிடவும்.",
    });
    expect(issues).toHaveLength(0);
  });

  it("detects a mismatch in URLs", () => {
    const issues = run(matchingUrls, ["en", "ta"], {
      en: "Our site is https://site-a.com.",
      ta: "எங்கள் தளம் https://site-b.com.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("matching-urls");
    expect(issues[0].message).toContain("URLs don't match in Tamil");
    expect(issues[0].severity).toBe("error");
  });
});

describe("matching-emails (ported)", () => {
  it("no issues if emails match", () => {
    const issues = run(matchingEmails, ["en", "si"], {
      en: "Contact support@example.com.",
      si: "support@example.com අමතන්න.",
    });
    expect(issues).toHaveLength(0);
  });

  it("no issues despite different casing", () => {
    const issues = run(matchingEmails, ["en", "si"], {
      en: "Contact Support@Example.com.",
      si: "support@example.com අමතන්න.",
    });
    expect(issues).toHaveLength(0);
  });

  it("detects a mismatch in emails", () => {
    const issues = run(matchingEmails, ["en", "si"], {
      en: "Email is one@example.com.",
      si: "විද්‍යුත් තැපෑල two@example.com වේ.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("matching-emails");
    expect(issues[0].message).toContain("Email addresses don't match in Sinhala");
  });
});

describe("content-presence (ported)", () => {
  it("flags a language that is empty while another has content", () => {
    const issues = run(contentPresence, ["en", "si"], { en: "Hello", si: "" });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("content-presence");
    expect(issues[0].message).toContain("Missing content in: Sinhala");
    expect(issues[0].langs).toEqual(["si"]);
    expect(issues[0].severity).toBe("error");
  });

  it("no issues if all languages have content", () => {
    expect(run(contentPresence, ["en", "si"], { en: "Hello", si: "හෙලෝ" })).toHaveLength(0);
  });

  it("no issues if all languages are empty", () => {
    expect(run(contentPresence, ["en", "si"], { en: "", si: "" })).toHaveLength(0);
  });
});

describe("matching-paragraph-count (ported)", () => {
  it("CHANGED: different paragraph counts are an intentional grouped row: no issue", () => {
    const variants = { en: paras("First paragraph.", "Second paragraph."), si: paras("පළමු ඡේදය.") };
    const ctx = buildContext({ kind: "paragraph", langs: ["en", "si"], sourceLang: "en", variants });
    expect(ctx.shape).toEqual({ type: "grouped", counts: { en: 2, si: 1 } });
    expect(matchingParagraphCount.check(ctx)).toHaveLength(0);
  });

  it("CHANGED: equal counts (k > 1) suggest splitting into aligned rows (info)", () => {
    const issues = run(matchingParagraphCount, ["en", "si"], {
      en: paras("First.", "Second.", "Third."),
      si: paras("පළමු.", "දෙවන.", "තුන්වන."),
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("info");
    expect(issues[0].suggestion).toBe("Split into 3 aligned rows");
    expect(issues[0].details).toContain("English: 3 paragraphs");
  });

  it("no issues if only one language has content", () => {
    expect(run(matchingParagraphCount, ["en", "si"], { en: paras("First.", "Second."), si: "" })).toHaveLength(0);
  });
});

describe("similar-bold-usage (ported)", () => {
  it("info if bold usage is significantly different", () => {
    const issues = run(similarBoldUsage, ["en", "si"], {
      en: "This is **bold** and so is **this**",
      si: "මෙය තද අකුරින් නොවේ.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("similar-bold-usage");
    expect(issues[0].severity).toBe("info");
    expect(issues[0].message).toBe("Bold formatting usage varies across languages");
  });

  it("no issue if bold usage is similar (3 vs 2)", () => {
    const issues = run(similarBoldUsage, ["en", "si"], { en: "**a** **b** **c**", si: "**x** **y**" });
    expect(issues).toHaveLength(0);
  });
});

describe("similar-italic-usage (ported)", () => {
  it("info if italic usage is significantly different", () => {
    const issues = run(similarItalicUsage, ["en", "si"], {
      en: "This is *italic* and so is _this_",
      si: "මෙය ඇල අකුරු නොවේ.",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("similar-italic-usage");
    expect(issues[0].severity).toBe("info");
  });
});

describe("matching-formatting-structure (ported)", () => {
  it("no issues for identical structures", () => {
    const issues = run(matchingFormattingStructure, ["en", "si"], { en: "Hello **world**", si: "හෙලෝ **ලෝකය**" });
    expect(issues).toHaveLength(0);
  });

  it("flags bold in one language and not the other", () => {
    const issues = run(matchingFormattingStructure, ["en", "si"], {
      en: "This is **important**",
      si: "මෙය වැදගත් වේ",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("matching-formatting-structure");
    expect(issues[0].message).toContain("Formatting structure doesn't match");
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].details).toBeTruthy();
  });

  it("flags a different number of formatted parts in a paragraph", () => {
    // Lexical had separate plain text nodes; CommonMark doesn't, so the
    // difference here is a formatted part that one language lacks.
    const issues = run(matchingFormattingStructure, ["en", "si"], {
      en: "Hello *World* again",
      si: "හෙලෝ *ලෝකය*",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].details).toContain("English has 3 formatted parts, but Sinhala has 2");
  });

  it("flags a format mismatch at the same position", () => {
    const issues = run(matchingFormattingStructure, ["en", "si"], {
      en: "A **bold** then *italic*",
      si: "A **bold** then **also bold**",
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].details).toContain("English has italic formatting at position 4, but Sinhala has bold");
  });
});
