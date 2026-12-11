import React, { useState } from "react";
import { CheckCircle2, RefreshCw, X, XCircle } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { ompDetect } from "../lib/tauri";
import { SangiVoxelLogo } from "./SangiLogo";
import type { OmpDetectResult } from "../types/omp";

export function SettingsModal() {
  const { settings, updateSettings, setSettingsOpen, reconnectOmp, ompDetectInfo } = useApp();

  const [ompPath, setOmpPath] = useState(settings.ompPath);
  const [noLsp, setNoLsp] = useState(settings.noLsp);
  const [profile, setProfile] = useState(settings.profile);
  const [extraEnvText, setExtraEnvText] = useState(settings.extraEnvText);
  const [probe, setProbe] = useState<OmpDetectResult | null>(ompDetectInfo);
  const [probing, setProbing] = useState(false);

  const handleTest = async () => {
    setProbing(true);
    try {
      const res = await ompDetect(ompPath || undefined);
      setProbe(res);
    } finally {
      setProbing(false);
    }
  };

  const handleSave = async () => {
    updateSettings({
      ...settings,
      ompPath: ompPath.trim(),
      noLsp,
      profile: profile.trim(),
      extraEnvText,
    });
    setSettingsOpen(false);
    await reconnectOmp();
  };

  return (
    <div
      onClick={() => setSettingsOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <SangiVoxelLogo className="h-6 w-6 shrink-0" />
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Sangi-omj Settings
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                Configure your local Oh My Pi (omp) harness and runtime.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-[12.5px]">
          <div>
            <label className="mb-1.5 block font-medium text-[var(--text-primary)]">
              omp binary path{" "}
              <span className="font-normal text-[var(--text-muted)]">(leave blank for auto-detect)</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={ompPath}
                onChange={(e) => setOmpPath(e.target.value)}
                placeholder="Auto-detect (~/.local/bin/omp or PATH)"
                className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <button
                type="button"
                onClick={() => void handleTest()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${probing ? "animate-spin" : ""}`} />
                Detect
              </button>
            </div>
            {probe && (
              <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px]">
                {probe.found ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green)]" />
                    <span className="text-[var(--text-secondary)]">
                      {probe.version || "omp"} at {probe.path}
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5 text-[var(--status-red)]" />
                    <span className="text-[var(--status-red)]">{probe.error}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">
                OMP Profile <span className="font-normal text-[var(--text-muted)]">(optional)</span>
              </label>
              <input
                type="text"
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="default"
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={noLsp}
                  onChange={(e) => setNoLsp(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--border-default)]"
                />
                <span>Disable LSP (`--no-lsp`)</span>
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-medium text-[var(--text-primary)]">
              Extra environment variables{" "}
              <span className="font-normal text-[var(--text-muted)]">(KEY=VALUE per line)</span>
            </label>
            <textarea
              rows={3}
              value={extraEnvText}
              onChange={(e) => setExtraEnvText(e.target.value)}
              placeholder={"# Optional overrides if not set in your shell or ~/.omp\n# ANTHROPIC_API_KEY=sk-ant-..."}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
              Keyboard shortcuts
            </div>
            <div className="grid grid-cols-2 gap-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
              <span>⌘K · Command palette</span>
              <span>⌘M · Control center</span>
              <span>⌘T · New parallel tab</span>
              <span>⌘W · Close tab</span>
              <span>⌘N · Clear session</span>
              <span>⇧Tab · Cycle modes</span>
              <span>⌘B · Toggle sidebar</span>
              <span>⌘I · Toggle inspector</span>
              <span>⌘J · Toggle terminal</span>
              <span>Esc · Abort active turn</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="rounded-lg border border-[var(--border-default)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="rounded-lg bg-[var(--accent-bg)] px-4 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            Save & Reconnect
          </button>
        </div>
      </div>
    </div>
  );
}
