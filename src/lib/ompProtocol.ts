import type { ChatEntry, PermissionMode, QueuedPrompt, ToolCallItem } from "../types/omp";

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

/** Milliseconds omp recorded for the message's thinking blocks, if it recorded any. */
export function extractThinkingDuration(content: unknown): number | undefined {
  if (!Array.isArray(content)) return undefined;
  let total = 0;
  for (const block of content) {
    const b = block as Record<string, unknown> | null;
    if (b && b.type === "thinking" && typeof b.duration === "number") total += b.duration;
  }
  return total > 0 ? total : undefined;
}

export function extractImages(content: unknown): Array<{ name: string; dataUrl: string }> {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block, i) => {
    const b = block as Record<string, unknown> | null;
    if (!b || b.type !== "image" || typeof b.data !== "string") return [];
    const mime = typeof b.mimeType === "string" ? b.mimeType : "image/png";
    return [{ name: `image ${i + 1}`, dataUrl: `data:${mime};base64,${b.data}` }];
  });
}

/** Turns a failed or interrupted assistant message into text for the chat, else null. */
export function describeStop(
  msg: Record<string, unknown>
): { text: string; level: "info" | "error" } | null {
  if (msg.stopReason === "aborted") return { text: "Interrupted", level: "info" };
  if (msg.stopReason !== "error") return null;
  const raw = typeof msg.errorMessage === "string" ? msg.errorMessage : "";
  // From a provider's own program, which says it in full
  if (msg.local === true) return { text: raw || "It gave no reason.", level: "error" };
  const hint =
    msg.provider === "antigravity-cli"
      ? "\n\nGoogle does not allow Antigravity's sign-in for the lead. Choose another model to lead, and give this one to an agent of your team: there it runs in Google's own program."
      : "";
  // Provider errors arrive as `401 {"type":"error","error":{"message":"…"}}`
  const m = raw.match(/^(\d{3})\s+(\{[\s\S]*\})$/);
  if (m) {
    try {
      const body = JSON.parse(m[2]) as { error?: { message?: unknown }; message?: unknown };
      const inner = body.error?.message ?? body.message;
      if (typeof inner === "string" && inner) {
        return { text: `Model request failed (${m[1]}): ${inner}${hint}`, level: "error" };
      }
    } catch {
      // fall through to the raw text
    }
  }
  return { text: `Model request failed: ${raw || "unknown error"}${hint}`, level: "error" };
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

export function extractToolOutputAndDiff(result: unknown): {
  output: string;
  diff?: string;
  images?: ToolCallItem["images"];
} {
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
  const images = extractImages(obj.content);
  return { output, diff, ...(images.length > 0 ? { images } : {}) };
}

/**
 * Turns omp's messages into chat entries. `fromAgents` keeps messages other agents wrote,
 * which in a subagent's chat are its assignments.
 */
export function hydrateHistoryMessages(messages: unknown[], fromAgents = false): ChatEntry[] {
  const entries: ChatEntry[] = [];
  const toolIndex = new Map<string, { entryIdx: number; toolIdx: number }>();

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const msg = raw as Record<string, unknown>;
    const role = String(msg.role ?? "");
    const ts = typeof msg.timestamp === "number" ? msg.timestamp : Date.now();

    if (role === "user") {
      if (!fromAgents && msg.attribution !== undefined && msg.attribution !== "user") continue;
      const text = extractText(msg.content);
      const images = extractImages(msg.content);
      if (text.trim() || images.length > 0) {
        entries.push({
          id: makeId("u"),
          kind: "user",
          text,
          images: images.length > 0 ? images : undefined,
          checkpointId: makeId("cp"),
          timestamp: ts,
        });
      }
    } else if (role === "bashExecution") {
      const code = typeof msg.exitCode === "number" ? msg.exitCode : 0;
      entries.push(
        {
          id: makeId("u"),
          kind: "user",
          text: `!${String(msg.command ?? "")}`,
          local: true,
          timestamp: ts,
        },
        {
          id: makeId("bashout"),
          kind: "command_output",
          command: `bash (exit ${code})`,
          text: String(msg.output ?? "") || "(no output)",
          isError: code !== 0,
          timestamp: ts,
        }
      );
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

      const stop = describeStop(msg);
      if (!text && !thinking && toolCalls.length === 0) {
        if (stop) {
          entries.push({ id: makeId("n"), kind: "system_notice", ...stop, timestamp: ts });
        }
        continue;
      }

      const entryIdx = entries.length;
      entries.push({
        id: makeId("a"),
        kind: "assistant",
        text,
        thinking,
        thinkingDurationMs: extractThinkingDuration(msg.content),
        toolCalls,
        isStreaming: false,
        modelName: typeof msg.model === "string" ? msg.model : undefined,
        timestamp: ts,
      });
      toolCalls.forEach((tc, toolIdx) => {
        toolIndex.set(tc.id, { entryIdx, toolIdx });
      });
      if (stop) {
        entries.push({ id: makeId("n"), kind: "system_notice", ...stop, timestamp: ts });
      }
    } else if (role === "toolResult" || role === "tool") {
      const tid = String(msg.toolCallId ?? msg.tool_use_id ?? "");
      const loc = toolIndex.get(tid);
      if (loc) {
        const entry = entries[loc.entryIdx];
        if (entry && entry.kind === "assistant") {
          const tc = entry.toolCalls[loc.toolIdx];
          if (tc) {
            Object.assign(tc, extractToolOutputAndDiff(msg));
            tc.status = msg.isError ? "error" : "success";
          }
        }
      }
    }
  }
  return entries;
}

