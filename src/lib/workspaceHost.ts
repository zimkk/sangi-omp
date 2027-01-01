import { checkpointEntries } from "./historyImages";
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
  view: "chat" | "board" | "flow" | "new";
  /** What the board and the flow showed. */
  reviewing?: string | null;
  flowTab?: string | null;
  terminals: Terminals;
  terminalOpen: boolean;
  prompts: [string, { text: string; images?: ImageAttachment[] }][];
}
type Saved = Workspace & { cursor: number };
/** How the error of a request begins that got no answer. */
export const CONNECTION_LOST = "Workspace connection lost";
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
      const batch = await host<{ events: Event[]; gap: boolean; affected?: string[] }>("read", { after: cursor });
      if (leaving || !listeners.get("omp-event")?.size) break;
      if (batch.gap) window.dispatchEvent(new CustomEvent("sangi-resync", { detail: batch.affected }));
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
      saveSoon();
    }
  } catch (err) {
    window.dispatchEvent(new CustomEvent("sangi-host-error", { detail: String(err) }));
    await new Promise(resolve => setTimeout(resolve, 2000));
  } finally {
    polling = false;
    if (!leaving && listeners.get("omp-event")?.size) void poll();
  }
}

export function trackWorkspace(get: () => Workspace) {
  current = get;
  saveSoon();
}

// Stay entirely in worker memory. Never persist chat contents, RPCs,
// credentials or terminal scrollback in localStorage.
const toSave = (t: SessionTab): SessionTab => ({
  ...t, entries: checkpointEntries(t.entries), rpcLog: [], liveAgent: undefined,
});

function sameTab(a: SessionTab | undefined, b: SessionTab) {
  return !!a && Object.keys({ ...a, ...b }).every(key => key === "rpcLog" || key === "liveAgent" ||
    Object.is(a[key as keyof SessionTab], b[key as keyof SessionTab]));
}

/** Finds out what changed since the state the worker has. A tab that did not is sent as its ID. */
export class Checkpoints {
  private tabs = new Map<string, SessionTab>();
  private rest = "";

  /** The next checkpoint, or nothing when the worker has it all. */
  next(w: Workspace, at: number) {
    const tabs = w.tabs.map(t => sameTab(this.tabs.get(t.id), t) ? t.id : toSave(t));
    const rest = JSON.stringify([{ ...w, tabs: w.tabs.map(t => t.id) }, at]);
    if (rest === this.rest && tabs.every(t => typeof t === "string")) return;
    const saved = new Map(w.tabs.map(t => [t.id, t]));
    return {
      request: { snapshot: { ...w, tabs, cursor: at }, busy: needsHost(w), working: w.tabs.some(isBusy) },
      /** Called once the worker has it. */
      done: () => { this.tabs = saved; this.rest = rest; },
    };
  }

  /** The worker may not have what was sent, so everything is sent again. */
  reset() { this.tabs.clear(); this.rest = ""; }
}

const checkpoints = new Checkpoints();
const SAVE_EVERY = 1000;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveDelay = SAVE_EVERY;
let saving = false;
let saveAgain = false;
let failedSaves = 0;
let lastUrgent = "";

/** What must not wait: whether anything goes on, what is asked or waits to be sent, and what a
 *  session may do unasked, which the worker acts on. */
function urgent(w: Workspace) {
  return JSON.stringify([needsHost(w), w.tabs.some(isBusy), w.prompts.map(p => p[0]),
    w.tabs.map(t => [t.id, t.permissionMode, t.pendingUiRequests.map(r => r.id)])]);
}

/** Gives the worker the state of the window from time to time. The system can end Sangi without
 *  asking the window, and the page can crash or be loaded again. */
function saveSoon() {
  // A worker of an older version does not know checkpoints
  if (!attachment || leaving || !current || failedSaves > 2) return;
  const now = urgent(current());
  if (now !== lastUrgent) {
    lastUrgent = now;
    void save();
  } else saveTimer ??= setTimeout(save, saveDelay);
}

async function save() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (saving) { saveAgain = true; return; }
  if (leaving || !current || failedSaves > 2) return;
  const started = performance.now();
  const checkpoint = checkpoints.next(current(), cursor);
  if (!checkpoint) return;
  saving = true;
  try {
    const sent = host("checkpoint", checkpoint.request);
    // Long chats take a while to pass on, which must not slow down the window
    saveDelay = Math.max(SAVE_EVERY, 20 * (performance.now() - started));
    await sent;
    checkpoint.done();
    failedSaves = 0;
  } catch {
    checkpoints.reset();
    failedSaves += 1;
    saveTimer ??= setTimeout(save, 5000);
  } finally {
    saving = false;
  }
  if (saveAgain) {
    saveAgain = false;
    void save();
  }
}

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
      await host("detach", { snapshot: { ...w, tabs: w.tabs.map(toSave), cursor } });
    }
    await invoke("app_finish_update", { restart });
  } catch (err) {
    leaving = false;
    void poll();
    throw err;
  }
}
