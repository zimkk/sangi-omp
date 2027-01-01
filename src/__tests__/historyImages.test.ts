import { test, expect } from "bun:test";
import { checkpointEntries, rememberImages, needsImages, restoreImages } from "../lib/historyImages";
import type { ChatEntry } from "../types/omp";

test("a checkpoint reloads saved screenshots without overwriting live work", () => {
  const tool = { id: "screenshot", toolName: "read", status: "success" as const, output: "result",
    args: {}, startedAt: 1, images: [{ name: "shot", dataUrl: "x".repeat(3 * 1024 * 1024) }] };
  const entry = { kind: "assistant" as const, id: "a", timestamp: 1, text: "reply", thinking: "",
    toolCalls: [tool], isStreaming: false };
  const history = rememberImages([entry]);
  const live: ChatEntry = { ...entry, id: "b", isStreaming: true, toolCalls: [{ ...tool, id: "live" }] };
  const pending: ChatEntry = { kind: "user", id: "c", timestamp: 2, text: "new", awaitingEcho: true, images: tool.images };
  const saved = checkpointEntries([...history, live, pending]);
  expect(needsImages(saved)).toBe(true);
  expect(JSON.stringify(saved[0]).length < 512).toBe(true);
  expect(saved[1]).toBe(live);
  expect(saved[2]).toBe(pending);
  expect(entry.toolCalls[0].images.length).toBe(1);
  const restored = restoreImages(saved, history);
  expect(restored).toEqual([entry, live, pending]);
  expect(needsImages(restored)).toBe(false);
  expect(needsImages(checkpointEntries(restored))).toBe(true);
  expect(needsImages(restoreImages(saved, []))).toBe(true);
});
