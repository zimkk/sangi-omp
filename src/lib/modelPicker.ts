import type { ModelInfo, ModelPickerRow } from "../types/omp";

export interface PickerModel {
  selector: string;
  provider: string;
  id: string;
  name: string;
  /** Shown next to the name when another model of the same provider has the same name. */
  detail?: string;
  roles: string[];
  contextWindow?: number;
  current: boolean;
}

export interface PickerGroup {
  key: string;
  label: string;
  models: PickerModel[];
}

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Claude (Anthropic)",
  "openai-codex": "ChatGPT / Codex",
  openai: "OpenAI",
  "google-ai-ultra": "Google AI Ultra",
  google: "Google Gemini",
  "antigravity-cli": "Antigravity CLI",
  "github-copilot": "GitHub Copilot",
  openrouter: "OpenRouter",
  "ollama-local": "Ollama",
  "lmstudio-local": "LM Studio",
  "llamacpp-local": "llama.cpp",
  "vllm-local": "vLLM / LocalAI",
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

export function modelSelector(model: { provider: string; id: string }): string {
  return `${model.provider}/${model.id}`;
}

/** Splits "provider/model". Model IDs may contain slashes themselves (OpenRouter, Ollama). */
export function splitSelector(selector: string): { provider: string; id: string } | null {
  const slash = selector.indexOf("/");
  if (slash <= 0 || slash === selector.length - 1) return null;
  return { provider: selector.slice(0, slash), id: selector.slice(slash + 1) };
}

/** Every search word must appear somewhere in the name, ID, or provider, in any order. */
export function matchesModelQuery(
  model: { name?: string; id: string; provider: string },
  query: string
): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack =
    `${model.name ?? ""} ${modelSelector(model)} ${providerLabel(model.provider)}`.toLowerCase();
  return words.every((w) => haystack.includes(w));
}

/**
 * Groups models for the picker. omp's own `get_model_picker` rows set the order (recent
 * models first, then its ranking); `get_available_models` adds the context windows, and is
 * the whole source on omp versions without the picker command.
 */
export function buildPickerGroups(
  rows: ModelPickerRow[],
  recentCount: number,
  available: ModelInfo[],
  current: { provider: string; id: string } | null | undefined,
  query = ""
): PickerGroup[] {
  const info = new Map(available.map((m) => [modelSelector(m), m]));
  const source: Array<{ provider: string; id: string; name?: string; roles?: ModelPickerRow["roles"] }> =
    rows.length > 0 ? rows : available;

  const nameCounts = new Map<string, number>();
  for (const m of source) {
    const key = `${m.provider}\n${m.name || m.id}`;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }

  const currentSelector = current ? modelSelector(current) : null;
  const searching = query.trim().length > 0;
  const groups = new Map<string, PickerGroup>();

  source.forEach((m, idx) => {
    if (!matchesModelQuery(m, query)) return;
    const recent = !searching && rows.length > 0 && idx < recentCount;
    const key = recent ? "recent" : m.provider;
    const name = m.name || m.id;
    const ambiguous = (nameCounts.get(`${m.provider}\n${name}`) ?? 0) > 1;
    const group = groups.get(key) ?? {
      key,
      label: recent ? "Recent" : providerLabel(m.provider),
      models: [],
    };
    group.models.push({
      selector: modelSelector(m),
      provider: m.provider,
      id: m.id,
      name,
      detail: ambiguous ? m.id : undefined,
      roles: (m.roles ?? []).map((r) => r.label || r.role),
      contextWindow: info.get(modelSelector(m))?.contextWindow,
      current: modelSelector(m) === currentSelector,
    });
    groups.set(key, group);
  });

  return Array.from(groups.values());
}

/** The model to start on when the user picks a provider rather than a model. */
export function preferredModelForProvider(
  provider: string,
  rows: ModelPickerRow[],
  recentCount: number
): string | null {
  const ranked = rows.slice(recentCount).find((r) => r.provider === provider);
  const any = ranked ?? rows.find((r) => r.provider === provider);
  return any ? modelSelector(any) : null;
}
