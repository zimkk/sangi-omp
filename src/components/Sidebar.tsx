import { leaveWorkspace } from "../lib/workspaceHost";
import { isTauriRuntime } from "../lib/tauri";
import React from "react";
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
import { Menu, MenuItem } from "./Popover";

const row = "flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-body font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] aria-pressed:text-[var(--text-primary)]";
/** What fills the middle of the window. An open side panel, which can be there as well, is only hinted at. */
const shown = " aria-pressed:bg-[var(--bg-surface-active)]";
const opened = " aria-pressed:bg-[var(--bg-surface-hover)]";
const icon = "size-4 shrink-0";

function SidebarMenu(props: { label: string; trigger: React.ReactNode; children: React.ReactNode }) {
  return <Menu {...props} className={row + " aria-expanded:bg-[var(--bg-surface-hover)]"} panel="w-full" />;
}

export function Sidebar({ name, editProfile }: { name: string; editProfile: () => void }) {
  const {
    theme, toggleTheme, openNewTab, openSettings, setInspectorTab, setInspectorOpen,
    inspectorOpen, inspectorTab, gitStatus, mainView, toggleOrchestrator, tabs,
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
      <nav aria-label="Workspace" className="flex shrink-0 flex-col gap-0.5 px-2 pt-1 pb-3">
        <div className="mb-1.5">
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
        <button type="button" aria-pressed={mainView !== "chat"} title={shortcut("⌘⇧O")} onClick={toggleOrchestrator} className={row + shown}>
          <Workflow className={icon} strokeWidth={1.6} /> Orchestrations
          {waiting > 0 && <span className="ml-auto text-caption text-[var(--status-amber)]" title="Sessions needing attention">{waiting}</span>}
        </button>
        <button type="button" aria-pressed={changes} onClick={() => changes ? setInspectorOpen(false) : inspect("changes")} className={row + opened}>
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
