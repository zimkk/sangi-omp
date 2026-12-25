import { describe, expect, test } from "bun:test";
import {
  buildPickerGroups,
  matchesModelQuery,
  preferredModelForProvider,
  splitSelector,
} from "../lib/modelPicker";
import { shortcut } from "../lib/platform";
import { formatContextWindow, parseUnifiedDiff } from "../lib/format";
import type { ModelInfo, ModelPickerRow } from "../types/omp";

const row = (provider: string, id: string, name = id): ModelPickerRow =>
  ({ provider, id, name, roles: [], current: false }) as unknown as ModelPickerRow;

const rows = [
  row("anthropic", "opus"),
  row("openai", "gpt"),
  row("anthropic", "sonnet"),
  row("openai", "gpt-mini"),
];
const available = [
  { provider: "anthropic", id: "opus", name: "Opus", contextWindow: 1_000_000 },
  { provider: "local", id: "org/llama", name: "Llama" },
] as ModelInfo[];

describe("model picker", () => {
  test("puts omp's recent models first and groups the rest by provider", () => {
    const groups = buildPickerGroups(rows, 1, available, { provider: "openai", id: "gpt" });
    expect(groups.map((g) => [g.key, g.models.map((m) => m.id)])).toEqual([
      ["recent", ["opus"]],
      ["openai", ["gpt", "gpt-mini"]],
      ["anthropic", ["sonnet"]],
    ]);
    expect(groups[0].models[0].contextWindow).toBe(1_000_000);
    expect(groups.flatMap((g) => g.models).filter((m) => m.current).map((m) => m.id)).toEqual(["gpt"]);
  });

  test("lists every model, however many there are", () => {
    const many = Array.from({ length: 300 }, (_, i) => row("openrouter", `m${i}`));
    expect(buildPickerGroups(many, 0, [], null)[0].models.length).toBe(300);
  });

  test("falls back to the catalog on omp versions without the picker command", () => {
    const groups = buildPickerGroups([], 0, available, null);
    expect(groups.map((g) => g.key)).toEqual(["anthropic", "local"]);
  });

  test("searches by words in any order and drops the recent group", () => {
    expect(matchesModelQuery({ provider: "anthropic", id: "claude-opus", name: "Opus" }, "opus anthro")).toBe(true);
    expect(buildPickerGroups(rows, 1, available, null, "opus").map((g) => g.key)).toEqual(["anthropic"]);
    expect(buildPickerGroups(rows, 1, available, null, "nope")).toEqual([]);
  });

  test("tells apart models that share a name", () => {
    const twins = [row("a", "x-1", "X"), row("a", "x-2", "X"), row("a", "y", "Y")];
    expect(buildPickerGroups(twins, 0, [], null)[0].models.map((m) => m.detail)).toEqual([
      "x-1",
      "x-2",
      undefined,
    ]);
  });

  test("splits selectors at the first slash only", () => {
    expect(splitSelector("openrouter/meta/llama")).toEqual({ provider: "openrouter", id: "meta/llama" });
    expect(splitSelector("opus")).toBeNull();
    expect(splitSelector("/opus")).toBeNull();
  });

  test("starts a provider on the model omp ranks highest", () => {
    expect(preferredModelForProvider("openai", rows, 1)).toBe("openai/gpt");
    expect(preferredModelForProvider("missing", rows, 1)).toBeNull();
  });
});

describe("display helpers", () => {
  test("shortcut follows the platform", () => {
    expect(shortcut("⌘K", true)).toBe("⌘K");
    expect(shortcut("⌘K", false)).toBe("Ctrl+K");
    expect(shortcut("⇧Tab", false)).toBe("Shift+Tab");
  });

  test("formatContextWindow is compact", () => {
    expect(formatContextWindow(1_000_000)).toBe("1M");
    expect(formatContextWindow(272_000)).toBe("272k");
  });

  test("parseUnifiedDiff reads omp's numbered edit diffs", () => {
    const text = JSON.stringify(parseUnifiedDiff(" 1|one\n-2|two\n+2|three"));
    expect(text).toContain("three");
    expect(text).not.toContain("2|three");
  });
});
