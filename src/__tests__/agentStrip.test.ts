import { expect, test } from "bun:test";
import { visibleAgents } from "../lib/agentStrip";

test("keeps the last agent visible when it fits in less space than More", () => {
  expect(visibleAgents([80, 42], 2, 128, 6, 72)).toBe(2);
  expect(visibleAgents([80, 42], 2, 127, 6, 72)).toBe(0);
});

test("reserves room for More at the edge of a narrow pane", () => {
  expect(visibleAgents([90, 80, 100], 3, 246, 6, 64)).toBe(2);
  expect(visibleAgents([90, 80, 100], 3, 245, 6, 64)).toBe(1);
});

test("large teams never fill the composer with extra rows", () => {
  expect(visibleAgents(Array(40).fill(80), 40, 1000, 6, 72)).toBe(5);
  expect(visibleAgents([175], 1, 175, 6, 72)).toBe(1);
});
