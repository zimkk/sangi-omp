import type { ChatEntry, PermissionMode, ToolCallItem } from "../types/omp";

function makeId(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        if (block && typeof block === "object") {
          const b = block as Record<string, unknown>;
          if (b.type === "text" && typeof b.text === "string") return b.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function extractThinking(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block && typeof block === "object") {
        const b = block as Record<string, unknown>;
        if (b.type === "thinking") {
          if (typeof b.thinking === "string") return b.thinking;
          if (typeof b.text === "string") return b.text;
        }
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function looksLikeDiff(text: string): boolean {
  return (
    text.includes("@@ ") &&
    (text.includes("\n+") ||
      text.includes("\n-") ||
      text.startsWith("--- ") ||
      text.startsWith("diff --git "))
  );
}

export function extractToolOutputAndDiff(result: unknown): { output: string; diff?: string } {
  if (typeof result === "string") {
    return {
      output: result,
      diff: looksLikeDiff(result) ? result : undefined,
    };
  }
  if (!result || typeof result !== "object") {
    return { output: "" };
  }
  const obj = result as Record<string, unknown>;
  let diff: string | undefined;
  if (typeof obj.diff === "string" && obj.diff.trim()) {
    diff = obj.diff;
  } else if (obj.details && typeof obj.details === "object") {
    const details = obj.details as Record<string, unknown>;
    if (typeof details.diff === "string" && details.diff.trim()) {
      diff = details.diff;
    }
  }

  let output = "";
  if (typeof obj.output === "string") {
    output = obj.output;
  } else if (obj.content !== undefined) {
    output = extractText(obj.content);
  } else if (typeof obj.text === "string") {
    output = obj.text;
  } else {
    try {
      output = JSON.stringify(obj, null, 2);
    } catch {
      output = String(obj);
    }
  }

  if (!diff && looksLikeDiff(output)) {
    diff = output;
  }
  return { output, diff };
}

export function hydrateHistoryMessages(messages: unknown[]): ChatEntry[] {
  const entries: ChatEntry[] = [];
  const toolIndex = new Map<string, { entryIdx: number; toolIdx: number }>();

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const msg = raw as Record<string, unknown>;
    const role = String(msg.role ?? "");
    const ts = typeof msg.timestamp === "number" ? msg.timestamp : Date.now();

    if (role === "user") {
      const text = extractText(msg.content);
      if (text.trim()) {
        entries.push({ id: makeId("u"), kind: "user", text, timestamp: ts });
      }
    } else if (role === "assistant") {
      const text = extractText(msg.content);
      const thinking = extractThinking(msg.content);
      const toolCalls: ToolCallItem[] = [];

      if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (block && typeof block === "object") {
            const b = block as Record<string, unknown>;
            if (b.type === "toolCall" || b.type === "tool_use") {
              const tid = String(b.id ?? makeId("tc"));
              toolCalls.push({
                id: tid,
                toolName: String(b.name ?? "tool"),
                args: (b.arguments ?? b.input ?? {}) as Record<string, unknown>,
                status: "success",
                output: "",
                startedAt: ts,
                finishedAt: ts,
              });
            }
          }
        }
      }

      const entryIdx = entries.length;
      entries.push({
        id: makeId("a"),
        kind: "assistant",
        text,
        thinking,
        toolCalls,
        isStreaming: false,
        modelName: typeof msg.model === "string" ? msg.model : undefined,
        timestamp: ts,
      });
      toolCalls.forEach((tc, toolIdx) => {
        toolIndex.set(tc.id, { entryIdx, toolIdx });
      });
    } else if (role === "toolResult" || role === "tool") {
      const tid = String(msg.toolCallId ?? msg.tool_use_id ?? "");
      const loc = toolIndex.get(tid);
      if (loc) {
        const entry = entries[loc.entryIdx];
        if (entry && entry.kind === "assistant") {
          const tc = entry.toolCalls[loc.toolIdx];
          if (tc) {
            const { output, diff } = extractToolOutputAndDiff(msg);
            tc.output = output;
            tc.diff = diff;
            tc.status = msg.isError ? "error" : "success";
          }
        }
      }
    }
  }
  return entries;
}

export function shouldAutoApproveConfirm(
  mode: PermissionMode,
  title?: string,
  message?: string
): boolean {
  if (mode === "yolo") return true;
  if (mode !== "auto_edits") return false;
  const desc = `${title ?? ""} ${message ?? ""}`.toLowerCase();
  return (
    desc.includes("edit") ||
    desc.includes("write") ||
    desc.includes("file") ||
    desc.includes("patch") ||
    desc.includes("create")
  );
}

export function detectSlashQuery(draft: string): string | null {
  if (!draft.startsWith("/")) return null;
  if (draft.includes("\n")) return null;
  const spaceIdx = draft.indexOf(" ");
  if (spaceIdx > 0) return null;
  return draft.slice(1).toLowerCase();
}

export function detectAtMentionQuery(draft: string): string | null {
  const m = draft.match(/(?:^|\s)@([A-Za-z0-9_./\\-]*)$/);
  return m ? m[1] : null;
}

export function shouldSubmitComposerKey(
  key: string,
  shiftKey: boolean,
  metaKey: boolean,
  ctrlKey: boolean,
  sendWithCmdEnter: boolean
): boolean {
  if (key !== "Enter") return false;
  if (sendWithCmdEnter) {
    return metaKey || ctrlKey;
  }
  return !shiftKey;
}
