import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Search, Settings2, Star } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { formatContextWindow } from "../lib/format";
import { isImeKey } from "../lib/input";
import { buildPickerGroups, type PickerModel } from "../lib/modelPicker";

/** The model list that opens from the composer. */
export function ModelPicker({ onClose }: { onClose: () => void }) {
  const {
    modelRows,
    recentModelCount,
    availableModels,
    ompState,
    connectionStatus,
    switchingModel,
    selectModel,
    settings,
    updateSettings,
    openSettings,
  } = useApp();

  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(
    () => buildPickerGroups(modelRows, recentModelCount, availableModels, ompState.model, query),
    [modelRows, recentModelCount, availableModels, ompState.model, query]
  );
  const flat = useMemo(() => groups.flatMap((g) => g.models), [groups]);
  const [selected, setSelected] = useState(() => Math.max(0, flat.findIndex((m) => m.current)));
  const active = Math.min(selected, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, flat]);

  const pick = (model: PickerModel | undefined) => {
    if (!model) return;
    void selectModel(model.provider, model.id);
    onClose();
  };

  const toggleDefault = (selector: string) =>
    updateSettings({
      ...settings,
      defaultModel: settings.defaultModel === selector ? "" : selector,
    });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKey(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (flat.length > 0) setSelected((active + step + flat.length) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(flat[active]);
    }
  };

  let index = -1;

  return (
    <div onKeyDown={handleKeyDown}>
      <div className="relative border-b border-[var(--border-subtle)] p-2">
        <Search
          className="pointer-events-none absolute top-1/2 left-4.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
          strokeWidth={1.65}
        />
        <input
          type="text"
          autoFocus
          aria-label="Search models" aria-controls="model-options"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          placeholder="Search models or providers…"
          className="w-full rounded-xl bg-[var(--bg-surface-hover)] py-2.5 pr-2.5 pl-8 text-body text-[var(--text-primary)] outline-none sangi-quiet-focus"
        />
      </div>

      <div ref={listRef} id="model-options" role="listbox" aria-label="Models" className="max-h-[min(20rem,calc(var(--popover-max,30rem)-6rem))] overflow-y-auto p-1.5">
        {flat.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
            {query.trim()
              ? `No models match “${query.trim()}”`
              : connectionStatus === "connecting"
                ? "Loading models…"
                : connectionStatus === "ready"
                  ? "No models yet. Sign in to an account to add some."
                  : "Sangi is not connected"}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.key} role="group" aria-label={group.label} className="mb-1.5 last:mb-0">
            <div className="px-2 py-1 text-micro font-medium text-[var(--text-muted)]">
              {group.label}
              {group.models.some((m) => m.provider === "antigravity-cli") && group.key !== "recent" && (
                <span className="block font-normal">Google only allows these for agents, not for the lead.</span>
              )}
            </div>
            {group.models.map((m) => {
              index += 1;
              const i = index;
              const isDefault = settings.defaultModel === m.selector;
              return (
                <div
                  key={m.selector}
                  data-index={i}
                  role="option"
                  aria-selected={m.current}
                  onMouseMove={() => i !== active && setSelected(i)}
                  className={`group/model flex items-center rounded-lg text-body transition ${
                    i === active ? "bg-[var(--bg-surface-hover)]" : ""
                  } ${
                    m.current
                      ? "font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    title={m.selector}
                    onClick={() => pick(m)}
                    className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 text-left"
                  >
                    <span className="flex w-3.5 shrink-0 justify-center">
                      {switchingModel === m.selector ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        m.current && <Check className="h-3 w-3" strokeWidth={2} />
                      )}
                    </span>
                    <span className="min-w-16 truncate">{m.name}</span>
                    {m.detail && (
                      <span className="truncate font-mono text-micro font-normal text-[var(--text-muted)]">
                        {m.detail}
                      </span>
                    )}
                    {m.roles.slice(0, 2).map((role) => (
                      <span
                        key={role}
                        title={`Sangi uses this model for the ${role} role`}
                        className="shrink-0 rounded border border-[var(--border-subtle)] px-1 text-micro font-normal text-[var(--text-muted)]"
                      >
                        {role}
                      </span>
                    ))}
                    {m.roles.length > 2 && (
                      <span
                        title={`Also: ${m.roles.slice(2).join(", ")}`}
                        className="shrink-0 text-micro font-normal text-[var(--text-muted)]"
                      >
                        +{m.roles.length - 2}
                      </span>
                    )}
                    {m.contextWindow ? (
                      <span
                        title="Context window"
                        className="ml-auto shrink-0 font-mono text-micro font-normal text-[var(--text-muted)]"
                      >
                        {formatContextWindow(m.contextWindow)}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={isDefault}
                    aria-label={`Use ${m.name} for new sessions`}
                    title={
                      isDefault
                        ? "New sessions start on this model. Click to clear."
                        : "Start new sessions on this model"
                    }
                    onClick={() => toggleDefault(m.selector)}
                    className={`mx-1 shrink-0 rounded p-1 hover:text-[var(--text-primary)] ${
                      isDefault
                        ? "text-[var(--brand)]"
                        : `text-[var(--text-muted)] ${i === active ? "" : "opacity-0"}`
                    }`}
                  >
                    <Star className={`h-3 w-3 ${isDefault ? "fill-current" : ""}`} strokeWidth={1.7} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => {
          onClose();
          openSettings("accounts");
        }}
        className="flex w-full items-center gap-2 border-t border-[var(--border-subtle)] px-4 py-2 text-left text-caption text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
      >
        <Settings2 className="h-3 w-3" strokeWidth={1.7} />
        Manage accounts & models
      </button>
    </div>
  );
}
