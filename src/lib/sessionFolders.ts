export interface SessionFolder {
  id: string;
  name: string;
  collapsed?: boolean;
}

export interface FolderState {
  folders: SessionFolder[];
  /** Session file path → folder ID. */
  assigned: Record<string, string>;
}

export const EMPTY_FOLDERS: FolderState = { folders: [], assigned: {} };

export function parseFolders(raw: string | null): FolderState {
  try {
    const saved = JSON.parse(raw ?? "{}") as Partial<FolderState> | null;
    const folders = (Array.isArray(saved?.folders) ? saved.folders : []).filter(
      (f) => typeof f?.id === "string" && typeof f?.name === "string"
    );
    const ids = new Set(folders.map((f) => f.id));
    const assigned = Object.fromEntries(
      Object.entries(saved?.assigned ?? {}).filter(([, id]) => ids.has(id))
    );
    return { folders, assigned };
  } catch {
    return EMPTY_FOLDERS;
  }
}

export function addFolder(state: FolderState, id: string, name: string): FolderState {
  return { ...state, folders: [...state.folders, { id, name: name.trim() || "New folder" }] };
}

export function patchFolder(
  state: FolderState,
  id: string,
  patch: Partial<Omit<SessionFolder, "id">>
): FolderState {
  return { ...state, folders: state.folders.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

/** Removes a folder; its sessions go back to the main list. */
export function removeFolder(state: FolderState, id: string): FolderState {
  return {
    folders: state.folders.filter((f) => f.id !== id),
    assigned: Object.fromEntries(Object.entries(state.assigned).filter(([, f]) => f !== id)),
  };
}

/** Moves a session into a folder, or out of any folder with null. */
export function moveSession(
  state: FolderState,
  path: string,
  folderId: string | null
): FolderState {
  const { [path]: _, ...rest } = state.assigned;
  return { ...state, assigned: folderId ? { ...rest, [path]: folderId } : rest };
}

export function groupByFolder<T extends { path: string }>(state: FolderState, sessions: T[]) {
  return {
    folders: state.folders.map((folder) => ({
      folder,
      sessions: sessions.filter((s) => state.assigned[s.path] === folder.id),
    })),
    loose: sessions.filter((s) => !state.assigned[s.path]),
  };
}
