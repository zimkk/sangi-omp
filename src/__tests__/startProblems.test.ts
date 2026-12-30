import { describe, expect, it } from "bun:test";
import { lastWords, refusesPreset, startProblem } from "../lib/startProblems";

const printed = (...lines: string[]) => lines.map((text) => ({ text, at: 1000 }));

describe("the reason omp quit", () => {
  it("is what it printed last", () => {
    expect(lastWords(printed("Model preset not found: mast"), 1200)).toBe("Model preset not found: mast");
    expect(lastWords([], 1200)).toBe("");
  });

  it("leaves out lines from long before", () => {
    const lines = [{ text: "an old warning", at: 0 }, { text: "out of memory", at: 60_000 }];
    expect(lastWords(lines, 60_100)).toBe("out of memory");
    expect(lastWords(lines.slice(0, 1), 60_100)).toBe("");
  });

  it("leaves out colours and the code around a crash", () => {
    const crash = printed(
      "12 | const a = b.c",
      "^",
      "\x1b[31mTypeError\x1b[0m: b is undefined",
      "at run (cli.js:12:3)",
      "Bun v1.4.5 (Windows x64)"
    );
    expect(lastWords(crash, 1000)).toBe("TypeError: b is undefined");
  });

  it("stays short", () => {
    const many = Array.from({ length: 20 }, (_, i) => String(i));
    expect(lastWords(printed(...many), 1000)).toBe(many.slice(8).join("\n"));
    expect(lastWords(printed("x".repeat(5000)), 1000).length).toBe(401);
  });
});

describe("a reason followed by advice", () => {
  it("keeps the reason", () => {
    const why = lastWords(
      printed('Model "x/opsu" not found', "Did you mean:", "  a", "  b", "  c", "  d", "  e", "Run `omp models`"),
      1000
    );
    expect(why.startsWith('Model "x/opsu" not found')).toBe(true);
    expect(startProblem(`omp stopped by itself (code 1): ${why}`)).toBe("models");
  });
});

describe("a preset omp refuses", () => {
  it("is told apart from other reasons", () => {
    expect(refusesPreset("Model preset not found: mast")).toBe(true);
    expect(refusesPreset('a warning\nModel preset "deep" is malformed: it is not a mapping')).toBe(true);
    expect(refusesPreset('Model "mast" not found')).toBe(false);
    expect(refusesPreset("")).toBe(false);
  });
});

describe("a session that did not start", () => {
  it("points at accounts only when none is connected", () => {
    expect(startProblem("No default model selected. Use /login, set an API key…")).toBe("provider");
    expect(startProblem("Error: ZAI_API_KEY is not valid")).toBe("account");
    expect(startProblem('omp stopped by itself (code 1): Model "zzz" not found')).toBe("models");
    expect(startProblem("omp stopped by itself (code 1): Model preset not found: mast")).toBe("models");
    expect(startProblem('omp stopped by itself (code 1): Error: Invalid OMP profile "a b".')).toBe("omp");
    expect(startProblem("omp stopped by itself (code 1).")).toBe("omp");
  });
});
