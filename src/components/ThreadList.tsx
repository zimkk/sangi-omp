import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  ExternalLink,
  Folder,
  FolderCode,
  FolderInput,
  FolderPlus,
  GitBranch,
  Pencil,
  Pin,
  PinOff,
  Search,
  SquarePen,
  Trash2,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatRelativeTime } from "../lib/format";
import { isImeKey, takeKey } from "../lib/input";
import { projectFolder, projectKey, sessionProjects } from "../lib/projects";
import {
  addFolder,
  moveSession,
  parseFolders,
  patchFolder,
  removeFolder,
  type SessionFolder,
} from "../lib/sessionFolders";
import {
  MORE_SESSIONS,
  RECENT_SESSIONS,
  groupSessions,
  liveOrchestrations,
  matchesQuery,
  parseCollapsed,
  recentSessions,
  type ProjectGroup,
} from "../lib/sessionGroups";
import { sessionStage } from "../lib/orchestration";
import { summarize } from "../lib/subagents";
import type { SavedSessionSummary, SessionTab } from "../types/omp";
import { StatusCube, sessionStatus } from "./AgentsPanel";
import { AgentsArrow, SessionAgents } from "./SessionAgents";

const STORAGE_FOLDERS = "sangi_omp_session_folders_v1";
const STORAGE_COLLAPSED = "sangi_omp_sidebar_collapsed_v1";
const DRAG_TYPE = "application/x-sangi-session";
const ICON_BOX =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)]";
const ICON_BUTTON = `${ICON_BOX} hover:text-[var(--text-primary)]`;
const HEADER =
  "group/head flex h-7 items-center rounded-lg pr-1 text-body text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";
const HEADER_BUTTON = "flex h-7 w-full min-w-0 items-center gap-2 pl-2 text-left";
const COUNT = "shrink-0 text-micro text-[var(--text-muted)] tabular-nums";
/** Lines up with the titles, which start after a 16px icon. */
const HINT = "py-1 pr-2 pl-8 text-caption text-[var(--text-muted)]";
const PANEL =
  "mr-1 mb-1 ml-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1";
const PANEL_BUTTON =
  "rounded px-1.5 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";

/** "5m ago" → "5m", to leave the room to the title. */
const shortTime = (ts: number) => formatRelativeTime(ts).replace(/^just | ago$/g, "");

const tabFolder = (tab: SessionTab) => tab.projectRoot ?? projectFolder(tab.cwd);

/** A section's icon, which turns into its arrow while the header is in use. */
function Disclosure({ icon: Icon, open }: { icon: LucideIcon; open: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-muted)]"
    >
      <Icon
        className="h-4 w-4 group-hover/head:hidden group-has-[:focus-visible]/head:hidden"
        strokeWidth={1.5}
      />
      <ChevronRight
        className={`hidden h-3.5 w-3.5 transition-transform group-hover/head:block group-has-[:focus-visible]/head:block ${open ? "rotate-90" : ""}`}
        strokeWidth={1.75}
      />
    </span>
  );
}

function Section({
  label,
  hint,
  icon,
  count,
  open,
  locked,
  strong,
  badge,
  action,
  onToggle,
  children,
}: {
  label: string;
  hint?: string;
  icon: LucideIcon;
  count: number;
  open: boolean;
  /** Stays open, as during a search. */
  locked: boolean;
  /** Closed around the active session. */
  strong?: boolean;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label}>
      <div className={HEADER}>
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            disabled={locked}
            title={hint}
            onClick={onToggle}
            className={HEADER_BUTTON}
          >
            <Disclosure icon={icon} open={open} />
            <span className={`truncate font-medium ${strong ? "text-[var(--text-primary)]" : ""}`}>
              {label}
            </span>
            <span className={COUNT}>{count}</span>
            {badge}
          </button>
        </h2>
        {action}
      </div>
      {open && <div className="space-y-0.5 pt-0.5">{children}</div>}
    </section>
  );
}

