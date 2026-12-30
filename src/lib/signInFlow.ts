/** Marks in the engine's text where an answer went in. */
export const ANSWERED = "\u0001\n";

export interface SignInPage {
  url: string;
  /** To be typed in, or compared, on that page. */
  code: string;
  /** What to do there, when that is not obvious. */
  help: string;
}

export interface SignInQuestion {
  /** `paste`: the address the browser ended at. `accept`: a risk that somebody has to agree to. */
  kind: "text" | "choice" | "paste" | "accept";
  text: string;
  /** What `accept` warns of, or why a `paste` is asked for once more. */
  detail: string;
  example: string;
  secret: boolean;
  choices: Array<{ value: string; label: string; usual: boolean }>;
  /** What leaving it empty means, or null when it needs an answer. */
  empty: string | null;
}

export interface SignInFlow {
  page: SignInPage | null;
  question: SignInQuestion | null;
  /** The browser is done, and the engine finishes the rest. */
  finishing: boolean;
}

const OPEN = "Open this URL in your browser:\n";
const FINISHING = /^(Finishing|Exchanging|Validating|Verifying|Enabling|Sending)\b/;

/** Words of the engine that mean nothing to somebody who uses Sangi. */
const plain = (text: string) =>
  text
    .replace(/\bomp\b/gi, "Sangi")
    .replace(/\bOAuth\s+/g, "")
    .replace(/\brun \/login(?: (?!(?:again|and|or|to)\b)[\w-]+)?(?: to sign in)?(?: again)?/gi, "start the sign-in again")
    .replace(/\s+/g, " ")
    .trim();

/** What a page asks for by itself is left out, and so is what Sangi does without being asked. */
function helpOf(instructions: string): string {
  const useful = instructions
    .split(/(?<=\.)\s+(?=[A-Z])/)
    .filter(
      (part) =>
        !/^Enter code:|^Confirm code |browser window should open|^Complete login to finish|^Complete .*(log ?in|sign-?in).* in (your |the )?browser|^Sign in to .* in (your|the) browser\.?$|cannot reach this machine|zcode:\/\/|official VS Code|when prompted|then return here|GITLAB_/i.test(
          part
        )
    )
    .map((part) =>
      /vscode:\/\//.test(part)
        ? "At the end this may open VS Code or a page that does not load. That is fine: copy the address of it."
        : part
    );
  return plain(useful.join(" "));
}

function questionOf(text: string): SignInQuestion | null {
  const lines = text.split("\n");
  const last = lines.pop() ?? "";
  // The cursor stays behind a question. Everything else ends its line.
  if (!/:\s$/.test(last)) return null;
  const [, asked, example = ""] = last.match(/^(.*?)(?: \(([^()]*)\))?:+\s$/) ?? [];
  if (asked === undefined) return null;
  const question: SignInQuestion = {
    kind: "text",
    text: plain(asked),
    detail: "",
    example: example.trim(),
    secret: /\b(key|token|cookie|password|secret)\b/i.test(asked) && !/\b(URL|ID|email)\b/.test(asked),
    choices: [],
    empty: null,
  };

  const warns = lines.findIndex((line) => line.startsWith("⚠"));
  if (warns >= 0 && /type "yes"/i.test(asked)) {
    const title = plain(lines[warns].replace(/^⚠\s*/, ""));
    const detail = plain(lines.slice(warns + 1).join(" "));
    return { ...question, kind: "accept", text: title, detail, example: "" };
  }
  if (/^Paste the (address from your browser|authorization code)/.test(last)) {
    const text = "Paste the address from your browser, or the code it shows";
    return { ...question, kind: "paste", text, example: "", secret: false };
  }

  if (/^\d+[.)] /.test(asked)) {
    const list = [asked];
    while (/^\s*\d+[.)] /.test(lines[lines.length - 1] ?? "")) list.unshift(lines.pop()!);
    question.kind = "choice";
    question.text = plain(lines.pop() || "Choose one");
    question.choices = list.map((line) => {
      const [, value, label] = line.match(/^\s*(\d+)[.)] (.*)$/)!;
      return { value, label: plain(label), usual: false };
    });
    question.example = "";
    return question;
  }
  const options = [...asked.matchAll(/(\d+)=(.+?)(?=, \d+=| — |$)/g)];
  if (options.length > 1) {
    question.kind = "choice";
    question.text = plain(asked.slice(0, options[0].index).replace(/:\s*$/, ""));
    question.choices = options.map(([, value, label]) => ({
      value,
      label: plain(label.replace(/\s*\(default\)/, "")),
      usual: label.includes("(default)"),
    }));
    question.example = "";
    return question;
  }

  const blank = asked.match(/\s*\(blank for (.+?)\)/);
  // Without an address Perplexity goes on in a browser that the engine would have to drive
  if (blank && !/browser/i.test(blank[1])) question.empty = `Leave it empty for ${blank[1]}.`;
  if (blank) question.text = plain(asked.replace(blank[0], ""));
  if (/press Enter to skip/i.test(asked)) {
    question.empty = "You can leave this out.";
    question.text = plain(asked.replace(/,? or press Enter to skip\.?/i, "."));
  }
  return question;
}

