import { attachment, recoverTerminals } from "../lib/workspaceHost";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ptyKill } from "../lib/tauri";
import {
  addShell,
  closeShells,
  NO_TERMINALS,
  ptyIdOf,
  restartShell,
  runningUnseen,
  shellEnded,
  shellsIn,
  showShell,
  shownIn,
} from "../lib/terminals";

/**
 * The terminals of every folder. They outlive the drawer and the session on screen, and end when
 * their tab closes, the shell restarts, their folder is removed or the user stops all work.
 */
export function useTerminals(folder: string) {
  const [open, setOpen] = useState(attachment?.snapshot?.terminalOpen ?? false);
  const [state, setState] = useState(() => attachment ? recoverTerminals(attachment.snapshot?.terminals, attachment.folders) : NO_TERMINALS);
  const stateRef = useRef(state);
  stateRef.current = state;

  const add = useCallback(
    () => {
      // At the very first start the session has no folder yet
      if (folder) setState((s) => addShell(s, folder, `sangi-term-${crypto.randomUUID()}`));
    },
    [folder]
  );

  const here = shellsIn(state, folder);
  const empty = here.length === 0;
  useEffect(() => {
    if (open && empty) add();
  }, [add, empty, open]);

  const close = useCallback((id: string) => {
    const shell = stateRef.current.shells.find((s) => s.id === id);
    // Without a terminal left the drawer goes too, or it would start the next one
    if (shell && shellsIn(stateRef.current, shell.folder).length === 1) setOpen(false);
    setState((s) => closeShells(s, [id]));
  }, []);

  /** Ends what runs in a folder. Done once it has ended, so that the folder can be deleted. */
  const closeFolder = useCallback(async (path: string) => {
    const shells = shellsIn(stateRef.current, path);
    await Promise.all(shells.map((s) => ptyKill(ptyIdOf(s))));
    setState((s) => closeShells(s, shells.map((shell) => shell.id)));
  }, []);

  const show = useCallback((id: string) => setState((s) => showShell(s, id)), []);
  const restart = useCallback((id: string) => setState((s) => restartShell(s, id)), []);
  const ended = useCallback((ptyId: string) => setState((s) => shellEnded(s, ptyId)), []);

  return useMemo(
    () => ({
      open,
      setOpen,
      folder,
      state,
      all: state.shells,
      here: shellsIn(state, folder),
      shown: shownIn(state, folder),
      unseen: runningUnseen(state, open, folder),
      add,
      close,
      closeFolder,
      show,
      restart,
      ended,
    }),
    [add, close, closeFolder, ended, folder, open, restart, show, state]
  );
}

export type TerminalsStore = ReturnType<typeof useTerminals>;
