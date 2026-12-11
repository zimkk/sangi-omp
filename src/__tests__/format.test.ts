import { describe, expect, test } from "bun:test";
import {
  baseName,
  buildSplitRows,
  formatCost,
  formatDuration,
  formatRelativeTime,
  formatTokens,
  parseExtraEnv,
  parseUnifiedDiff,
} from "../lib/format";

describe("format utilities", () => {
  test("formatTokens formats zero, raw, thousands, and millions cleanly", () => {
    expect(formatTokens(undefined)).toBe("0");
    expect(formatTokens(null)).toBe("0");
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(-5)).toBe("0");
    expect(formatTokens(420)).toBe("420");
    expect(formatTokens(1_500)).toBe("1.5k");
    expect(formatTokens(128_000)).toBe("128.0k");
    expect(formatTokens(2_340_000)).toBe("2.34M");
  });

  test("formatCost formats sub-cent precision and standard dollar amounts", () => {
    expect(formatCost(undefined)).toBe("$0.00");
    expect(formatCost(0)).toBe("$0.00");
    expect(formatCost(0.0025)).toBe("$0.0025");
    expect(formatCost(0.054)).toBe("$0.054");
    expect(formatCost(1.25)).toBe("$1.250");
  });

  test("formatDuration formats ms, seconds, and minutes", () => {
    expect(formatDuration(undefined)).toBe("");
    expect(formatDuration(-10)).toBe("");
    expect(formatDuration(320)).toBe("320ms");
    expect(formatDuration(2_450)).toBe("2.5s");
    expect(formatDuration(125_000)).toBe("2m 5s");
  });

  test("formatRelativeTime formats recent and historical timestamps", () => {
    const now = Date.now();
    expect(formatRelativeTime(now - 5_000)).toBe("just now");
    expect(formatRelativeTime(now - 12 * 60_000)).toBe("12m ago");
    expect(formatRelativeTime(now - 3 * 3_600_000)).toBe("3h ago");
    expect(formatRelativeTime(now - 2 * 86_400_000)).toBe("2d ago");
    expect(formatRelativeTime(now - 30 * 86_400_000).length).toBeGreaterThan(0);
  });

  test("baseName handles POSIX, Windows, and trailing slashes", () => {
    expect(baseName("/Users/zimkk/dev/sangi-omj")).toBe("sangi-omj");
    expect(baseName("/Users/zimkk/dev/sangi-omj/")).toBe("sangi-omj");
    expect(baseName("C:\\Users\\dev\\sangi-omj\\")).toBe("sangi-omj");
    expect(baseName("README.md")).toBe("README.md");
  });

  test("parseExtraEnv parses KEY=VAL, quoted values, and skips comments/blank lines", () => {
    const parsed = parseExtraEnv(`
      # Comment line
      ANTHROPIC_BASE_URL="https://api.example.com"
      OLLAMA_HOST='http://127.0.0.1:11434'
      PLAIN_TOKEN=abc=123=xyz
      MALFORMED_LINE
    `);
    expect(parsed).toEqual({
      ANTHROPIC_BASE_URL: "https://api.example.com",
      OLLAMA_HOST: "http://127.0.0.1:11434",
      PLAIN_TOKEN: "abc=123=xyz",
    });
  });
});

describe("unified & split diff parser", () => {
  const sampleDiff = [
    "diff --git a/src/app.ts b/src/app.ts",
    "index 111111..222222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -10,4 +10,5 @@ export function run() {",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 20;",
    "+const c = 30;",
    " return a + b;",
  ].join("\n");

  test("parseUnifiedDiff tracks meta, hunk, and old/new line numbers accurately", () => {
    const lines = parseUnifiedDiff(sampleDiff);
    expect(lines.filter((l) => l.type === "meta").length).toBe(4);
    expect(lines.filter((l) => l.type === "hunk").length).toBe(1);

    const ctx1 = lines.find((l) => l.text === "const a = 1;");
    expect(ctx1).toEqual({ type: "context", oldLine: 10, newLine: 10, text: "const a = 1;" });

    const del = lines.find((l) => l.type === "del");
    expect(del).toEqual({ type: "del", oldLine: 11, text: "const b = 2;" });

    const adds = lines.filter((l) => l.type === "add");
    expect(adds).toEqual([
      { type: "add", newLine: 11, text: "const b = 20;" },
      { type: "add", newLine: 12, text: "const c = 30;" },
    ]);

    const ctx2 = lines.find((l) => l.text === "return a + b;");
    expect(ctx2).toEqual({ type: "context", oldLine: 12, newLine: 13, text: "return a + b;" });
  });

  test("buildSplitRows pairs deletions and additions side-by-side even when hunk lengths differ", () => {
    const lines = parseUnifiedDiff(sampleDiff);
    const rows = buildSplitRows(lines);

    // 4 meta + 1 hunk + 1 context + max(1 del, 2 add)=2 + 1 context = 9 rows
    expect(rows.length).toBe(9);
    expect(rows[0].meta?.type).toBe("meta");
    expect(rows[4].meta?.type).toBe("hunk");
    // Context line appears on both sides
    expect(rows[5].left?.text).toBe("const a = 1;");
    expect(rows[5].right?.text).toBe("const a = 1;");
    // First change row pairs del with first add
    expect(rows[6].left?.text).toBe("const b = 2;");
    expect(rows[6].right?.text).toBe("const b = 20;");
    // Second change row has empty left and second add on right
    expect(rows[7].left).toBeUndefined();
    expect(rows[7].right?.text).toBe("const c = 30;");
    // Final context line aligned on both sides
    expect(rows[8].left?.oldLine).toBe(12);
    expect(rows[8].right?.newLine).toBe(13);
  });
});
