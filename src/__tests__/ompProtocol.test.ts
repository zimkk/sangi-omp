import { describe, expect, test } from "bun:test";
import {
  detectAtMentionQuery,
  detectSlashQuery,
  extractText,
  extractThinking,
  extractToolOutputAndDiff,
  hydrateHistoryMessages,
  looksLikeDiff,
  shouldAutoApproveConfirm,
  shouldSubmitComposerKey,
} from "../lib/ompProtocol";

describe("omp RPC protocol & message parsing", () => {
  test("extractText handles strings, mixed content blocks, and invalid payloads", () => {
    expect(extractText("hello world")).toBe("hello world");
    expect(
      extractText([
        { type: "thinking", thinking: "secret thought" },
        { type: "text", text: "first line" },
        "raw string block",
        { type: "text", text: "second line" },
      ])
    ).toBe("first line\nraw string block\nsecond line");
    expect(extractText(null)).toBe("");
    expect(extractText(12345)).toBe("");
  });

  test("extractThinking reads both thinking and text fields from thinking blocks", () => {
    expect(
      extractThinking([
        { type: "thinking", thinking: "Step 1" },
        { type: "text", text: "Visible answer" },
        { type: "thinking", text: "Step 2" },
      ])
    ).toBe("Step 1\nStep 2");
    expect(extractThinking("plain string")).toBe("");
  });

  test("looksLikeDiff and extractToolOutputAndDiff detect explicit and inline diffs", () => {
    const unified = "--- a/foo.ts\n+++ b/foo.ts\n@@ -1,2 +1,2 @@\n-old\n+new";
    expect(looksLikeDiff(unified)).toBe(true);
    expect(looksLikeDiff("normal command output")).toBe(false);

    // Raw string diff
    expect(extractToolOutputAndDiff(unified)).toEqual({
      output: unified,
      diff: unified,
    });

    // Nested details.diff object
    expect(
      extractToolOutputAndDiff({
        content: [{ type: "text", text: "Edited src/app.ts" }],
        details: { diff: unified },
      })
    ).toEqual({
      output: "Edited src/app.ts",
      diff: unified,
    });

    // Fallback JSON serialization for structured results
    const structured = extractToolOutputAndDiff({ status: "ok", files: 3 });
    expect(structured.output).toContain('"files": 3');
    expect(structured.diff).toBeUndefined();
  });

  test("hydrateHistoryMessages links assistant tool calls with subsequent tool results and errors", () => {
    const diffText = "--- a/a.rs\n+++ b/a.rs\n@@ -1 +1 @@\n-fn a(){}\n+fn b(){}";
    const entries = hydrateHistoryMessages([
      { role: "user", content: "Refactor a.rs", timestamp: 1000 },
      {
        role: "assistant",
        model: "claude-sonnet-4-5",
        timestamp: 2000,
        content: [
          { type: "thinking", thinking: "Inspecting a.rs first" },
          { type: "text", text: "Updating a.rs and running tests." },
          {
            type: "toolCall",
            id: "tc_edit",
            name: "edit",
            arguments: { path: "a.rs" },
          },
          {
            type: "tool_use",
            id: "tc_bash",
            name: "bash",
            input: { command: "cargo test" },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "tc_edit",
        content: [{ type: "text", text: "Patched a.rs" }],
        details: { diff: diffText },
      },
      {
        role: "tool",
        tool_use_id: "tc_bash",
        output: "test failed",
        isError: true,
      },
    ]);

    expect(entries.length).toBe(2);
    expect(entries[0].kind).toBe("user");
    if (entries[0].kind === "user") {
      expect(entries[0].text).toBe("Refactor a.rs");
    }

    expect(entries[1].kind).toBe("assistant");
    if (entries[1].kind === "assistant") {
      expect(entries[1].modelName).toBe("claude-sonnet-4-5");
      expect(entries[1].thinking).toBe("Inspecting a.rs first");
      expect(entries[1].text).toBe("Updating a.rs and running tests.");
      expect(entries[1].toolCalls.length).toBe(2);

      expect(entries[1].toolCalls[0]).toMatchObject({
        id: "tc_edit",
        toolName: "edit",
        status: "success",
        output: "Patched a.rs",
        diff: diffText,
      });
      expect(entries[1].toolCalls[1]).toMatchObject({
        id: "tc_bash",
        toolName: "bash",
        status: "error",
        output: "test failed",
      });
    }
  });
});

describe("permission modes & composer input helpers", () => {
  test("shouldAutoApproveConfirm enforces Ask, Plan, Auto-edits, and Bypass (yolo)", () => {
    expect(shouldAutoApproveConfirm("ask", "Edit file", "src/App.tsx")).toBe(false);
    expect(shouldAutoApproveConfirm("plan", "Write file", "PLAN.md")).toBe(false);

    // Auto-edits approves file edits/writes/patches but prompts for arbitrary shell commands
    expect(shouldAutoApproveConfirm("auto_edits", "Edit file", "Modify src/main.ts")).toBe(true);
    expect(shouldAutoApproveConfirm("auto_edits", "Create patch", "Apply diff")).toBe(true);
    expect(shouldAutoApproveConfirm("auto_edits", "Run shell command", "rm -rf build")).toBe(false);

    // Bypass approves everything
    expect(shouldAutoApproveConfirm("yolo", "Run shell command", "cargo test")).toBe(true);
  });

  test("detectSlashQuery triggers only on single-line leading slash commands without args", () => {
    expect(detectSlashQuery("/")).toBe("");
    expect(detectSlashQuery("/Com")).toBe("com");
    expect(detectSlashQuery("/compact")).toBe("compact");
    expect(detectSlashQuery("/compact now")).toBeNull();
    expect(detectSlashQuery("/compact\nnext")).toBeNull();
    expect(detectSlashQuery("hello /compact")).toBeNull();
  });

  test("detectAtMentionQuery extracts trailing @file tokens cleanly", () => {
    expect(detectAtMentionQuery("@")).toBe("");
    expect(detectAtMentionQuery("@src/App.tsx")).toBe("src/App.tsx");
    expect(detectAtMentionQuery("Please review @src-tauri/src/omp.rs")).toBe("src-tauri/src/omp.rs");
    expect(detectAtMentionQuery("email@domain.com")).toBeNull();
    expect(detectAtMentionQuery("done @file and more")).toBeNull();
  });

  test("shouldSubmitComposerKey respects Enter vs Cmd/Ctrl+Enter setting", () => {
    // Standard Enter mode
    expect(shouldSubmitComposerKey("Enter", false, false, false, false)).toBe(true);
    expect(shouldSubmitComposerKey("Enter", true, false, false, false)).toBe(false);
    expect(shouldSubmitComposerKey("a", false, false, false, false)).toBe(false);

    // Cmd/Ctrl+Enter mode
    expect(shouldSubmitComposerKey("Enter", false, false, false, true)).toBe(false);
    expect(shouldSubmitComposerKey("Enter", false, true, false, true)).toBe(true);
    expect(shouldSubmitComposerKey("Enter", false, false, true, true)).toBe(true);
  });
});
