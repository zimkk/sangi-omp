import { useEffect, useRef } from "react";
import { hasStopped, sessionStage, stageAlert, stageToLeave, type Stage } from "../lib/orchestration";
import { notifyUser } from "../lib/tauri";
import { designerKeys, useDesignerProject } from "../components/FlowView";
import { getKept } from "../lib/kept";
import { projectKey } from "../lib/projects";
import { useApp } from "./useAppStore";

/** Tells the user when a session they are not looking at finishes or needs an answer. */
export function useAlerts() {
  const { tabs, activeTabId, mainView, reviewing, flowTab, settings } = useApp();
  const designs = projectKey(useDesignerProject());
  const stages = useRef(new Map<string, Stage>());

  useEffect(() => {
    // A closed session is no longer the one on screen
    const reviewed = tabs.find((t) => t.id === reviewing && t.review)?.id;
    const flow = tabs.find((t) => t.id === flowTab)?.id;
    const chatting = getKept(designerKeys(designs).chat) && !getKept(designerKeys(designs).step);
    for (const tab of tabs) {
      const alert = stageAlert(
        stages.current.get(tab.id),
        sessionStage(tab),
        hasStopped(tab)
      );
      const onScreen =
        document.hasFocus() &&
        (mainView === "chat"
          ? tab.id === activeTabId
          : mainView === "board"
            ? !reviewed || tab.id === reviewed
            : mainView === "flow" &&
              // The designer shows the chat that writes its plan
              (flow ? tab.id === flow : Boolean(chatting) && tab.planFor === designs));
      if (alert && settings.notifications && !onScreen) {
        // Without the system's permission the board still shows it
        notifyUser(tab.title, alert).catch(() => {});
      }
    }
    stages.current = new Map(tabs.map((t) => [t.id, stageToLeave(t)]));
  }, [activeTabId, designs, flowTab, mainView, reviewing, settings.notifications, tabs]);
}