function OrchestrationRow({ tab }: { tab: SessionTab }) {
  const { activeTabId, mainView, switchTab } = useApp();
  const status = sessionStatus(tab);
  const active = tab.id === activeTabId && mainView === "chat";
  const total = tab.subagents.length;
  const running = summarize(tab.subagents).running;
  const model = tab.ompState.model;
  const detail = [
    status.label,
    running > 0
      ? `${running} of ${total} agents working`
      : total > 0 && `${total} ${total === 1 ? "agent" : "agents"}`,
    // Attempts at one task share their title
    tab.group && (model?.name ?? model?.id),
    baseName(tabFolder(tab)),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
    <div
      className={`flex items-center rounded-lg pr-1 transition-colors ${
        active
          ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      title={`${tab.title}\n${detail}\n${tab.cwd}`}
      onClick={() => switchTab(tab.id)}
      className="flex min-w-0 flex-1 items-start gap-2 rounded-lg py-1 pl-2 text-left"
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        <StatusCube color={status.color} pulse={status.pulse} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body leading-5">{tab.title}</span>
        <span className="block truncate text-caption text-[var(--text-muted)]">{detail}</span>
      </span>
    </button>
    {total > 0 && <AgentsArrow tab={tab} />}
    </div>
    <SessionAgents tab={tab} />
    </div>
  );
}

/** The session's own button, for when what was opened below it closes. */
const focusRow = (e: React.SyntheticEvent<HTMLElement>) =>
  e.currentTarget.closest("[data-session]")?.querySelector("button")?.focus();

export function ThreadList() {
  const {
    savedSessions,
    pinnedSessions,
    togglePinSession,
    deleteSession,
    resumeSavedSession,
    openNewTab,
    ompState,
    tabs,
  } = useApp();
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = React.useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [state, setState] = useState(() => parseFolders(localStorage.getItem(STORAGE_FOLDERS)));
  const [collapsed, setCollapsed] = useState(() =>
    parseCollapsed(localStorage.getItem(STORAGE_COLLAPSED))
  );
  /** Project key → how many of its sessions to show, once asked for more. */
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  /** What is open below a session. */
  const [panel, setPanel] = useState<{ path: string; kind: "move" | "delete" } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** The session being dragged. Not every WebKit hands on data of a type of its own. */
  const dragged = React.useRef<string | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_FOLDERS, JSON.stringify(state));
  }, [state]);
  useEffect(() => {
    localStorage.setItem(STORAGE_COLLAPSED, JSON.stringify(collapsed));
  }, [collapsed]);

  const folderPaths = useMemo(() => sessionProjects(savedSessions), [savedSessions]);
  // A project whose last session was deleted no longer filters anything
  const only = folderPaths.some((path) => projectKey(path) === projectFilter) ? projectFilter : "";
  const searching = query.trim().length > 0 || only !== "";
  const sessions = useMemo(
    () =>
      savedSessions.filter(
        (s) =>
          (!only || (s.cwd && projectKey(projectFolder(s.cwd)) === only)) &&
          matchesQuery(query, [s.title, s.cwd, s.model])
      ),
    [only, query, savedSessions]
  );
  const groups = useMemo(
    () => groupSessions(sessions, state, pinnedSessions),
    [pinnedSessions, sessions, state]
  );
  const orchestrations = liveOrchestrations(tabs).filter(
    (tab) =>
      (!only || projectKey(tabFolder(tab)) === only) &&
      matchesQuery(query, [tab.title, tab.cwd, tab.ompState.model?.name, tab.ompState.model?.id])
  );

  // A search looks inside closed sections too
  const isOpen = (id: string) => searching || !collapsed.includes(id);
  const toggle = (id: string) =>
    setCollapsed((cur) => (cur.includes(id) ? cur.filter((c) => c !== id) : [...cur, id]));

  const isActive = (sess: SavedSessionSummary) =>
    Boolean(ompState.sessionId) && sess.id === ompState.sessionId;

  const createFolder = (sessionPath?: string) => {
    const id = `folder_${Date.now().toString(36)}`;
    setState((cur) => {
      const next = addFolder(cur, id, "New folder");
      return sessionPath ? moveSession(next, sessionPath, id) : next;
    });
    setRenaming(id);
    setPanel(null);
  };

  const move = (path: string, folderId: string | null) => {
    setState((cur) => moveSession(cur, path, folderId));
    setPanel(null);
  };

  /** Lets a session be dropped on a folder, or on the projects with null. */
  const dropZone = (folderId: string | null) => {
    const key = folderId ?? "loose";
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!dragged.current) return;
        e.preventDefault();
        setDropTarget(key);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget((cur) => (cur === key ? null : cur));
        }
      },
      onDrop: (e: React.DragEvent) => {
        const path = dragged.current;
        // The row moves away with the drop, so its own dragend may never arrive
        dragged.current = null;
        setDropTarget(null);
        if (!path) return;
        e.preventDefault();
        move(path, folderId);
      },
    };
  };

  const renderPanel = (sess: SavedSessionSummary, kind: "move" | "delete") => {
    const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== "Escape") return;
      // Esc must not also stop the running turn
      takeKey(e);
      focusRow(e);
      setPanel(null);
    };
    if (kind === "delete") {
      return (
        <div role="group" aria-label={`Delete ${sess.title}?`} onKeyDown={onKeyDown} className={PANEL}>
          <p className="px-1.5 py-1 text-caption text-[var(--text-secondary)]">
            Delete this session for good?
          </p>
          <div className="flex justify-end gap-1">
            <button
              type="button"
              autoFocus
              onClick={(e) => {
                focusRow(e);
                setPanel(null);
              }}
              className={PANEL_BUTTON}
            >
              Keep it
            </button>
            <button
              type="button"
              onClick={() => {
                setPanel(null);
                void deleteSession(sess.path);
              }}
              className="rounded bg-[var(--status-red-bg)] px-1.5 py-1 text-caption font-medium text-[var(--status-red)]"
            >
              Delete
            </button>
          </div>
        </div>
      );
    }
    const folderId = state.assigned[sess.path] ?? null;
    return (
      <div role="group" aria-label={`Move ${sess.title} to`} onKeyDown={onKeyDown} className={PANEL}>
        {[{ id: null, name: "No folder" }, ...state.folders].map((f) => (
          <button
            key={f.id ?? "none"}
            type="button"
            autoFocus={folderId === f.id}
            aria-pressed={folderId === f.id}
            onClick={() => move(sess.path, f.id)}
            className={`${PANEL_BUTTON} flex w-full items-center justify-between gap-2 text-left`}
          >
            <span className="truncate">{f.name}</span>
            {folderId === f.id && <Check className="h-3 w-3 shrink-0" />}
          </button>
        ))}
        <button
          type="button"
          onClick={() => createFolder(sess.path)}
          className={`${PANEL_BUTTON} flex w-full items-center gap-1.5`}
        >
          <FolderPlus className="h-3 w-3" strokeWidth={1.65} />
          New folder
        </button>
      </div>
    );
  };

  /** Outside its project's section a session says which project it is from. */
  const renderSession = (sess: SavedSessionSummary, place: "project" | "pinned" | "folder") => {
    const active = isActive(sess);
    // Its agents are known while it is open. Under “Active runs” they are shown there.
    const withAgents = tabs.find((t) => t.ompState.sessionId === sess.id && t.subagents.length > 0);
    const live = withAgents && !orchestrations.includes(withAgents) ? withAgents : undefined;
    const isPinned = pinnedSessions.includes(sess.path);
    const project = sess.cwd ? projectFolder(sess.cwd) : null;
    const inWorktree = project !== sess.cwd;
    const open = panel?.path === sess.path ? panel.kind : null;
    const togglePanel = (kind: "move" | "delete") =>
      setPanel(open === kind ? null : { path: sess.path, kind });
    return (
      <div
        key={sess.path}
        data-session
        draggable
        onDragStart={(e) => {
          dragged.current = sess.path;
          e.dataTransfer.setData(DRAG_TYPE, sess.path);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          dragged.current = null;
          setDropTarget(null);
        }}
      >
        <div
          className={`group/row flex items-center rounded-lg pr-1 transition-colors ${
            active
              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          {live && <AgentsArrow tab={live} className="ml-1" />}
          <button
            type="button"
            aria-current={active ? "true" : undefined}
            title={sess.cwd ? `${sess.title}\n${sess.cwd}` : sess.title}
            onClick={() => void resumeSavedSession(sess, false)}
            className={`flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-lg py-1 text-left ${live ? "pl-1" : "pl-2"}`}
          >
            {!live && (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                {isPinned && place === "folder" && (
                  <>
                    <Pin aria-hidden="true" className="h-3 w-3 text-[var(--brand)]" strokeWidth={1.65} />
                    <span className="sr-only">Pinned</span>
                  </>
                )}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body leading-5">{sess.title}</span>
              {place !== "project" && project && (
                <span className="block truncate text-caption text-[var(--text-muted)]">
                  {baseName(project)}
                </span>
              )}
            </span>
            {inWorktree && (
              <span title="In a worktree" className="shrink-0 text-[var(--text-muted)]">
                <GitBranch aria-hidden="true" className="h-3 w-3" strokeWidth={1.65} />
                <span className="sr-only">In a worktree</span>
              </span>
            )}
            <span
              title={new Date(sess.updatedAt).toLocaleString()}
              className="shrink-0 pr-1 text-micro text-[var(--text-muted)] tabular-nums group-hover/row:hidden group-has-[:focus-visible]/row:hidden"
            >
              {shortTime(sess.updatedAt)}
            </span>
          </button>

          <div className="hidden shrink-0 items-center group-hover/row:flex group-has-[:focus-visible]/row:flex">
            <button
              type="button"
              onClick={() => void resumeSavedSession(sess, true)}
              title="Open in new tab"
              aria-label={`Open ${sess.title} in new tab`}
              className={ICON_BUTTON}
            >
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => togglePanel("move")}
              aria-expanded={open === "move"}
              title="Move to folder"
              aria-label={`Move ${sess.title} to folder`}
              className={ICON_BUTTON}
            >
              <FolderInput className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => togglePinSession(sess.path)}
              title={isPinned ? "Unpin" : "Pin"}
              aria-label={`${isPinned ? "Unpin" : "Pin"} ${sess.title}`}
              className={ICON_BUTTON}
            >
              {isPinned ? (
                <PinOff className="h-3.5 w-3.5" strokeWidth={1.5} />
              ) : (
                <Pin className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => togglePanel("delete")}
              aria-expanded={open === "delete"}
              title="Delete"
              aria-label={`Delete ${sess.title}`}
              className={`${ICON_BOX} hover:text-[var(--status-red)]`}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
        {open && renderPanel(sess, open)}
        {live && <SessionAgents tab={live} />}
      </div>
    );
  };

  const renderFolder = (folder: SessionFolder, items: SavedSessionSummary[]) => {
    const open = searching || !folder.collapsed;
    return (
      <section
        key={folder.id}
        aria-label={folder.name}
        {...dropZone(folder.id)}
        className={`rounded-lg transition-colors ${
          dropTarget === folder.id ? "bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]" : ""
        }`}
      >
        {renaming === folder.id ? (
          <div className="flex h-7 items-center px-1">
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
                if (isImeKey(e)) return;
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  takeKey(e);
                  e.currentTarget.value = folder.name;
                  e.currentTarget.blur();
                }
              }}
              className="w-full rounded bg-[var(--bg-input)] px-1.5 py-0.5 text-body text-[var(--text-primary)] ring-1 ring-[var(--border-strong)] outline-none"
            />
          </div>
        ) : (
          <div className={HEADER}>
            <h2 className="min-w-0 flex-1">
              <button
                type="button"
                aria-expanded={open}
                disabled={searching}
                onClick={() =>
                  setState((cur) => patchFolder(cur, folder.id, { collapsed: !folder.collapsed }))
                }
                onDoubleClick={() => setRenaming(folder.id)}
                className={HEADER_BUTTON}
              >
                <Disclosure icon={Folder} open={open} />
                <span
                  className={`truncate font-medium ${!open && items.some(isActive) ? "text-[var(--text-primary)]" : ""}`}
                >
                  {folder.name}
                </span>
                <span className={COUNT}>{items.length}</span>
              </button>
            </h2>
            <div className="hidden shrink-0 items-center group-hover/head:flex group-has-[:focus-visible]/head:flex">
              <button
                type="button"
                title="Rename folder"
                aria-label={`Rename folder ${folder.name}`}
                onClick={() => setRenaming(folder.id)}
                className={ICON_BUTTON}
              >
                <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                title="Remove folder (keeps its sessions)"
                aria-label={`Remove folder ${folder.name}, keeping its sessions`}
                onClick={() => setState((cur) => removeFolder(cur, folder.id))}
                className={ICON_BUTTON}
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}
        {open && (
          <div className="space-y-0.5 pt-0.5">
            {items.length > 0 ? (
              items.map((s) => renderSession(s, "folder"))
            ) : (
              <div className={HINT}>Drag sessions here</div>
            )}
          </div>
        )}
      </section>
    );
  };

  const renderProject = ({ key, path, sessions: all }: ProjectGroup) => {
    const id = `project:${key}`;
    const name = path ? baseName(path) : "No project";
    const open = isOpen(id);
    const limit = searching ? Infinity : (limits[key] ?? RECENT_SESSIONS);
    const shown = recentSessions(all, limit, ompState.sessionId);
    const more = shown.length < all.length;
    return (
      <Section
        key={id}
        label={name}
        hint={path ?? undefined}
        icon={FolderCode}
        count={all.length}
        open={open}
        locked={searching}
        strong={!open && all.some(isActive)}
        onToggle={() => toggle(id)}
        action={
          path && (
            <button
              type="button"
              title={`New session in ${name}`}
              aria-label={`New session in ${name}`}
              onClick={() => void openNewTab(path)}
              className={`${ICON_BUTTON} opacity-0 group-hover/head:opacity-100 group-has-[:focus-visible]/head:opacity-100`}
            >
              <SquarePen className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )
        }
      >
        {shown.map((s) => renderSession(s, "project"))}
        {all.length === 0 && <div className={HINT}>All pinned or in folders</div>}
        {/* One button for both, so that it keeps the keyboard focus */}
        {(more || (!searching && limit > RECENT_SESSIONS && all.length > RECENT_SESSIONS)) && (
          <button
            type="button"
            aria-label={`Show ${more ? "more" : "less"} of ${name}`}
            onClick={() =>
              setLimits((cur) => ({ ...cur, [key]: more ? limit + MORE_SESSIONS : RECENT_SESSIONS }))
            }
            className={`${HINT} w-full rounded-lg text-left transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]`}
          >
            {more ? "Show more" : "Show less"}
          </button>
        )}
      </Section>
    );
  };

  // A search leaves out what has no matches
  const folders = searching ? groups.folders.filter((g) => g.sessions.length > 0) : groups.folders;
  const projects = searching
    ? groups.projects.filter((g) => g.sessions.length > 0)
    : groups.projects;

  return (
    <nav aria-label="Sessions" className="flex min-h-0 flex-1 flex-col">
      {searchOpen && <div className="px-2 pb-1">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            strokeWidth={1.5}
          />
          <input
            type="text"
            autoFocus
            value={query}
            aria-label="Search sessions"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || isImeKey(e)) return;
              takeKey(e);
              setQuery("");
              setSearchOpen(false);
              searchButton.current?.focus();
            }}
            placeholder="Search sessions"
            className="h-8 w-full rounded-lg bg-[var(--bg-surface-hover)] pr-8 pl-8 text-body text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:bg-[var(--bg-subtle)] focus:ring-1 focus:ring-[var(--border-strong)]"
          />
          {query && (
            <button
              type="button"
              title="Clear search"
              aria-label="Clear search"
              onClick={(e) => {
                e.currentTarget.parentElement?.querySelector("input")?.focus();
                setQuery("");
              }}
              className={`${ICON_BUTTON} absolute top-1 right-1`}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>}

      <div className="flex h-7 shrink-0 items-center justify-between gap-2 pr-3 pl-4">
        <select
          aria-label="Show sessions of"
          value={only}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="-ml-1 min-w-0 max-w-[9rem] cursor-pointer truncate rounded-md bg-transparent [field-sizing:content] supports-[field-sizing:content]:max-w-full py-0.5 text-caption font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <option value="">All projects</option>
          {folderPaths.map((path) => (
            <option key={path} value={projectKey(path)}>
              {baseName(path)}
            </option>
          ))}
        </select>
        <span className="flex shrink-0 items-center gap-1">
          <button type="button" ref={searchButton} className={ICON_BUTTON} title="Search sessions"
            aria-label="Find sessions" aria-expanded={searchOpen}
            onClick={() => { setQuery(""); setSearchOpen(!searchOpen); }}>
            <Search className="size-3.5" strokeWidth={1.65} />
          </button>
          <button
            type="button"
            title="New folder"
            aria-label="New folder"
            onClick={() => createFolder()}
            className={ICON_BUTTON}
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pt-1 pb-3">
        {orchestrations.length > 0 && (
          <div className="border-b border-[var(--border-subtle)] pb-1.5">
            <Section
              label="Active runs"
              hint="Plans, agents, and attempts that run, need you, or are ready for review"
              icon={Workflow}
              count={orchestrations.length}
              open={isOpen("orchestrations")}
              locked={searching}
              badge={
                !isOpen("orchestrations") &&
                orchestrations.some((t) => sessionStage(t) === "needs_you") && (
                  <>
                    <StatusCube color="--status-amber" />
                    <span className="sr-only">Needs you</span>
                  </>
                )
              }
              onToggle={() => toggle("orchestrations")}
            >
              {orchestrations.map((tab) => (
                <OrchestrationRow key={tab.id} tab={tab} />
              ))}
            </Section>
          </div>
        )}
        {groups.pinned.length > 0 && (
          <Section
            label="Pinned"
            icon={Pin}
            count={groups.pinned.length}
            open={isOpen("pinned")}
            locked={searching}
            strong={!isOpen("pinned") && groups.pinned.some(isActive)}
            onToggle={() => toggle("pinned")}
          >
            {groups.pinned.map((s) => renderSession(s, "pinned"))}
          </Section>
        )}
        {folders.map((g) => renderFolder(g.folder, g.sessions))}
        <div
          {...dropZone(null)}
          className={`min-h-8 flex-1 space-y-1.5 rounded-lg ${
            dropTarget === "loose" ? "bg-[var(--bg-surface-hover)]" : ""
          }`}
        >
          {projects.map(renderProject)}
          {sessions.length === 0 && (
            <div className="px-2 py-8 text-center text-caption text-[var(--text-muted)]">
              {searching ? "No matching sessions" : "No saved sessions yet"}
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
