import catalog from "./providerCatalog.json";
import type { ProviderScan } from "../types/omp";

/** One way to connect a provider. */
export interface ProviderMethod {
  /** What the engine calls this way to sign in. */
  id: string;
  /** `key`: the engine asks for a key. `store`: it only keeps one. `signin`: more than a key, asked step
   * by step. `cloud`: set up outside of Sangi. */
  kind: "key" | "store" | "signin" | "cloud";
  label: string;
  url?: string;
  placeholder?: string;
  /** The provider is asked whether the key works before it is kept. */
  checked?: boolean;
  /** It works without a key too. */
  optional?: boolean;
  help?: string;
}

export interface KnownProvider {
  id: string;
  name: string;
  group?: string;
  /** Other words people search it by. */
  words?: string;
  /** What it is for, when that is not chatting with a model of theirs. */
  use?: "search" | "judge" | "local";
  env?: string[];
  methods: ProviderMethod[];
}

export const PROVIDERS = catalog.providers as KnownProvider[];

/** Google allows this sign-in in its own program only. */
const NOT_OFFERED = "antigravity-cli";

const NAMES = new Map([
  ...PROVIDERS.map((p) => [p.id, p.name] as const),
  [NOT_OFFERED, "Antigravity CLI"],
  ["apple", "Apple Intelligence"],
  // Names that earlier versions gave to servers on this computer
  ["ollama-local", "Ollama"],
  ["lmstudio-local", "LM Studio"],
  ["llamacpp-local", "llama.cpp"],
  ["vllm-local", "vLLM / LocalAI"],
]);

export const providerName = (id: string) => NAMES.get(id) ?? id;

/** Names that OpenCode has for providers when they are not the engine's. */
const OPENCODE_NAMES: Record<string, string> = {
  opencode: "opencode-zen",
  togetherai: "together",
  wandb: "coreweave",
  "umans-ai": "umans",
  "minimax-coding-plan": "minimax-code",
  "minimax-cn-coding-plan": "minimax-code-cn",
  "zhipuai-coding-plan": "zhipu-coding-plan",
  zhipuai: "zhipu-coding-plan",
  moonshotai: "moonshot",
  "nano-gpt": "nanogpt",
  "zai-coding-plan": "zai",
  "kimi-for-coding": "kimi-code",
  "fireworks-ai": "fireworks",
  lmstudio: "lm-studio",
};

/** What a program says about a provider when it is installed here. */
const PROGRAMS: Record<string, { providers: string[]; name: string }> = {
  claude: { providers: ["anthropic"], name: "Claude Code" },
  codex: { providers: ["openai-codex"], name: "Codex" },
  gemini: { providers: ["google-ai-ultra", "google"], name: "Gemini CLI" },
  opencode: { providers: ["opencode-zen", "opencode-go"], name: "OpenCode" },
};
const SIGNED_IN: Record<string, string> = {
  anthropic: "Claude Code",
  "openai-codex": "Codex",
  "google-ai-ultra": "Gemini CLI",
  "github-copilot": "GitHub Copilot",
};
const LOCAL_PROGRAMS: Record<string, string> = { ollama: "ollama", lms: "lm-studio" };

export type ProviderState = "connected" | "found" | "available";

export interface ProviderRow extends KnownProvider {
  state: ProviderState;
  /** Models the engine has of it now. */
  models: number;
  selector?: string;
  /** What there is to say about it, in a line. */
  note?: string;
  /** Variables with its key that are set. They connect it whatever is saved. */
  variables: string[];
  /** The engine's settings keep it from being used. */
  off: boolean;
  /** A server the user has added. */
  added?: boolean;
  /** Chats of its program that Sangi can take over. */
  imports?: "claude" | "codex";
}

/** Who a running session says it is signed in to, which includes those that have no models. */
export type SignIns = Array<{ id: string; authenticated?: boolean }>;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const PURPOSE = {
  search: "For searching the web",
  judge: "For automatic decisions, not for chatting",
  local: "",
};

