import { describe, expect, test } from "bun:test";
import {
  autoApprovalValue,
  describeStop,
  detectAtMentionQuery,
  detectSlashQuery,
  extractText,
  extractThinking,
  extractToolOutputAndDiff,
  findBranchEntry,
  hydrateHistoryMessages,
  looksLikeDiff,
  parseQueuedMessages,
  withdrawnMessages,
  parseToolApproval,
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
  const CWD = "C:\\work\\repo";
  const approval = (title: string, extra: Record<string, unknown> = {}) => ({
    method: "select",
    approval: true,
    title,
    options: ["Approve", "Approve for this session", "Deny"],
    ...extra,
  });

  test("Ask and Plan leave every approval to the user", () => {
    const write = approval("Allow tool: write\nPath: a.txt\nContent:\nhi");
    expect(autoApprovalValue("ask", write, CWD)).toBeNull();
    expect(autoApprovalValue("plan", write, CWD)).toBeNull();
  });

  test("Auto-edits accepts file edits inside the workspace and nothing else", () => {
    const auto = (title: string, cwd = CWD) => autoApprovalValue("auto_edits", approval(title), cwd);
    expect(auto("Allow tool: write\nPath: src/a.ts\nContent:\nhi")).toBe("Approve");
    expect(auto("Allow tool: edit\nFile: b.txt")).toBe("Approve");
    expect(auto("Allow tool: write\nPath: c:/work/repo/a.ts")).toBe("Approve");
    expect(auto("Allow tool: write\nPath: /home/me/repo/a.ts", "/home/me/repo")).toBe("Approve");

    expect(auto("Allow tool: write\nPath: C:\\work\\other\\a.ts")).toBeNull();
    expect(auto("Allow tool: write\nPath: C:\\work\\repo-2\\a.ts")).toBeNull();
    expect(auto("Allow tool: write\nPath: src/../../a.ts")).toBeNull();
    expect(auto("Allow tool: write\nPath: ~/.ssh/config")).toBeNull();
    expect(auto("Allow tool: write\nPath: ssh://host/etc/passwd")).toBeNull();
    // A shell command that merely mentions a file or an edit is still a shell command
    expect(auto("Allow tool: bash\nCommand: rm file.txt")).toBeNull();
    // A path further down is content, not the target
    expect(auto("Allow tool: write\nContent:\nPath: a.txt")).toBeNull();
  });

  test("Bypass accepts tools, but never a plan or another question", () => {
    const yolo = (raw: Record<string, unknown>) => autoApprovalValue("yolo", raw, CWD);
    expect(yolo(approval("Allow tool: bash\nCommand: bun test"))).toBe("Approve");
    expect(
      yolo(
        approval('Approve plan "x" and start implementation?\n\nAllow tool: write', {
          options: ["Approve and execute", "Refine plan"],
        })
      )
    ).toBeNull();
    expect(yolo(approval("Allow tool: bash", { approval: undefined }))).toBeNull();
    expect(yolo(approval("Allow tool: bash", { options: ["Yes", "No"] }))).toBeNull();
  });

  test("parseToolApproval reads the tool and its target", () => {
    expect(parseToolApproval(approval("Allow tool: bash\nCommand: ls -la"))).toEqual({
      tool: "bash",
      target: "ls -la",
    });
    expect(parseToolApproval({ method: "confirm", title: "Allow tool: bash" })).toBeNull();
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

describe("session history helpers", () => {
  test("hydrate keeps shell commands, stop reasons, and rewindable user messages", () => {
    const entries = hydrateHistoryMessages([
      { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 },
      { role: "bashExecution", command: "ls", output: "a.txt", exitCode: 1, timestamp: 2 },
      { role: "assistant", content: [], stopReason: "aborted", timestamp: 3 },
    ]);
    expect(entries.map((e) => e.kind)).toEqual([
      "user",
      "user",
      "command_output",
      "system_notice",
    ]);
    expect(entries[0]).toMatchObject({ text: "hi" });
    expect(entries[0].kind === "user" && Boolean(entries[0].checkpointId)).toBe(true);
    expect(entries[1]).toMatchObject({ text: "!ls", local: true });
    expect(entries[2]).toMatchObject({ text: "a.txt", isError: true });
  });

  test("describeStop reports failures and stops, and stays quiet otherwise", () => {
    expect(describeStop({ stopReason: "stop" })).toBeNull();
    const refused = { stopReason: "error", errorMessage: "429 quota" };
    expect(describeStop(refused)?.text).not.toContain("Antigravity");
    expect(describeStop({ ...refused, provider: "antigravity-cli" })?.text).toContain("an agent of your team");
    expect(describeStop({ ...refused, provider: "antigravity-cli", local: true })?.text).toBe("429 quota");
    expect(describeStop({ stopReason: "aborted" })?.level).not.toBe("error");
    const failed = describeStop({
      stopReason: "error",
      errorMessage: '401 {"error":{"message":"invalid x-api-key"}}',
    });
    expect(failed?.level).toBe("error");
    expect(failed?.text).toContain("invalid x-api-key");
  });

  test("findBranchEntry matches by position, then by text counted from the end", () => {
    const all = [
      { entryId: "1", text: "go" },
      { entryId: "2", text: "expanded by omp" },
      { entryId: "3", text: "go" },
    ];
    expect(findBranchEntry(["go", "/cmd", "go"], 1, all)).toBe("2");
    // The first message was compacted away
    expect(findBranchEntry(["old", "go", "x", "go"], 3, all)).toBe("3");
    expect(findBranchEntry(["old", "go", "x", "go"], 1, all)).toBe("1");
    expect(findBranchEntry(["old", "go", "x", "go"], 0, all)).toBeNull();
  });

  test("withdrawnMessages reads what omp gives back when it is stopped", () => {
    const image = { type: "image", mimeType: "image/png", data: "AA" };
    expect(
      withdrawnMessages({ steering: [{ text: "a", images: [image, {}] }, "b"], followUp: [{ text: " " }, null, { images: [image] }] })
    ).toEqual([
      { text: "a", images: [image] },
      { text: "b", images: [] },
      { text: "", images: [image] },
    ]);
    expect(withdrawnMessages(undefined)).toEqual([]);
  });

  test("parseQueuedMessages reads both queues", () => {
    expect(
      parseQueuedMessages({ steering: ["a"], followUp: ["b", 3] }).map((q) => [q.text, q.queue])
    ).toEqual([
      ["a", "steering"],
      ["b", "followUp"],
    ]);
    expect(parseQueuedMessages(undefined)).toEqual([]);
  });
});
