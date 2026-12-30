import { leaveWorkspace } from "../lib/workspaceHost";
import { isTauriRuntime } from "../lib/tauri";
import React, { useRef, useState } from "react";
import {
  Bot, ChartNoAxesColumn, ChevronDown, ChevronsUpDown, Command, Ellipsis,
  FileCode, FolderOpen, GitPullRequest, Info, KeyRound, ListChecks, Moon,
  PanelsTopLeft, Power, RotateCw, Settings, SquarePen, Sun, UserRound, Workflow, Blocks,
} from "lucide-react";
import { useApp, type InspectorTab } from "../store/useAppStore";
import { sessionStage } from "../lib/orchestration";
import { shortcut } from "../lib/platform";
import { ThreadList } from "./ThreadList";
import { UpdateNotice } from "./Updates";
import { Avatar } from "./ProfileDialog";
import { MenuItem, PopoverPanel, holds, useDismiss } from "./Popover";

const row = "flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] aria-pressed:bg-[var(--bg-surface-active)] aria-pressed:text-[var(--text-primary)]";
const icon = "size-4 shrink-0";

function SidebarMenu({ label, trigger, children }: {
  label: string;
  trigger: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(box, open, (byKey) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  });
  return (
    <div ref={box} className="relative" onBlur={(event) => {
      // No target is no other place: WebKit gives none for a click on a button
      const to = event.relatedTarget;
      if (to && !holds(event.currentTarget, to)) setOpen(false);
    }}>
      <button type="button" tabIndex={0} ref={button} aria-label={label} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
        }}
        className={row + " aria-expanded:bg-[var(--bg-surface-hover)]"}>
        {trigger}
      </button>
      {open && (
        <PopoverPanel className="w-full p-1">
          <div role="menu" aria-label={label} onKeyDown={(event) => {
            if (event.key === "Home" || event.key === "End") {
              event.preventDefault();
              const items = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
              items[event.key === "Home" ? 0 : items.length - 1]?.focus();
            }
          }} onClick={(event) => {
            if ((event.target as Element).closest("[data-item]")) setOpen(false);
          }}>
            {children}
          </div>
        </PopoverPanel>
      )}
    </div>
  );
}

export function Sidebar({ name, editProfile }: { name: string; editProfile: () => void }) {
  const {
    theme, toggleTheme, openNewTab, openSettings, setInspectorTab, setInspectorOpen,
    inspectorOpen, inspectorTab, gitStatus, mainView, setMainView, tabs,
    addWorkspaceViaDialog, setCommandPaletteOpen, browser,
  } = useApp();
  const inspect = (tab: InspectorTab) => {
    browser.setWide(false);
    setInspectorTab(tab);
    setInspectorOpen(true);
  };
  const waiting = tabs.filter((tab) => sessionStage(tab) === "needs_you").length;
  const changes = inspectorOpen && inspectorTab === "changes";
  return (
    <aside aria-label="Sidebar" className="flex h-full w-full flex-col bg-[var(--bg-rail)] select-none">
      <nav aria-label="Workspace" className="shrink-0 px-2 pt-1 pb-3">
        <div className="mb-2">
          <SidebarMenu label="Sangi workspace" trigger={<>
            <span className="text-[17px] font-semibold tracking-[-0.04em] text-[var(--text-primary)]">Sangi</span>
            <ChevronDown className="-ml-1 size-3.5 text-[var(--text-muted)]" />
          </>}>
            <MenuItem icon={FolderOpen} label="Open project…" onSelect={() => void addWorkspaceViaDialog()} />
            <MenuItem icon={PanelsTopLeft} label="Project settings" onSelect={() => openSettings("project")} />
            <MenuItem icon={Command} label="Commands" onSelect={() => setCommandPaletteOpen(true)} />
          </SidebarMenu>
        </div>
        <button type="button" title={shortcut("⌘T")} onClick={() => void openNewTab()} className={row}>
          <SquarePen className={icon} strokeWidth={1.6} /> New chat
        </button>
        <button type="button" aria-pressed={mainView !== "chat"} onClick={() => setMainView(mainView === "chat" ? "board" : "chat")} className={row}>
          <Workflow className={icon} strokeWidth={1.6} /> Orchestrations
          {waiting > 0 && <span className="ml-auto text-caption text-[var(--status-amber)]" title="Sessions needing attention">{waiting}</span>}
        </button>
        <button type="button" aria-pressed={changes} onClick={() => changes ? setInspectorOpen(false) : inspect("changes")} className={row}>
          <GitPullRequest className={icon} strokeWidth={1.6} /> Changes
          {gitStatus.files.length > 0 && <span className="ml-auto text-caption text-[var(--text-muted)]">{gitStatus.files.length}</span>}
        </button>
        <SidebarMenu label="More" trigger={<><Ellipsis className={icon} /> More</>}>
          <MenuItem label="Files" icon={FileCode} onSelect={() => inspect("files")} />
          <MenuItem label="Plan & artifacts" icon={ListChecks} onSelect={() => inspect("plan")} />
          <MenuItem label="Agents" icon={Bot} onSelect={() => inspect("agents")} />
          <MenuItem label="Session usage" icon={ChartNoAxesColumn} onSelect={() => inspect("session")} />
          <MenuItem label="Tools & workflows" icon={Blocks} onSelect={() => openSettings("tools")} />
        </SidebarMenu>
      </nav>
      <ThreadList />
      <UpdateNotice />
      <div className="shrink-0 px-2 py-2.5">
        <SidebarMenu label="Profile" trigger={<>
          <Avatar name={name} />
          <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]" title={name}>{name || "Profile"}</span>
          <ChevronsUpDown className="size-3.5 text-[var(--text-muted)]" />
        </>}>
          <MenuItem label="Edit profile" icon={UserRound} onSelect={editProfile} />
          <MenuItem label="Accounts & models" icon={KeyRound} onSelect={() => openSettings("accounts")} />
          <MenuItem label={theme === "dark" ? "Light mode" : "Dark mode"} icon={theme === "dark" ? Sun : Moon} onSelect={toggleTheme} />
          <MenuItem label="Settings" icon={Settings} onSelect={() => openSettings("general")} />
          <MenuItem label="About Sangi" icon={Info} onSelect={() => openSettings("about")} />
          {isTauriRuntime() && <>
            <MenuItem label="Restart Sangi" icon={RotateCw} onSelect={() => void leaveWorkspace(true).catch(e => window.alert(String(e)))} />
            <MenuItem label="Stop all and quit" icon={Power} onSelect={() => void leaveWorkspace(false, true).catch(e => window.alert(String(e)))} />
          </>}
        </SidebarMenu>
      </div>
    </aside>
  );
}
