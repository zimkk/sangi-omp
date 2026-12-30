export interface PrintedLine {
  text: string;
  at: number;
}

const COLOURS = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** A crash prints the code around it, which tells the user nothing. */
const CODE = /^(at |\d+ \| |\^+$|Bun v\d)/;
const LAST_WORDS_MS = 10_000;
/** omp gives the reason first, and up to seven lines of advice after it. */
const MAX_LINES = 12;
const MAX_LINE_LENGTH = 400;

/** What omp printed right before it quit, which says why. Older lines are about something else. */
export function lastWords(printed: PrintedLine[], now: number): string {
  return printed
    .filter((line) => now - line.at <= LAST_WORDS_MS)
    .map((line) => line.text.replace(COLOURS, "").trim())
    .filter((text) => text && !CODE.test(text))
    .slice(-MAX_LINES)
    .map((text) => (text.length > MAX_LINE_LENGTH ? `${text.slice(0, MAX_LINE_LENGTH)}…` : text))
    .join("\n");
}

/** Whether omp quit because it does not know the model preset it was given, or cannot read it. */
export const refusesPreset = (words: string) =>
  /^Model preset (not found:|".*" is malformed:)/m.test(words);

/** What the user can do about a session that did not start. */
export function startProblem(error: string): "provider" | "account" | "models" | "omp" {
  // Nothing is wrong: there is no provider yet
  if (/No default model selected|No models available/.test(error)) return "provider";
  if (/_API_KEY|models\.yml/.test(error)) return "account";
  if (/^(.*: )?Model /m.test(error)) return "models";
  return "omp";
}
