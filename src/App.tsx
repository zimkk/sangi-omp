import React, { useEffect } from "react";
import { AppProvider, useApp } from "./store/useAppStore";
import { LinkMenu } from "./components/LinkMenu";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { MessageStream } from "./components/MessageStream";
import { AgentChat } from "./components/AgentChat";
import { AgentStrip } from "./components/AgentStrip";
import { Composer } from "./components/Composer";
import { BrowserPane } from "./components/BrowserPane";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { UpdatesProvider } from "./store/useUpdates";
import { LayoutProvider } from "./store/useLayout";
import { ResizablePanel } from "./components/ResizablePanel";
import { OrchestratorView } from "./components/OrchestratorView";
import { useAlerts } from "./store/useAlerts";
import { VoxelWatermark } from "./components/SangiLogo";
import { PROFILE_KEY, readProfile } from "./lib/profile";
import { ProfileDialog } from "./components/ProfileDialog";
import { OmpSetupGate } from "./components/OmpSetupGate";
import { ProjectFolderGate } from "./components/ProjectFolderGate";
import { isMod } from "./lib/input";

function WorkspaceShell() {
  const {
    sidebarOpen,
    setSidebarOpen,
    inspectorOpen,
    mainView,
    terminals,
    settingsOpen,
    commandPaletteOpen,
    startFreshSession,
    activeTab,
    openAgent,
    settings,
    browser,
  } = useApp();
  const [profile, setProfile] = React.useState(() => readProfile(localStorage.getItem(PROFILE_KEY)));
  const [editing, setEditing] = React.useState(() =>
    profile === null && !localStorage.getItem("sangi_omp_active_workspace_v1")
  );
  const agent =
    openAgent?.tabId === activeTab.id
      ? activeTab.subagents.find((a) => a.id === openAgent.agentId)
      : undefined;
  const started = activeTab.entries.length > 0 || activeTab.pendingUiRequests.length > 0;

  // Questions of the agent are answered in the chat, so they bring it back
  const waiting = activeTab.pendingUiRequests.length > 0;
  const { setWide } = browser;
  useEffect(() => {
    if (waiting) setWide(false);
  }, [setWide, waiting]);
  const browserOnly = browser.open && browser.wide && !waiting;

  useAlerts();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isMod(e) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void startFreshSession();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startFreshSession]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-rail)] text-[var(--text-primary)]">
      <TitleBar />
      <LinkMenu />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <ResizablePanel panel="sidebar" onCollapse={() => setSidebarOpen(false)}>
            <Sidebar name={profile ?? ""} editProfile={() => setEditing(true)} />
          </ResizablePanel>
        )}

        <main className="workspace-surface flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div
              className={`min-w-0 flex-1 flex-col overflow-hidden ${browserOnly ? "hidden" : "flex"}`}
            >
              {mainView === "chat" && agent ? (
                <AgentChat key={`${activeTab.id}/${agent.id}`} tab={activeTab} agent={agent} />
              ) : mainView === "chat" ? (
                <div
                  className={`relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto ${started ? "" : "justify-center-safe pb-[8vh]"}`}
                >
                  {!started && (
                    <VoxelWatermark
                      enabled={settings.watermarkEnabled}
                      animated={settings.watermarkAnimated}
                      intensity={settings.watermarkIntensity}
                    />
                  )}
                  <MessageStream key={activeTab.id} started={started} />
                  <AgentStrip />
                  <Composer started={started} />
                </div>
              ) : (
                <OrchestratorView />
              )}
            </div>

            {browser.open && (
              <ResizablePanel panel="browser" fill={browserOnly} onCollapse={() => browser.setOpen(false)}>
                <BrowserPane />
              </ResizablePanel>
            )}

            {inspectorOpen && (
              <ResizablePanel panel="inspector">
                <InspectorDrawer key={activeTab.cwd} />
              </ResizablePanel>
            )}
          </div>

          {/* Hidden, not closed: what runs in the terminals goes on */}
          {(terminals.open || terminals.all.length > 0) && (
            <ResizablePanel panel="terminal" hidden={!terminals.open}>
              <TerminalDrawer />
            </ResizablePanel>
          )}
        </main>
      </div>

      {settingsOpen && <SettingsModal />}
      {commandPaletteOpen && <CommandPalette />}
      {editing && !settingsOpen && !commandPaletteOpen && (
        <ProfileDialog initial={profile} close={(name) => {
          setProfile(name);
          setEditing(false);
        }} />
      )}
      {!editing && !settingsOpen && !commandPaletteOpen && <ProjectFolderGate />}
      {!editing && <OmpSetupGate />}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <UpdatesProvider>
        <LayoutProvider>
          <WorkspaceShell />
        </LayoutProvider>
      </UpdatesProvider>
    </AppProvider>
  );
}
