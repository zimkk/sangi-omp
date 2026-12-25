import React, { useState } from "react";
import { Plus, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { shortcut } from "../lib/platform";
import { BoardView } from "./BoardView";
import { FlowView } from "./FlowView";
import { NewTaskForm } from "./NewTaskForm";

/** All sessions at once: by status on the board, or as a live picture in the flow. */
export function OrchestratorView() {
  const { mainView, setMainView } = useApp();
  const [adding, setAdding] = useState(false);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] p-0.5 text-body">
          {(["board", "flow"] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={mainView === view}
              onClick={() => setMainView(view)}
              className={`rounded-md px-3 py-1 capitalize transition ${
                mainView === view
                  ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {view}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {mainView === "board" && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            New task
          </button>
        )}
        <button
          type="button"
          onClick={() => setMainView("chat")}
          title={`Back to chat (${shortcut("⌘⇧O")})`}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" strokeWidth={1.65} />
        </button>
      </div>
      {mainView === "flow" ? (
        <FlowView />
      ) : (
        <>
          {adding && <NewTaskForm onClose={() => setAdding(false)} />}
          <BoardView />
        </>
      )}
    </div>
  );
}
