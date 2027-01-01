import { expect, test } from "bun:test";
import { HistoryBusy, HistoryReader } from "../lib/historyReader";

async function failure(result: Promise<unknown>) {
  try { await result; } catch (err) { return err as Error; }
  throw new Error("Expected history read to fail");
}

const active = () => true;
const empty = { messages: [], totalMessages: 0 };

test("coalesces overlapping restores and links tools to screenshots across pages", async () => {
  const reader = new HistoryReader();
  const engine = {};
  const calls: unknown[] = [];
  const load = () => reader.load(engine, async cmd => {
    calls.push(cmd);
    return cmd.cursor
      ? { totalMessages: 2, messages: [{ role: "toolResult", toolCallId: "1",
          content: [{ type: "image", mimeType: "image/webp", data: "YWJj" }] }] }
      : { totalMessages: 2, nextCursor: "next", messages: [{ role: "assistant",
          content: [{ type: "toolCall", id: "1", name: "read" }] }] };
  }, active);
  const first = load();
  expect(load()).toBe(first);
  const [entry] = await first;
  expect(entry.kind === "assistant" && entry.toolCalls[0].images?.[0].dataUrl).toBe("data:image/webp;base64,YWJj");
  expect(calls).toEqual([{ type: "get_messages_page", cursor: undefined }, { type: "get_messages_page", cursor: "next" }]);
});

test("four histories share one page at a time, even under repeated resync", async () => {
  const reader = new HistoryReader();
  let activeCount = 0, peak = 0, calls = 0;
  await Promise.all(Array.from({ length: 4 }, () => {
    const engine = {};
    const load = () => reader.load(engine, async cmd => {
      peak = Math.max(peak, ++activeCount);
      calls++;
      await Promise.resolve();
      activeCount--;
      return { messages: [{ role: "user", content: "test" }], totalMessages: 2, nextCursor: cmd.cursor ? undefined : "second" };
    }, active);
    return Promise.all(Array.from({ length: 20 }, load));
  }));
  expect(peak).toBe(1);
  expect(calls).toBe(8);
});

test("never mixes snapshots after a stale cursor or a restart", async () => {
  const reader = new HistoryReader();
  let n = 0;
  const entries = await reader.load({}, async cmd => {
    if (cmd.cursor) throw Error("RPC message cursor is stale");
    if (++n === 1) return { totalMessages: 2, messages: [{ role: "user", content: "old" }], nextCursor: "old" };
    return empty;
  }, active);
  expect(entries).toEqual([]);
  let current = true;
  const error = await failure(reader.load({}, async () => { current = false; return empty; }, () => current));
  expect(error.message.startsWith("Session changed")).toBe(true);
});

test("busy, missing and incomplete pages never trigger a full history request", async () => {
  const reader = new HistoryReader();
  const engine = {};
  const calls: unknown[] = [];
  expect(await failure(reader.load(engine, async cmd => {
    calls.push(cmd.type);
    throw Error("Cannot page messages while the session is changing");
  }, active)) instanceof HistoryBusy).toBe(true);
  for (const page of [{ ...empty, totalMessages: 1 }, { ...empty, nextCursor: "loop" }]) {
    expect(await failure(reader.load(engine, async cmd => {
      calls.push(cmd.type);
      return page;
    }, active)) instanceof Error).toBe(true);
  }
  expect(calls).toEqual(Array(3).fill("get_messages_page"));
  expect(await reader.load(engine, async () => empty, active)).toEqual([]);
});

test("legacy fallback is restricted to an explicit unknown page command", async () => {
  const calls: unknown[] = [];
  const result = await new HistoryReader().load({}, async cmd => {
    calls.push(cmd.type);
    if (cmd.type === "get_messages_page") throw Error("Unknown command: get_messages_page");
    return empty;
  }, active);
  expect(result).toEqual([]);
  expect(calls).toEqual(["get_messages_page", "get_messages"]);
});
