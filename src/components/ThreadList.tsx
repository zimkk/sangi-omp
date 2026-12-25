import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  ExternalLink,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  Pin,
  Search,
  Trash2,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatRelativeTime } from "../lib/format";
import { projectFolder, projectKey, sessionProjects } from "../lib/projects";
import {
  addFolder,
  groupByFolder,
  moveSession,
  parseFolders,
  patchFolder,
  removeFolder,
  type SessionFolder,
} from "../lib/sessionFolders";
import type { SavedSessionSummary } from "../types/omp";

const STORAGE_FOLDERS = "sangi_omp_session_folders_v1";
const DRAG_TYPE = "application/x-sangi-session";
const ICON_BUTTON = "rounded-md p-1.5 -my-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]";

export function ThreadList() {
  const {
    savedSessions,
    pinnedSessions,
    togglePinSession,
    deleteSession,
    resumeSavedSession,
    ompState,
  } = useApp();
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [state, setState] = useState(() => parseFolders(localStorage.getItem(STORAGE_FOLDERS)));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_FOLDERS, JSON.stringify(state));
  }, [state]);

  const folderPaths = useMemo(() => sessionProjects(savedSessions), [savedSessions]);
  // A project whose last thread was deleted no longer filters anything
  const only = folderPaths.some((path) => projectKey(path) === projectFilter) ? projectFilter : "";
  const searching = query.trim().length > 0 || only !== "";
  const sessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = savedSessions.filter(
      (s) =>
        (!only || (s.cwd && projectKey(projectFolder(s.cwd)) === only)) &&
        (!q || [s.title, s.cwd, s.model].some((field) => field?.toLowerCase().includes(q)))
    );
    return list.sort(
      (a, b) =>
        Number(pinnedSessions.includes(b.path)) - Number(pinnedSessions.includes(a.path)) ||
        b.updatedAt - a.updatedAt
    );
  }, [only, pinnedSessions, query, savedSessions]);
  const groups = useMemo(() => groupByFolder(state, sessions), [sessions, state]);

  const createFolder = (sessionPath?: string) => {
    const id = `folder_${Date.now().toString(36)}`;
    setState((cur) => {
      const next = addFolder(cur, id, "New folder");
      return sessionPath ? moveSession(next, sessionPath, id) : next;
    });
    setRenaming(id);
    setMoving(null);
  };

  const move = (path: string, folderId: string | null) => {
    setState((cur) => moveSession(cur, path, folderId));
    setMoving(null);
  };

  /** Lets a session be dropped on a folder, or on the loose list with null. */
  const dropZone = (folderId: string | null) => {
    const key = folderId ?? "loose";
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setDropTarget(key);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget((cur) => (cur === key ? null : cur));
        }
      },
      onDrop: (e: React.DragEvent) => {
        const path = e.dataTransfer.getData(DRAG_TYPE);
        setDropTarget(null);
        if (!path) return;
        e.preventDefault();
        move(path, folderId);
      },
    };
  };

  const renderSession = (sess: SavedSessionSummary) => {
    const isActive = Boolean(ompState.sessionId) && sess.id === ompState.sessionId;
    const isPinned = pinnedSessions.includes(sess.path);
    const folderId = state.assigned[sess.path];
    return (
      <div
        key={sess.path}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, sess.path);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => setDropTarget(null)}
        className={`group relative flex flex-col rounded-lg px-2 py-1.5 transition ${
          isActive
            ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void resumeSavedSession(sess, false)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {isPinned && (
              <Pin className="h-2.5 w-2.5 shrink-0" style={{ color: "var(--brand)" }} />
            )}
            <span className="truncate text-body leading-snug">{sess.title}</span>
          </button>

          <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
            <button
              type="button"
              onClick={() => void resumeSavedSession(sess, true)}
              title="Open in new tab"
              className={ICON_BUTTON}
            >
              <ExternalLink className="h-3 w-3" strokeWidth={1.65} />
            </button>
            <button
              type="button"
              onClick={() => setMoving((cur) => (cur === sess.path ? null : sess.path))}
              title="Move to folder"
              className={ICON_BUTTON}
            >
              <FolderInput className="h-3 w-3" strokeWidth={1.65} />
            </button>
            <button
              type="button"
              onClick={() => togglePinSession(sess.path)}
              title={isPinned ? "Unpin" : "Pin"}
              className={ICON_BUTTON}
            >
              <Pin className="h-3 w-3" strokeWidth={1.65} />
            </button>
            <button
              type="button"
              onClick={() => void deleteSession(sess.path)}
              title="Delete"
              className="-my-1 rounded-md p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
            >
              <Trash2 className="h-3 w-3" strokeWidth={1.65} />
            </button>
          </div>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-caption text-[var(--text-muted)]">
          <span className="truncate" title={sess.cwd ?? undefined}>
            {sess.cwd ? baseName(projectFolder(sess.cwd)) : "session"}
          </span>
          <span className="shrink-0 tabular-nums">{formatRelativeTime(sess.updatedAt)}</span>
        </div>

        {moving === sess.path && (
          <div className="mt-1.5 space-y-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1">
            {[{ id: null, name: "No folder" }, ...state.folders].map((f) => (
              <button
                key={f.id ?? "none"}
                type="button"
                onClick={() => move(sess.path, f.id)}
                className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <span className="truncate">{f.name}</span>
                {(folderId ?? null) === f.id && <Check className="h-3 w-3 shrink-0" />}
              </button>
            ))}
            <button
              type="button"
              onClick={() => createFolder(sess.path)}
              className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderPlus className="h-3 w-3" strokeWidth={1.65} />
              New folder
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderFolder = (folder: SessionFolder, items: SavedSessionSummary[]) => {
    // A search looks inside closed folders too
    const open = searching || !folder.collapsed;
    return (
      <div
        key={folder.id}
        {...dropZone(folder.id)}
        className={`rounded-lg transition ${
          dropTarget === folder.id ? "bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]" : ""
        }`}
      >
        <div className="group flex items-center gap-1 rounded-lg px-1.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
          {renaming === folder.id ? (
            <input
              autoFocus
              defaultValue={folder.name}
              aria-label="Folder name"
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name) setState((cur) => patchFolder(cur, folder.id, { name }));
                setRenaming(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.currentTarget.value = folder.name;
                  e.currentTarget.blur();
                }
              }}
              className="w-full rounded bg-[var(--bg-input)] px-1.5 py-0.5 text-body text-[var(--text-primary)] ring-1 ring-[var(--border-strong)] outline-none"
            />
          ) : (
            <>
              <button
                type="button"
                aria-expanded={open}
                onClick={() =>
                  setState((cur) => patchFolder(cur, folder.id, { collapsed: !folder.collapsed }))
                }
                onDoubleClick={() => setRenaming(folder.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <ChevronRight
                  className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-90" : ""}`}
                />
                <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
                <span className="truncate font-medium">{folder.name}</span>
              </button>
              <div className="hidden items-center gap-0.5 group-focus-within:flex group-hover:flex">
                <button
                  type="button"
                  title="Rename folder"
                  onClick={() => setRenaming(folder.id)}
                  className={ICON_BUTTON}
                >
                  <Pencil className="h-3 w-3" strokeWidth={1.65} />
                </button>
                <button
                  type="button"
                  title="Remove folder (keeps its threads)"
                  onClick={() => setState((cur) => removeFolder(cur, folder.id))}
                  className={ICON_BUTTON}
                >
                  <Trash2 className="h-3 w-3" strokeWidth={1.65} />
                </button>
              </div>
              <span className="px-1 text-micro text-[var(--text-muted)] tabular-nums">
                {items.length}
              </span>
            </>
          )}
        </div>
        {open && (
          <div className="ml-3 space-y-0.5 border-l border-[var(--border-subtle)] pl-1">
            {items.length > 0 ? (
              items.map(renderSession)
            ) : (
              <div className="px-2 py-1.5 text-caption text-[var(--text-muted)]">
                Drag threads here
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const folders = searching ? groups.folders.filter((g) => g.sessions.length > 0) : groups.folders;

  return (
    <>
      <div className="px-2.5 pb-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            strokeWidth={1.65}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search threads"
            className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-body text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:bg-[var(--bg-subtle)] focus:ring-1 focus:ring-[var(--border-strong)]"
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2">
        <div className="mb-1 flex items-center justify-between px-2 pt-1">
          <select
            aria-label="Show threads of"
            value={only}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="-ml-1 max-w-[70%] cursor-pointer truncate rounded-md bg-transparent [field-sizing:content] py-0.5 text-caption font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <option value="">All projects</option>
            {folderPaths.map((path) => (
              <option key={path} value={projectKey(path)}>
                {baseName(path)}
              </option>
            ))}
          </select>
          <span className="flex items-center gap-1.5">
            {sessions.length > 0 && (
              <span className="text-micro text-[var(--text-muted)] tabular-nums">
                {sessions.length}
              </span>
            )}
            <button
              type="button"
              title="New folder"
              onClick={() => createFolder()}
              className={ICON_BUTTON}
            >
              <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.65} />
            </button>
          </span>
        </div>

        <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto pb-3">
          {folders.map((g) => renderFolder(g.folder, g.sessions))}
          <div
            {...dropZone(null)}
            className={`min-h-8 flex-1 space-y-0.5 rounded-lg ${
              dropTarget === "loose" ? "bg-[var(--bg-surface-hover)]" : ""
            }`}
          >
            {groups.loose.map(renderSession)}
            {sessions.length === 0 && (
              <div className="px-2 py-8 text-center text-caption text-[var(--text-muted)]">
                {searching ? "No matching threads" : "No saved threads yet"}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