/** What the engine has printed so far, as the step it is at. */
export function readSignIn(printed: string): SignInFlow {
  // eslint-disable-next-line no-control-regex
  const text = printed.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
  let page: SignInPage | null = null;
  let rest = text;
  const at = text.lastIndexOf(OPEN);
  if (at >= 0) {
    rest = "";
    const [url, ...more] = text.slice(at + OPEN.length).split("\n");
    if (more.length > 0 && /^https?:\/\/\S+$/.test(url.trim())) {
      if (more[0].startsWith("Local shortcut")) more.shift();
      const end = more.indexOf("");
      if (end >= 0 && end < more.length - 1) {
        rest = more.slice(end + 1).join("\n");
        const said = more.slice(0, end).join(" ");
        const code = text.slice(at).match(/(?:Enter code:|\(code:|Confirm code)\s*([A-Z0-9][A-Z0-9-]{3,})/i)?.[1] ?? "";
        page = { url: url.trim(), code, help: helpOf(said) };
      }
    }
  }
  const now = rest.split(ANSWERED).pop() ?? "";
  const question = questionOf(now);
  // Its page has served its purpose, unless the engine asks for the same once more
  if (rest.includes(ANSWERED) && !question?.secret && question?.kind !== "paste") page = null;
  if (question?.kind === "choice" && page?.code) page = null;
  // The engine asks again without a word about what was wrong
  if (question?.kind === "paste" && rest.includes(ANSWERED)) {
    question.detail = "That did not contain the code. Copy the address that the browser shows after you have signed in.";
  }
  if (question && question.empty === null && /leave (it )?empty/i.test(page?.help ?? "")) {
    question.empty = "You can leave this empty.";
  }
  const lines = now.split("\n").filter(Boolean);
  return { page, question, finishing: !question && FINISHING.test(lines[lines.length - 1] ?? "") };
}

/** Why it ended, from what the engine wrote about it. It shows its own code around that. */
export function whySignInFailed(errors: string): string {
  // eslint-disable-next-line no-control-regex
  const text = errors.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
  let [, why = ""] = text.match(/^\s*(?:\w*error|Login failed): (.+)$/im) ?? [];
  if (/timed? ?out/i.test(why)) return "It took too long, so the sign-in was stopped.";
  if (!why || /cancell?ed|stdin closed/i.test(why)) return "It ended before it was complete.";
  if (/callback ports? .* in use/i.test(why)) {
    return "Another program on this computer is waiting for a sign-in. Close it, or wait a few minutes, and try again.";
  }
  const own = why.match(/^invalid_grant: (.+)$/)?.[1];
  if (own) why = own;
  else if (/invalid_grant/.test(why)) return "The provider did not accept the code. Start again, and paste the whole address.";
  // Providers answer in JSON, with a sentence for people in it
  const inside = why.match(/"(?:error_description|message)"\s*:\s*"((?:[^"\\]|\\.)+)"/)?.[1];
  const words = plain(inside ? `${why.slice(0, why.indexOf("{"))}${inside.replace(/\\(.)/g, "$1")}` : why.replace(/:?\s*<(?:!doctype|html|\?xml|head|body)[\s\S]*$/i, ""));
  const said = (words[0] ?? "").toUpperCase() + words.slice(1, 300);
  return /[.!?]$/.test(said) ? said : `${said}.`;
}

/** Whether an address that no browser can open is where this sign-in was to end. Company sign-ins
 * open programs of their own on the way. */
export function endsSignIn(page: string, address: string): boolean {
  try {
    const to = new URL(page).searchParams.get("redirect_uri");
    return !!to && address.startsWith(to);
  } catch {
    return false;
  }
}

/** The only sites known to turn people away who sign in from inside an app. */
export const refusesApps = (url: string) => /^https:\/\/accounts\.google\.com\//.test(url);
