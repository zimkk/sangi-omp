// Writes src/lib/providerCatalog.json: every provider the engine supports, from the rules in its
// own source. Run it again when Sangi recommends a newer engine:
//   node scripts/gen-providers.mjs <path to a checkout of oh-my-pi>
// A provider that the engine knows and this list does not is still offered, with fewer details.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const source = process.argv[2];
if (!source) throw new Error("Give the path to a checkout of oh-my-pi");
const rules = JSON.parse(
  readFileSync(join(source, "packages/catalog/src/compat/rules.json"), "utf8")
);

/** Not something to connect: Google allows its sign-in in its own program only, and the others
 * are parts of the engine or of macOS that need no account. */
const LEFT_OUT = new Set(["antigravity-cli", "apple", "local", "web"]);

const NAMES = {
  "google-ai-ultra": "Google AI Ultra",
  google: "Google Gemini",
  "openai-codex": "ChatGPT / Codex",
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  zai: "Z.AI (GLM)",
  "zhipu-coding-plan": "Zhipu Coding Plan (China)",
  moonshot: "Moonshot (Kimi)",
  cursor: "Cursor",
  xai: "xAI (API)",
  "xai-oauth": "xAI (Grok subscription)",
  "gitlab-duo": "GitLab Duo",
  "fireworks-nexus": "Fireworks Nexus",
  huggingface: "Hugging Face",
  "wafer-serverless": "Wafer",
  coreweave: "CoreWeave",
  perplexity: "Perplexity",
  "muse-code": "Muse Code",
  "opencode-zen": "OpenCode Zen",
  together: "Together AI",
  aimlapi: "AI/ML API",
  "google-vertex": "Google Vertex AI",
};

/** Search words for names that people know something by and the engine does not. */
const WORDS = {
  anthropic: "claude code pro max sonnet opus haiku",
  "openai-codex": "chatgpt gpt plus pro openai",
  google: "gemini ai studio",
  "google-ai-ultra": "gemini",
  "github-copilot": "gh microsoft",
  "zhipu-coding-plan": "bigmodel glm z.ai",
  "opencode-zen": "console",
  "alibaba-coding-plan": "qwen bailian",
  moonshot: "kimi",
  sakana: "fugu",
  meta: "llama muse",
  xai: "grok",
  "amazon-bedrock": "aws",
  "bedrock-mantle": "aws",
  "lm-studio": "local lmstudio",
  ollama: "local",
  "llama.cpp": "local llama-server",
  vllm: "local",
  litellm: "local gateway proxy",
  bifrost: "gateway proxy",
};

const USE = {
  search: ["tavily", "kagi", "exa", "parallel", "perplexity"],
  judge: ["typesafe", "liquid", "nace", "cloudflare-workers-ai"],
  local: ["ollama", "lm-studio", "llama.cpp", "vllm", "litellm", "bifrost"],
};

const AWS = [
  "AWS_BEARER_TOKEN_BEDROCK",
  "AWS_ACCESS_KEY_ID",
  "AWS_PROFILE",
  "AWS_WEB_IDENTITY_TOKEN_FILE",
  "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
  "AWS_CONTAINER_CREDENTIALS_FULL_URI",
];
/** Those of the providers whose variables the engine reads in code. */
const ENV = {
  anthropic: ["ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_FOUNDRY_API_KEY"],
  "google-vertex": ["GOOGLE_CLOUD_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS"],
  "amazon-bedrock": AWS,
  "bedrock-mantle": AWS,
  // The engine takes XAI_API_KEY for the subscription only next to this one
  "xai-oauth": ["XAI_OAUTH_TOKEN"],
};

/** Settings that go with a key: they mean nothing alone, but a session needs them. */
const ALSO = {
  anthropic: ["ANTHROPIC_BASE_URL"],
  openai: ["OPENAI_BASE_URL"],
  azure: [
    "AZURE_OPENAI_BASE_URL",
    "AZURE_OPENAI_RESOURCE_NAME",
    "AZURE_OPENAI_API_VERSION",
    "AZURE_OPENAI_DEPLOYMENT_NAME_MAP",
  ],
  "amazon-bedrock": ["AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_REGION", "AWS_DEFAULT_REGION", "AWS_ROLE_ARN"],
  "google-vertex": ["GOOGLE_CLOUD_PROJECT", "GCP_PROJECT", "GCLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_VERTEX_LOCATION", "VERTEX_LOCATION"],
  "cloudflare-ai-gateway": ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_GATEWAY_ID"],
  "cloudflare-workers-ai": ["CLOUDFLARE_ACCOUNT_ID"],
  coreweave: ["COREWEAVE_PROJECT", "WANDB_INFERENCE_PROJECT"],
  snowflake: ["SNOWFLAKE_ACCOUNT"],
  ollama: ["OLLAMA_BASE_URL", "OLLAMA_HOST"],
  "lm-studio": ["LM_STUDIO_BASE_URL"],
  "llama.cpp": ["LLAMA_CPP_BASE_URL"],
  litellm: ["LITELLM_BASE_URL"],
  bifrost: ["BIFROST_BASE_URL"],
  modal: ["MODAL_BASE_URL"],
};

