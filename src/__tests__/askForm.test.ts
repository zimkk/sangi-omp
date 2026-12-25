import { describe, expect, test } from "bun:test";
import { buildAskAnswer } from "../lib/askForm";

const box = (name: string, value: string, checked: boolean) => ({ name, type: "checkbox", value, checked });
const radio = (name: string, value: string, checked: boolean, yesNo = false) => ({
  name,
  type: "radio",
  value,
  checked,
  yesNo,
});

describe("ask form answers", () => {
  test("sends several checkboxes as an array, even with one or none ticked", () => {
    expect(buildAskAnswer([box("a", "x", true), box("a", "y", false)])).toEqual({ a: ["x"] });
    expect(buildAskAnswer([box("a", "x", false), box("a", "y", false)])).toEqual({ a: [] });
  });

  test("sends a lone checkbox as a string, and omits it when unticked", () => {
    expect(buildAskAnswer([box("ok", "on", true)])).toEqual({ ok: "on" });
    expect(buildAskAnswer([box("ok", "on", false)])).toEqual({});
  });

  test("a typed answer replaces the radio choice and joins the checkbox choices", () => {
    const controls = [radio("r", "1", true), radio("r", "2", false), box("c", "x", true), box("c", "y", false)];
    expect(buildAskAnswer(controls, { r: " mine ", c: "z" })).toEqual({ r: "mine", c: ["x", "z"] });
    expect(buildAskAnswer(controls, { r: "  " })).toEqual({ r: "1", c: ["x"] });
  });

  test("handles text, selects, and yes/no cards, and skips unnamed fields", () => {
    expect(
      buildAskAnswer([
        { name: "note", type: "textarea", value: "hi" },
        { name: "", type: "text", value: "ignored" },
        { name: "one", type: "select-one", value: "b" },
        { name: "many", type: "select-multiple", value: "a", selectedValues: ["a"], optionCount: 3 },
        radio("card", "true", false, true),
        radio("card", "false", true, true),
      ])
    ).toEqual({ note: "hi", one: "b", many: ["a"], card: false });
  });
});