export interface ToolApproval {
  tool: string;
  /** Path or command omp shows under the tool name, when it shows one. */
  target: string | null;
}

/**
 * Reads an omp tool approval ("Allow tool: write\nPath: a.txt\nContent:\n…").
 * Other approvals, such as accepting a plan, return null: those are the user's to answer.
 */
export function parseToolApproval(raw: Record<string, unknown>): ToolApproval | null {
  if (raw.method !== "select" || raw.approval !== true || typeof raw.title !== "string") {
    return null;
  }
  const [first, second = ""] = raw.title.split("\n");
  const m = first.match(/^Allow tool: (\S+)/);
  if (!m) return null;
  // Only the line right under the tool name is omp's; later lines hold file content.
  const target = second.match(/^(?:Path|File|Command): (.+)$/);
  return { tool: m[1], target: target ? target[1].trim() : null };
}

export function isInsideWorkspace(path: string, cwd: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const target = norm(path);
  if (!target || target.split("/").includes("..") || /^~|^[a-z][a-z0-9+.-]+:\/\//i.test(target)) {
    return false;
  }
  if (!/^(?:\/|[a-z]:)/i.test(target)) return true;
  const root = norm(cwd);
  if (!root) return false;
  const windows = /^[a-z]:/i.test(root);
  const a = windows ? target.toLowerCase() : target;
  const b = windows ? root.toLowerCase() : root;
  return a.startsWith(`${b}/`);
}

const FILE_EDIT_TOOLS = new Set(["write", "edit", "ast_edit"]);

/**
 * The option to answer an omp tool approval with on the user's behalf, or null to ask them.
 * Bypass accepts every tool; Auto-edits accepts file edits inside the workspace only.
 * `gated` are tools of the app that ask for themselves, so that nobody is asked twice.
 */
export function autoApprovalValue(
  mode: PermissionMode,
  raw: Record<string, unknown>,
  cwd: string,
  gated: (tool: string) => boolean = () => false
): string | null {
  const approval = parseToolApproval(raw);
  if (!approval) return null;
  if (!Array.isArray(raw.options) || !raw.options.includes("Approve")) return null;
  if (mode === "yolo" || gated(approval.tool)) return "Approve";
  if (mode !== "auto_edits") return null;
  return FILE_EDIT_TOOLS.has(approval.tool) &&
    approval.target !== null &&
    isInsideWorkspace(approval.target, cwd)
    ? "Approve"
    : null;
}

/** Queued messages as omp reports them in `queue_update` and `get_state`. */
export function parseQueuedMessages(source: unknown): QueuedPrompt[] {
  if (!source || typeof source !== "object") return [];
  const q = source as Record<string, unknown>;
  const read = (list: unknown, queue: QueuedPrompt["queue"]) =>
    (Array.isArray(list) ? list : [])
      .filter((t): t is string => typeof t === "string")
      .map((text, i) => ({ id: `${queue}-${i}-${text.slice(0, 24)}`, text, queue }));
  return [...read(q.steering, "steering"), ...read(q.followUp, "followUp")];
}

/** Messages omp gives back from its queues when it is stopped with `abort_and_restore_queue`. */
export function withdrawnMessages(
  source: unknown
): Array<{ text: string; images: Array<{ mimeType: string; data: string }> }> {
  const q = (source ?? {}) as Record<string, unknown>;
  return [q.steering, q.followUp]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .map((entry) => (typeof entry === "string" ? { text: entry } : (entry ?? {})))
    .map(({ text, images }: { text?: unknown; images?: unknown }) => ({
      text: typeof text === "string" ? text : "",
      images: (Array.isArray(images) ? images : []).filter(
        (i) => typeof i?.data === "string" && typeof i?.mimeType === "string"
      ),
    }))
    .filter((m) => m.text.trim() || m.images.length > 0);
}

/**
 * Finds omp's session entry for the user message being rewound to. `sent` are the texts of
 * the chat's user messages that reached the model and `index` the one to rewind to.
 */
export function findBranchEntry(
  sent: string[],
  index: number,
  branchMessages: Array<{ entryId: string; text: string }>
): string | null {
  const text = sent[index]?.trim();
  if (text === undefined) return null;
  // Same history on both sides: position identifies it, even when omp expanded the text.
  if (branchMessages.length === sent.length) return branchMessages[index].entryId;
  // Otherwise count identical messages from the end, which compaction leaves alone.
  const later = sent.slice(index + 1).filter((t) => t.trim() === text).length;
  const matches = branchMessages.filter((m) => m.text.trim() === text);
  return matches[matches.length - 1 - later]?.entryId ?? null;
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

/** Names a file the way omp reads it from a message. */
export const fileMention = (path: string) =>
  /^[A-Za-z0-9_./\\-]+$/.test(path) ? `@${path}` : `@"${path}"`;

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
