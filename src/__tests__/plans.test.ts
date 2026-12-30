import { describe, expect, it } from "bun:test";
import { noteOf, planPrompt, withoutNote } from "../lib/planChat";
import { latestDraft, readPlan, savePlan, saveSeenDraft, withPlan } from "../lib/plans";
import type { ChatEntry, SessionTab } from "../types/omp";

const store = new Map<string, string>();
const PROJECT = "c:/work/app";
const block = (...names: string[]) =>
  "Here.\n\n```sangi-plan\n" + JSON.stringify({ goal: "G", steps: names.map((name) => ({ name, task: "Do" })) }, null, 2) + "\n```";
const user = (text: string) => ({ id: text, kind: "user", text }) as ChatEntry;
const answer = (text: string) => ({ id: text, kind: "assistant", text }) as ChatEntry;
const chat = (...entries: ChatEntry[]) => ({ id: "t", planFor: PROJECT, entries }) as unknown as SessionTab;
const plan = (...names: string[]) => ({ goal: "G", steps: names.map((name) => ({ id: name, name, task: "Do" })), edges: [] });

describe("a message to the chat that writes a plan", () => {
  const empty = () => {
    store.clear();
    Object.assign(globalThis, {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    });
  };

  it("tells of changes made by hand, and of nothing else", () => {
    empty();
    const tab = chat(user("Hi"), answer(block("One", "Two")));
    saveSeenDraft(PROJECT, latestDraft(tab)!.id);
    savePlan(PROJECT, plan("One", "Two"));
    expect(withPlan(tab, "More", [])).toBe("More");
    savePlan(PROJECT, plan("One"));
    expect(withPlan(tab, "More", [])).toContain("changed the plan by hand");
    savePlan(PROJECT, plan());
    expect(withPlan(tab, "More", [])).toContain('"steps": []');
  });

  it("does not take a draft the designer has not shown yet for a change by hand", () => {
    empty();
    const first = chat(user("Hi"), answer(block("One")));
    saveSeenDraft(PROJECT, latestDraft(first)!.id);
    savePlan(PROJECT, plan("One"));
    const tab = chat(...first.entries, user("Add a review"), answer(block("One", "Review")));
    expect(withPlan(tab, "And docs", [])).toBe("And docs");
  });

  it("starts with the instructions once, also after going back to the start", () => {
    empty();
    const prompt = planPrompt("Do it", readPlan(PROJECT));
    expect(withPlan(chat(), prompt, [])).toBe(prompt);
    const again = withPlan(chat(), "Do it differently", []);
    expect(withoutNote(again)).toBe("Do it differently");
    expect(noteOf(again)).toContain("sangi-plan");
  });
});
