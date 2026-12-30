import { describe, expect, it } from "bun:test";
import { directPrompt, draftsIn, planMessage, planPrompt, planText, readDraft, splitAnswer, withoutNote } from "../lib/planChat";
import type { ChatEntry, FlowPlan, TeamMember } from "../types/omp";

const raw = JSON.stringify({
  goal: "Dark mode",
  steps: [
    { name: "Build", task: "Make it", agent: "Tester" },
    { name: "Test", task: "Try it", after: ["build", "Nothing"] },
    { name: "test", task: "Twice" },
  ],
});
const answer = `Two steps.\n\n\`\`\`sangi-plan\n${raw}\n\`\`\`\nShall I go on?`;
const team = [{ id: "m1", name: "Tester", role: "Tests" }] as TeamMember[];

describe("a plan drafted in chat", () => {
  it("becomes steps that run after each other", () => {
    const plan = readDraft(raw, undefined, team)!;
    expect(plan.goal).toBe("Dark mode");
    expect(plan.steps.map((s) => s.name)).toEqual(["Build", "Test"]);
    expect(plan.steps[0].member).toBe("m1");
    expect(plan.edges).toEqual([{ from: plan.steps[0].id, to: plan.steps[1].id }]);
    expect(readDraft(planText(plan, team), plan, team)).toEqual(plan);
  });

  it("keeps what the user chose for a step of the same name", () => {
    const mine: FlowPlan = {
      goal: "Mine", lead: "a/lead", edges: [],
      steps: [{ id: "s1", name: "Build", task: "Old", model: "a/one", x: 5, y: 5 }],
    };
    const plan = readDraft('{"steps":[{"name":"build","task":"New"}]}', mine)!;
    expect(plan).toEqual({
      goal: "Mine", lead: "a/lead", edges: [],
      steps: [{ id: "s1", name: "build", task: "New", model: "a/one" }],
    });
  });

  it("never makes steps wait for each other in a circle", () => {
    const plan = readDraft('{"steps":[{"name":"A","after":["B","A"]},{"name":"B","after":["A"]}]}')!;
    expect(plan.edges.length).toBe(1);
  });

  it("may contain code, and gives a renamed step's old name to a new one", () => {
    const code = JSON.stringify({ steps: [{ name: "Docs", task: "Write:\n```bash\nnpm i\n```\nThen stop." }] }, null, 2);
    const text = `Here.\n\n\`\`\`sangi-plan\n${code}\n\`\`\``;
    expect(splitAnswer(text)).toEqual({ text: "Here.", plan: "done" });
    const [found] = draftsIn([{ id: "1", kind: "assistant", text } as ChatEntry]);
    const plan = readDraft(found)!;
    expect(plan.steps[0].task).toContain("npm i");
    const renamed = { ...plan, steps: [{ ...plan.steps[0], name: "Readme" }] };
    const next = readDraft('{"steps":[{"name":"Readme","task":"a"},{"name":"Docs","task":"b","after":["Readme"]}]}', renamed)!;
    expect(new Set(next.steps.map((s) => s.id)).size).toBe(2);
    expect(next.edges.length).toBe(1);
  });

  it("is left alone when it cannot be read", () => {
    for (const bad of ["", "{", "null", "[]", '{"steps":[]}', '{"steps":[null,{"name":3}]}']) {
      expect(readDraft(bad)).toBe(null);
    }
  });

  it("is not shown as code, also while it is being written", () => {
    expect(splitAnswer(answer)).toEqual({ text: "Two steps.\n\n\nShall I go on?", plan: "done" });
    expect(splitAnswer(answer.slice(0, 40))).toEqual({ text: "Two steps.", plan: "writing" });
    expect(splitAnswer("Which theme?")).toEqual({ text: "Which theme?", plan: "none" });
  });

  it("is found in the answers only", () => {
    const entry = (kind: string, text: string) => ({ id: "1", kind, text }) as ChatEntry;
    expect(draftsIn([entry("user", answer), entry("assistant", answer), entry("assistant", "Hi")])).toEqual([raw]);
  });

  it("shows the user only what they wrote", () => {
    expect(withoutNote(planPrompt("Add dark mode", readDraft(raw)!, team))).toBe("Add dark mode");
    expect(withoutNote(planMessage("Fewer steps", raw))).toBe("Fewer steps");
    expect(withoutNote(directPrompt("Fix it"))).toBe("Fix it");
    expect(planMessage(" Go on ")).toBe("Go on");
  });
});
