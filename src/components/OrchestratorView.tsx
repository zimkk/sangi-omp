import React from "react";
import { Plus, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { shortcut } from "../lib/platform";
import { BoardView } from "./BoardView";
import { FlowPicker, FlowView } from "./FlowView";
import { NewOrchestration } from "./NewOrchestration";

/** All sessions at once: by status on the board, or as a live picture in the flow. */
export function OrchestratorView() {
  const { mainView, setMainView, openBoard, openFlow, openNew, reviewing, tabs } = useApp();
  const inReview = mainView === "board" && Boolean(tabs.find((t) => t.id === reviewing)?.review);

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2 whitespace-nowrap @max-[420px]:gap-1 @max-[420px]:px-2">
        <h2 className="mr-2 @max-[560px]:hidden text-lead font-semibold">Orchestrations</h2>
        <div className="inline-flex shrink-0 rounded-xl bg-[var(--bg-rail)] p-1 text-body">
          {(["board", "flow"] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={mainView === view}
              onClick={() => (view === "board" ? openBoard() : mainView !== "flow" && openFlow())}
              className={`rounded-lg px-3 py-1 capitalize transition ${
                mainView === view
                  ? "bg-[var(--bg-elevated)] shadow-sm font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {view}
            </button>
          ))}
        </div>
        {mainView === "flow" && <FlowPicker />}
        <div className="min-w-0 flex-1" />
        {mainView !== "new" && !inReview && (
          <button
            type="button"
            onClick={() => openNew()}
            title="New orchestration"
            aria-label="New orchestration"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1 text-body font-medium ${
              // In the flow the button that counts is Run
              mainView === "board"
                ? "bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="@max-[640px]:hidden">New orchestration</span>
            <span className="@max-[420px]:hidden @min-[641px]:hidden">New</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setMainView("chat")}
          aria-label="Back to chat"
          title={`Back to chat (${shortcut("⌘⇧O")})`}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" strokeWidth={1.65} />
        </button>
      </div>
      {mainView === "flow" ? <FlowView /> : mainView === "new" ? <NewOrchestration /> : <BoardView />}
    </div>
  );
}
