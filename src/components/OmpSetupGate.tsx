import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, RefreshCw, Settings, Terminal, XCircle } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { isTauriRuntime, ompInstallCli, subscribeOmpInstallLogs } from "../lib/tauri";
import { OmpInstallGuard, resolveOmpSetupGateMode } from "../lib/ompSetup";
import { useCover } from "../lib/covers";
import { WorkingMark } from "./Activity";
import { SangiVoxelLogo } from "./SangiLogo";
import type { OmpInstallLogPayload } from "../types/omp";

export function OmpSetupGate() {
  const { ompDetectInfo, reconnectOmp, openSettings } = useApp();
  const [dismissed, setDismissed] = useState(false);
  const [status, setStatus] = useState<"idle" | "installing" | "installed" | "error">("idle");
  const [logs, setLogs] = useState<OmpInstallLogPayload[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const guardRef = useRef<OmpInstallGuard>(new OmpInstallGuard());
  const logEndRef = useRef<HTMLDivElement>(null);

  const mode = resolveOmpSetupGateMode(ompDetectInfo, isTauriRuntime(), dismissed);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const runInstall = useCallback(
    async (isAuto: boolean, forceUpgrade = false) => {
      const attemptId = isAuto
        ? guardRef.current.beginAutoAttempt()
        : guardRef.current.beginManualRetry();
      if (attemptId === null) return;

      setStatus("installing");
      setErrorMsg(null);
      if (!isAuto) setLogs([]);

      let unlisten: (() => void) | undefined;
      try {
        unlisten = await subscribeOmpInstallLogs((entry) => {
          setLogs((prev) => [...prev.slice(-120), entry]);
        });
        await ompInstallCli(forceUpgrade);
        guardRef.current.markSucceeded(attemptId);
        setStatus("installed");
        // Immediately boot the real `omp --mode rpc-ui` session & dismiss gate
        await reconnectOmp();
        setTimeout(() => setDismissed(true), 900);
      } catch (err) {
        guardRef.current.markFailed(attemptId);
        setStatus("error");
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        unlisten?.();
      }
    },
    [reconnectOmp]
  );

  // When `omp` is missing on a fresh install, auto-install compatible `omp` immediately
  useEffect(() => {
    if (mode === "install_missing") {
      void runInstall(true, false);
    }
  }, [mode, runInstall]);

  const cover = useRef<HTMLDivElement>(null);
  useCover(cover, mode !== "hidden");

  if (mode === "hidden") return null;

  const isUpgrade = mode === "upgrade_recommended";

  return (
    <div
      ref={cover}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/95 p-6 backdrop-blur-md"
    >
      <div
        style={{ boxShadow: "var(--shadow-popover)" }}
        role="dialog" aria-modal="true" aria-labelledby="setup-title"
        className="max-h-full w-full max-w-[540px] overflow-auto rounded-[24px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        <div className="flex flex-col items-center px-6 pt-7 pb-5 text-center">
          <SangiVoxelLogo className="mb-3.5 h-12 w-12" animated working={status === "installing"} />
          <h2 id="setup-title" className="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            {status === "installed"
              ? "Sangi is ready"
              : isUpgrade
                ? "Sangi needs an update"
                : "Setting up Sangi"}
          </h2>
          <p className="mt-1.5 max-w-[420px] text-body leading-relaxed text-[var(--text-secondary)]">
            {status === "installed"
              ? "Everything is in place. Opening your workspace…"
              : isUpgrade
                ? "Its engine is older than this version of Sangi expects. The update takes about a minute."
                : "Getting the engine that runs your sessions. This happens once and takes about a minute."}
          </p>
        </div>

        {/* Live Installer Progress Console */}
        <div className="mx-6 mb-5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)]">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-caption text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="h-3 w-3" style={{ color: "var(--brand)" }} />
              <span>Details</span>
            </span>
            {status === "installing" && (
              <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                <WorkingMark className="h-2.5 w-2.5" />
                installing…
              </span>
            )}
            {status === "installed" && (
              <span className="inline-flex items-center gap-1 text-[var(--status-green)]">
                <CheckCircle2 className="h-3 w-3" />
                verified
              </span>
            )}
            {status === "error" && (
              <span className="inline-flex items-center gap-1 text-[var(--status-red)]">
                <XCircle className="h-3 w-3" />
                failed
              </span>
            )}
          </div>

          <div className="max-h-44 min-h-[104px] overflow-y-auto p-3 font-mono text-caption leading-relaxed">
            {logs.length === 0 ? (
              <div className="text-[var(--text-muted)]">
                {isUpgrade
                  ? "Nothing has run yet."
                  : "Preparing…"}
              </div>
            ) : (
              logs.map((entry, i) => (
                <div
                  key={i}
                  className={
                    entry.stream === "stderr"
                      ? "text-[var(--status-amber)]"
                      : entry.stream === "info"
                        ? "text-[var(--text-secondary)]"
                        : "text-[var(--text-primary)]"
                  }
                >
                  {entry.line}
                </div>
              ))
            )}
            <div ref={logEndRef} />
          </div>
        </div>

        {errorMsg && (
          <div className="mx-6 mb-4 rounded-lg border border-[var(--status-red)]/30 bg-[var(--status-red-bg)] px-3 py-2 text-caption text-[var(--status-red)]">
            {errorMsg}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              setDismissed(true);
              openSettings("harness");
            }}
            className="inline-flex items-center gap-1.5 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3.5 w-3.5" />
            Use an engine of my own
          </button>

          <div className="flex items-center gap-2">
            {(isUpgrade || status === "error") && (
              <button
                type="button"
                onClick={() => setDismissed(true)}
                className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Skip for now
              </button>
            )}

            {isUpgrade && status === "idle" && (
              <button
                type="button"
                onClick={() => void runInstall(false, true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3.5 py-1.5 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Download className="h-3.5 w-3.5" />
                Update Sangi
              </button>
            )}

            {status === "error" && (
              <button
                type="button"
                onClick={() => void runInstall(false, isUpgrade)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3.5 py-1.5 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try again
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