/** Where a key is made, for providers the engine only reads a key for. */
const KEY_PAGES = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  groq: "https://console.groq.com/keys",
  minimax: "https://platform.minimax.io/user-center/basic-information/interface-key",
  "minimax-cn": "https://platform.minimaxi.com/user-center/basic-information/interface-key",
  aimlapi: "https://aimlapi.com/app/keys",
  openrouter: "https://openrouter.ai/settings/keys",
  mistral: "https://console.mistral.ai/api-keys",
};

const CLOUD = {
  azure:
    "Azure OpenAI needs a key and the address of your resource. Set AZURE_OPENAI_API_KEY and AZURE_OPENAI_BASE_URL.",
  "amazon-bedrock":
    "Bedrock uses your AWS sign-in: a profile in ~/.aws, or the usual AWS variables. AWS_REGION picks the region.",
  "bedrock-mantle":
    "Bedrock uses your AWS sign-in: a profile in ~/.aws, or the usual AWS variables. AWS_REGION picks the region.",
  "google-vertex":
    "Vertex AI uses your Google Cloud sign-in (gcloud auth application-default login) with GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION, or a key in GOOGLE_CLOUD_API_KEY.",
};

const METHOD_NAMES = {
  "openai-codex": "Sign in",
  "openai-codex-device": "Sign in with a code",
  anthropic: "Sign in",
  "anthropic-long-lived": "Sign in for a year",
  zai: "API key",
  "zai-coding-plan": "Sign in",
  devin: "Sign in",
  "devin-cli": "Use the Devin CLI's sign-in",
  "devin-windsurf": "Windsurf Enterprise",
  // These ask for a key too, and something more
  xiaomi: "API key",
  "alibaba-coding-plan": "API key",
  "alibaba-token-plan": "API key",
  otari: "API key",
  "cloudflare-ai-gateway": "API key",
  "cloudflare-workers-ai": "API key",
};

/** What each way of the engine to sign in asks of the user. */
function methodOf(rule) {
  const { id, login } = rule;
  if (!login) return null;
  if (login.kind === "api-key") {
    return {
      id,
      kind: "key",
      label: METHOD_NAMES[id] ?? "API key",
      ...(login.authUrl && { url: login.authUrl }),
      ...(login.prompt && { prompt: login.prompt }),
      ...(login.placeholder && { placeholder: login.placeholder }),
      ...(login.validate ? { checked: true } : {}),
      ...(login.emptyFallback !== undefined && { optional: true }),
    };
  }
  return { id, kind: "signin", label: METHOD_NAMES[id] ?? "Sign in" };
}

const storedKey = (id) => ({
  id,
  kind: "store",
  label: "API key",
  ...(KEY_PAGES[id] && { url: KEY_PAGES[id] }),
});

const providers = [];
const byId = new Map();
for (const rule of rules.auth.providers) {
  if (LEFT_OUT.has(rule.id) || rule.disabled) continue;
  const method = methodOf(rule);
  // Another way into the same account, not a provider of its own
  if (rule.storeAs && byId.has(rule.storeAs)) {
    byId.get(rule.storeAs).methods.push(method);
    continue;
  }
  const { id } = rule;
  const methods = [];
  if (method) methods.push(method);
  if (CLOUD[id]) methods.push({ id, kind: "cloud", label: "Set up", help: CLOUD[id] });
  else if (!method || KEY_PAGES[id]) methods.push(storedKey(id));
  const env = ENV[id] ?? rule.env?.vars ?? rules.providers[id]?.envVars ?? [];
  const use = Object.keys(USE).find((kind) => USE[kind].includes(id));
  const row = {
    id,
    name: NAMES[id] ?? rule.connectedName ?? rule.name,
    ...(rule.loginGroup && { group: rule.loginGroup.title }),
    ...(WORDS[id] && { words: WORDS[id] }),
    ...(use && { use }),
    ...(env.length > 0 && { env }),
    ...(ALSO[id] && { also: ALSO[id] }),
    methods,
  };
  providers.push(row);
  byId.set(id, row);
}

// Those most people look for come first, the rest in the order of the engine
const FIRST = [
  "openai-codex",
  "anthropic",
  "openai",
  "google",
  "google-ai-ultra",
  "github-copilot",
  "openrouter",
  "zai",
  "opencode-zen",
  "opencode-go",
  "xai",
  "xai-oauth",
  "deepseek",
  "groq",
  "mistral",
  "moonshot",
  "kimi-code-global",
  "kimi-code",
  "ollama",
  "lm-studio",
];
const rank = ({ id }) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
providers.sort((a, b) => rank(a) - rank(b));

const text = `{\n"providers": [\n${providers.map((p) => `  ${JSON.stringify(p)}`).join(",\n")}\n]\n}\n`;
writeFileSync(new URL("../src/lib/providerCatalog.json", import.meta.url), text);
console.log(`${providers.length} providers`);
