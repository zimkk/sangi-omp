import { expect, test } from "bun:test";
import type { SessionTab } from "../types/omp";
import { applySelections, forgetPreferences, preferencesOf, rememberPreferences, savedPreferences } from "../lib/sessionPreferences";

const path = "C:/Sessions/doc.jsonl";
const state = {
  sessionId: "doc", sessionFile: path, model: { provider: "astra", id: "6.3" },
  configuredThinkingLevel: "auto", thinkingLevel: "high",
};
const tab = { cwd: "C:/Demo", ompState: state, permissionMode: "yolo", connectionStatus: "ready" } as SessionTab;
const prefs = preferencesOf(tab)!;
function memory() {
  const data = new Map<string,string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } as unknown as Storage;
}

test("stores configured effort and exact provider per conversation", () => {
  const db = memory();
  rememberPreferences(path, prefs, db);
  rememberPreferences("C:/Sessions/other.jsonl", { ...prefs, permissionMode: "ask" }, db);
  expect(savedPreferences("\\\\?\\C:\\sessions\\Doc.jsonl", "doc", "c:\\demo\\", db)).toEqual({
    id: "doc", cwd: "c:/demo", permissionMode: "yolo", model: "astra/6.3", thinking: "auto",
  });
  expect(savedPreferences(path, "doc", "C:/Elsewhere", db)).toBeUndefined();
  expect(savedPreferences(path, "replacement", tab.cwd, db)).toBeUndefined();
  expect(savedPreferences("C:/Sessions/copy.jsonl", "doc", tab.cwd, db)).toBeUndefined();
  forgetPreferences(path, db);
  expect(savedPreferences(path, "doc", tab.cwd, db)).toBeUndefined();
});

test("ignores partial boots and damaged records", () => {
  expect(preferencesOf({ ...tab, connectionStatus: "connecting" })).toBeNull();
  expect(preferencesOf({ ...tab, ompState: {} })).toBeNull();
  for (const raw of ["{", JSON.stringify({ ...prefs, permissionMode: "unknown" })]) {
    const db = { getItem: () => raw } as unknown as Storage;
    expect(savedPreferences(path, "doc", tab.cwd, db)).toBeUndefined();
  }
});

test("an engine opening another conversation cannot restore bypass", async () => {
  for (const mismatch of [{ sessionId: "wrong" }, { sessionFile: "elsewhere" }]) {
    let verified = false;
    const result = await applySelections(prefs, path, async () => ({ ...state, ...mismatch }),
      () => true, () => { verified = true; }).catch(error => error.message);
    expect(result).toBe("The engine opened a different session.");
    expect(verified).toBe(false);
  }
});

test("restores model before effort, skips matching settings and stops after tab reuse", async () => {
  for (const scenario of ["match", "change", "reuse"]) {
    const calls: unknown[] = [];
    let active = true;
    await applySelections(scenario === "match" ? prefs : { ...prefs, model: "other/org/model" },
      path, async req => {
        calls.push(req);
        if (scenario === "reuse" && req.type === "set_model") active = false;
        return state;
      }, () => active, () => calls.push("verified"));
    expect(calls).toEqual([
      { type: "get_state" }, "verified",
      ...(scenario === "match" ? [] : [{ type: "set_model", provider: "other", modelId: "org/model" }]),
      ...(scenario === "change" ? [{ type: "set_thinking_level", level: "auto" }] : []),
    ]);
  }
});
