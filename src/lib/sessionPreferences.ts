import { modelSelector, splitSelector } from "./modelPicker";
import { projectKey } from "./projects";
import type { OmpSessionState, PermissionMode, SessionTab } from "../types/omp";

const prefix = "sangi_omp_session_preferences_v1:";
const pathKey = (path: string) => projectKey(path.replace(/^\\\\\?\\/, ""));
const modes: PermissionMode[] = ["ask", "plan", "auto_edits", "yolo"];

export interface SessionPreferences {
  id: string;
  cwd: string;
  permissionMode: PermissionMode;
  model?: string;
  thinking?: string;
}

export function preferencesOf(tab: SessionTab): SessionPreferences | null {
  const { sessionId, sessionFile, model, configuredThinkingLevel, thinkingLevel } = tab.ompState;
  if (tab.connectionStatus !== "ready" || !sessionId || !sessionFile || !tab.cwd) return null;
  return {
    id: sessionId,
    cwd: pathKey(tab.cwd),
    permissionMode: tab.permissionMode,
    model: model?.provider && model.id ? modelSelector(model) : undefined,
    thinking: configuredThinkingLevel || thinkingLevel || undefined,
  };
}

export function rememberPreferences(path: string, prefs: SessionPreferences, storage: Storage) {
  storage.setItem(prefix + pathKey(path), JSON.stringify(prefs));
}

export function forgetPreferences(path: string, storage: Storage) {
  storage.removeItem(prefix + pathKey(path));
}

export function savedPreferences(path: string, id: string, cwd: string, storage: Storage): SessionPreferences | undefined {
  try {
    const saved = JSON.parse(storage.getItem(prefix + pathKey(path)) ?? "null");
    if (!path || !id || !cwd || saved?.id !== id || saved.cwd !== pathKey(cwd) ||
        !modes.includes(saved.permissionMode)) return;
    if (saved.model !== undefined && (typeof saved.model !== "string" || !splitSelector(saved.model))) return;
    if (saved.thinking !== undefined && (typeof saved.thinking !== "string" || !/^[\w-]+$/.test(saved.thinking))) return;
    return saved;
  } catch {
    return;
  }
}

// OMP can restore its own last model from the transcript. Only change it
// when necessary, then set effort against that model's supported levels.
export async function applySelections(
  saved: SessionPreferences,
  path: string,
  send: (request: Record<string, unknown>) => Promise<unknown>,
  current: () => boolean,
  verified: () => void,
) {
  const state = await send({ type: "get_state" }) as OmpSessionState;
  if (!current()) return;
  if (state.sessionId !== saved.id || !state.sessionFile || pathKey(state.sessionFile) !== pathKey(path)) {
    throw new Error("The engine opened a different session.");
  }
  verified();
  const target = saved.model && splitSelector(saved.model);
  const change = target && (!state.model || modelSelector(state.model) !== saved.model);
  if (target && change) {
    await send({ type: "set_model", provider: target.provider, modelId: target.id });
  }
  if (current() && saved.thinking && (change || saved.thinking !== (state.configuredThinkingLevel || state.thinkingLevel))) {
    await send({ type: "set_thinking_level", level: saved.thinking });
  }
}
