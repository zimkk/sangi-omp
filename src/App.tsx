import React, { useEffect } from "react";
import { AppProvider, useApp } from "./store/useAppStore";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { MessageStream } from "./components/MessageStream";
import { Composer } from "./components/Composer";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { UpdatesProvider } from "./store/useUpdates";
import { OmpSetupGate } from "./components/OmpSetupGate";

function WorkspaceShell() {
  const {
    sidebarOpen,
    inspectorOpen,
    terminalOpen,
    settingsOpen,
    commandPaletteOpen,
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && <Sidebar />}

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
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
      <OmpSetupGate />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <UpdatesProvider>
        <WorkspaceShell />
      </UpdatesProvider>
    </AppProvider>
  );
}
