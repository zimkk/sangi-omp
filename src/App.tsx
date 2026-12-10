import React, { useEffect } from "react";
import { AppProvider, useApp } from "./store/useAppStore";
import { TitleBar } from "./components/TitleBar";
import { TabBar } from "./components/TabBar";
import { Sidebar } from "./components/Sidebar";
import { MessageStream } from "./components/MessageStream";
import { Composer } from "./components/Composer";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { ManagementHub } from "./components/ManagementHub";

function WorkspaceShell() {
  const {
    sidebarOpen,
    inspectorOpen,
    terminalOpen,
    settingsOpen,
    commandPaletteOpen,
    managementOpen,
    startFreshSession,
  } = useApp();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void startFreshSession();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startFreshSession]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TitleBar />
      <TabBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && <Sidebar />}

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <MessageStream />
              <Composer />
            </div>

            {inspectorOpen && <InspectorDrawer />}
          </div>

          {terminalOpen && <TerminalDrawer />}
        </main>
      </div>

      {settingsOpen && <SettingsModal />}
      {commandPaletteOpen && <CommandPalette />}
      {managementOpen && <ManagementHub />}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <WorkspaceShell />
    </AppProvider>
  );
}
