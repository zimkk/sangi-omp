import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask } from "@tauri-apps/plugin-dialog";
import { flushSync } from "react-dom";
import type { SessionTab, ImageAttachment } from "../types/omp";
import { ptyIdOf, type Terminals } from "./terminals";
import { isBusy } from "./orchestration";

export interface Workspace {
  tabs: SessionTab[];
  active: string;
  view: "chat" | "board" | "flow";
  terminals: Terminals;
  terminalOpen: boolean;
  prompts: [string, { text: string; images?: ImageAttachment[] }][];
}
type Saved = Workspace & { cursor: number };
type Attachment = {
  snapshot: Saved | null;
  running: [string, string][];
  tails: Record<string, string>;
  folders: Record<string, string>;
  seq: number;
};
type Event = [number, string, any];
export let attachment: Attachment | undefined;
let cursor = 0;
let current: (() => Workspace) | undefined;
let leaving = false;
let polling = false;
const listeners = new Map<string, Set<(value: any) => void>>();
const outstanding = new Set<Promise<unknown>>();

// Serialize per shell so a slow resize or write cannot overtake a close.
const terminalQueues = new Map<string, Promise<unknown>>();
export function host<T = void>(op: string, args: object = {}): Promise<T> {
  const send = () => invoke<T>("workspace", { request: { op, ...args } });
  const id = "ptyId" in args && typeof args.ptyId === "string" ? args.ptyId : null;
  const previous = id ? terminalQueues.get(id) : undefined;
  const result = previous ? previous.then(send, send) : send();
  if (id) terminalQueues.set(id, result);
  if (op !== "read" && op !== "attach") {
    outstanding.add(result);
    const done = () => {
      outstanding.delete(result);
      if (id && terminalQueues.get(id) === result) terminalQueues.delete(id);
    };
    void result.then(done, done);
  }
  return result;
}

export function watchHost<T>(name: string, callback: (value: T) => void) {
  const handlers = listeners.get(name) ?? new Set();
  listeners.set(name, handlers);
  handlers.add(callback);
  if (name === "omp-event") queueMicrotask(() => void poll());
  return () => { handlers.delete(callback); };
}

async function poll() {
  if (polling || !attachment) return;
  polling = true;
  try {
    while (!leaving && listeners.get("omp-event")?.size) {
      const batch = await host<{ events: Event[]; gap: boolean }>("read", { after: cursor });
      if (leaving || !listeners.get("omp-event")?.size) break;
      if (batch.gap) window.dispatchEvent(new Event("sangi-resync"));
      if (!batch.events.length) continue;
      // Commit a whole batch before acknowledging it. Closing cannot occur
      // between advancing the cursor and saving the corresponding UI state.
      flushSync(() => {
        for (const [seq, topic, payload] of batch.events) {
          if (seq <= cursor) continue;
          if (topic !== "pty-data" || seq > attachment!.seq) {
            for (const cb of listeners.get(topic) ?? []) cb(payload);
          }
          cursor = seq;
        }
      });
    }
  } catch (err) {
    window.dispatchEvent(new CustomEvent("sangi-host-error", { detail: String(err) }));
    await new Promise(resolve => setTimeout(resolve, 2000));
  } finally {
    polling = false;
    if (!leaving && listeners.get("omp-event")?.size) void poll();
  }
}

export function trackWorkspace(get: () => Workspace) { current = get; }

export function recoverTerminals(saved: Terminals | undefined, folders: Record<string, string>): Terminals {
  const shells = (saved?.shells ?? []).map(shell => ({
    ...shell, running: Object.prototype.hasOwnProperty.call(folders, ptyIdOf(shell)),
  }));
  for (const [pty, folder] of Object.entries(folders)) {
    if (shells.some(s => ptyIdOf(s) === pty)) continue;
    const match = /^(sangi-term-.+)\.(\d+)$/.exec(pty);
    if (match) shells.push({ id: match[1], folder, label: "Reconnected shell", restarts: Number(match[2]), running: true });
  }
  return { shells, shown: saved?.shown ?? [] };
}

export async function attachWorkspace() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  attachment = await host<Attachment>("attach");
  cursor = attachment.snapshot?.cursor ?? 0;
  await getCurrentWindow().onCloseRequested(async event => {
    event.preventDefault();
    try {
      await leaveWorkspace();
    } catch (err) {
      if (await ask("Could not save the workspace. Close without saving the window state?\n" + String(err),
        { title: "Workspace unavailable", kind: "warning" })) {
        await invoke("app_finish_update", { restart: false });
      }
    }
  });
}
export function needsHost(w: Workspace) {
  return w.terminals.shells.some(s => s.running) || w.prompts.length > 0 ||
    w.tabs.some(t => isBusy(t) || t.queuedPrompts.length || t.connectionStatus === "connecting" ||
      t.entries.some(e => e.kind === "user" && e.awaitingEcho));
}

export async function leaveWorkspace(restart = false, stop = false) {
  if (!attachment || leaving) return;
  if (stop && !(await ask("End all agents, orchestrations and terminal processes and quit Sangi?", {
    title: "Stop all work", kind: "warning", okLabel: "Stop and quit", cancelLabel: "Cancel",
  }))) return;
  if (leaving) return;
  leaving = true;
  try {
    while (outstanding.size) await Promise.allSettled([...outstanding]);
    const w = current?.();
    if (stop || (w && !needsHost(w) && !restart)) {
      await host("stopAll");
    } else if (w) {
      // Stay entirely in worker memory. Never persist chat contents, RPCs,
      // credentials or terminal scrollback in localStorage.
      const tabs = w.tabs.map(t => ({ ...t, rpcLog: [], liveAgent: undefined }));
      await host("detach", { snapshot: { ...w, tabs, cursor } });
    }
    await invoke("app_finish_update", { restart });
  } catch (err) {
    leaving = false;
    void poll();
    throw err;
  }
}
