import { useEffect, useRef } from "react";
import { sessionStage, stageAlert, stageToLeave, type Stage } from "../lib/orchestration";
import { notifyUser } from "../lib/tauri";
import { useApp } from "./useAppStore";

/** Tells the user when a session they are not looking at finishes or needs an answer. */
export function useAlerts() {
  const { tabs, activeTabId, mainView, openAgent, settings } = useApp();
  const stages = useRef(new Map<string, Stage>());

  useEffect(() => {
    for (const tab of tabs) {
      const alert = stageAlert(
        stages.current.get(tab.id),
        sessionStage(tab),
        tab.connectionStatus === "error"
      );
      const onScreen =
        document.hasFocus() && (mainView !== "chat" || tab.id === activeTabId);
      if (alert && settings.notifications && !onScreen) {
        // Without the system's permission the board still shows it
        notifyUser(tab.title, alert).catch(() => {});
      }
    }
    stages.current = new Map(tabs.map((t) => [t.id, stageToLeave(t)]));
  }, [activeTabId, mainView, settings.notifications, tabs]);
}