/** All providers with what is known of them, those in use first. */
export function providerRows(scan: ProviderScan | null, signIns: SignIns = []): ProviderRow[] {
  const offered = new Set(scan?.offered.map((p) => p.id));
  const models = new Map(scan?.models.map((m) => [m.provider, m]));
  const signedIn = new Set(signIns.filter((p) => p.authenticated).map((p) => p.id));
  const set = new Set(scan?.variables);
  const openCode = new Set(scan?.openCode.map((id) => OPENCODE_NAMES[id] ?? id));
  const known = new Set(PROVIDERS.flatMap((p) => p.methods.map((m) => m.id)));

  const all: KnownProvider[] = [
    ...PROVIDERS,
    // Those of an engine newer than the list
    ...(scan?.offered ?? [])
      .filter((p) => !known.has(p.id))
      .map(({ id, name }) => ({
        id,
        name,
        methods: [{ id, kind: "signin" as const, label: "Connect" }],
      })),
    ...[...models.keys()]
      .filter((id) => !known.has(id) && !offered.has(id))
      .map((id) => ({ id, name: providerName(id), methods: [] })),
  ].filter((p) => p.id !== NOT_OFFERED);

  const rows = all.map((provider): ProviderRow | null => {
    const { id, use } = provider;
    const has = models.get(id);
    // An engine that is older or newer may not know a way that the list has
    const methods = provider.methods.filter(
      (m) => offered.size === 0 || (m.kind !== "key" && m.kind !== "signin") || offered.has(m.id)
    );
    const variables = (provider.env ?? []).filter((name) => set.has(name));
    const server = scan?.servers.find((s) => s.id === id);
    const added = scan?.added.includes(id);
    const noModels = use === "search" || use === "judge";
    const off = Boolean(scan?.switchedOff.includes(id));
    const connected =
      Boolean(has) ||
      (use !== "local" && methods.some((m) => signedIn.has(m.id))) ||
      (noModels && variables.length > 0);
    if (methods.length === 0 && !connected) return null;

    const row: ProviderRow = {
      ...provider,
      methods,
      state: connected ? "connected" : "available",
      models: has?.count ?? 0,
      selector: has?.selector,
      variables,
      off,
      added,
      imports: id === "anthropic" ? "claude" : id === "openai-codex" ? "codex" : undefined,
    };
    const purpose = use ? PURPOSE[use] : "";
    if (off) {
      row.state = "found";
      row.note = "Switched off in the engine's settings";
      return row;
    }
    if (connected) {
      const from =
        (server && `Running at ${server.address}`) ||
        (variables.length > 0 && `Uses ${variables[0]} from this computer`) ||
        (added && "A server you added") ||
        (id === "apple" && "Runs on this Mac");
      const models = has ? count(has.count, "model") : !noModels && "Signed in, but without models right now";
      row.note = [models, purpose, from].filter(Boolean).join(" · ");
      return row;
    }

    const programs = scan?.programs ?? [];
    const program = programs.find((name) => PROGRAMS[name]?.providers.includes(id));
    const local = programs.find((name) => LOCAL_PROGRAMS[name] === id);
    const found =
      (server &&
        (server.models > 0
          ? `Running at ${server.address}`
          : `Running at ${server.address}, without models yet`)) ||
      (variables.length > 0 && `${variables[0]} is set on this computer`) ||
      (openCode.has(id) && "OpenCode on this computer is connected to it") ||
      (scan?.signedIn.includes(id) && `${SIGNED_IN[id]} on this computer is signed in to it`) ||
      (local && `${provider.name} is installed, but its server is not running`) ||
      (program && `${PROGRAMS[program].name} is installed on this computer`);
    if (found) row.state = "found";
    row.note = found || purpose || undefined;
    return row;
  });

  const order: ProviderState[] = ["connected", "found", "available"];
  return rows
    .filter((row) => row !== null)
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}

/** Every word must appear somewhere in what the provider goes by, in any order. */
export function matchesProvider(row: KnownProvider, query: string): boolean {
  const known = [row.id, row.name, row.group, row.words, ...(row.env ?? [])].join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => known.includes(word));
}

/** What the engine refuses, told before the key is sent. */
export function keyProblem(key: string): string | null {
  const text = key.trim();
  if (text.startsWith("!") || /[\s\p{Cc}]/u.test(text)) {
    return "This does not look like a key. Copy it once more, without spaces or line breaks.";
  }
  return null;
}
