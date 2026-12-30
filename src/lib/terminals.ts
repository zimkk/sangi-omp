import { baseName } from "./format";
import { samePath } from "./orchestration";
import { isMod } from "./input";
import { isMacPlatform } from "./platform";

/** One terminal tab. It belongs to the folder it was opened in, whichever session is shown. */
export interface Shell {
  id: string;
  folder: string;
  label: string;
  /** How often it was started again. */
  restarts: number;
  running: boolean;
}

export interface Terminals {
  shells: Shell[];
  /** The tab looked at last in each folder, by the id of its shell. */
  shown: string[];
}

export const NO_TERMINALS: Terminals = { shells: [], shown: [] };

/** Every start has its own, so that what an ended shell still says is not taken for the new one's. */
export const ptyIdOf = (shell: Shell) => `${shell.id}.${shell.restarts}`;

export const shellsIn = (state: Terminals, folder: string) =>
  state.shells.filter((s) => samePath(s.folder, folder));

export function shownIn(state: Terminals, folder: string): Shell | undefined {
  const here = shellsIn(state, folder);
  return here.find((s) => state.shown.includes(s.id)) ?? here[here.length - 1];
}

export function showShell(state: Terminals, id: string): Terminals {
  const shell = state.shells.find((s) => s.id === id);
  if (!shell) return state;
  const here = shellsIn(state, shell.folder).map((s) => s.id);
  return { ...state, shown: [...state.shown.filter((s) => !here.includes(s)), id] };
}

export function addShell(state: Terminals, folder: string, id: string): Terminals {
  const taken = shellsIn(state, folder).map((s) => s.label);
  let n = 1;
  while (taken.includes(`shell ${n}`)) n++;
  const shell: Shell = { id, folder, label: `shell ${n}`, restarts: 0, running: true };
  return showShell({ ...state, shells: [...state.shells, shell] }, id);
}

export function closeShells(state: Terminals, ids: string[]): Terminals {
  return {
    shells: state.shells.filter((s) => !ids.includes(s.id)),
    shown: state.shown.filter((s) => !ids.includes(s)),
  };
}

export const restartShell = (state: Terminals, id: string): Terminals => ({
  ...state,
  shells: state.shells.map((s) =>
    s.id === id ? { ...s, restarts: s.restarts + 1, running: true } : s
  ),
});

export const shellEnded = (state: Terminals, ptyId: string): Terminals => ({
  ...state,
  shells: state.shells.map((s) => (ptyIdOf(s) === ptyId ? { ...s, running: false } : s)),
});

/** What runs where it cannot be seen, such as "2 in web, 1 in api"; empty when nothing does. */
export function runningUnseen(state: Terminals, open: boolean, folder: string): string {
  const unseen = state.shells.filter((s) => s.running && !(open && samePath(s.folder, folder)));
  const folders = unseen.filter((s, i) => unseen.findIndex((o) => samePath(o.folder, s.folder)) === i);
  return folders
    .map(({ folder: f }) => `${unseen.filter((s) => samePath(s.folder, f)).length} in ${baseName(f)}`)
    .join(", ");
}

/** Ctrl+J, or ⌘J on a Mac, where Ctrl+J is the shell's. */
export const isTerminalToggle = (
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">,
  mac = isMacPlatform()
) => isMod(e, mac) && e.key.toLowerCase() === "j";

/** Let the app handle panel shortcuts without stealing Ctrl+B or Ctrl+O from the shell. */
export const isPanelShortcut = (
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  mac = isMacPlatform()
) => isTerminalToggle(e, mac) ||
  (isMod(e, mac) && e.shiftKey && /^[bo]$/i.test(e.key));

/** What a Mac's own Terminal does on these: ⌘K clears the shell and ⌘W closes it. */
export const macShellKey = (
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  mac = isMacPlatform()
): "clear" | "close" | null =>
  !mac || !isMod(e, mac) || e.shiftKey
    ? null
    : ({ k: "clear", w: "close" } as const)[e.key.toLowerCase()] ?? null;
