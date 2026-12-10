import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { RotateCcw, Terminal as TerminalIcon, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  isTauriRuntime,
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  subscribePtyEvents,
} from "../lib/tauri";
import { baseName } from "../lib/format";

const PTY_ID = "sangi-terminal-1";

export function TerminalDrawer() {
  const { activeWorkspace, theme, setTerminalOpen } = useApp();
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [height, setHeight] = useState(240);
  const [restartTick, setRestartTick] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12.5,
      lineHeight: 1.4,
      fontFamily:
        '"Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme:
        theme === "dark"
          ? {
              background: "#000000",
              foreground: "#ededed",
              cursor: "#ffffff",
              selectionBackground: "rgba(255,255,255,0.22)",
              black: "#111111",
              brightBlack: "#666666",
              red: "#e5484d",
              green: "#46a758",
              yellow: "#f5a623",
              blue: "#52a8ff",
              magenta: "#bf7af0",
              cyan: "#38bdf8",
              white: "#ededed",
            }
          : {
              background: "#fafafa",
              foreground: "#171717",
              cursor: "#171717",
              selectionBackground: "rgba(0,0,0,0.14)",
              black: "#171717",
              brightBlack: "#737373",
              red: "#dc2626",
              green: "#16a34a",
              yellow: "#d97706",
              blue: "#0070f3",
              magenta: "#9333ea",
              cyan: "#0284c7",
              white: "#fafafa",
            },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    if (!isTauriRuntime()) {
      term.writeln("\x1b[90mSangi-omj PTY terminal requires the Tauri Rust desktop runtime.\x1b[0m");
    } else {
      subscribePtyEvents(
        (env) => {
          if (!disposed && env.ptyId === PTY_ID) {
            term.write(env.data);
          }
        },
        (id) => {
          if (!disposed && id === PTY_ID) {
            term.writeln("\r\n\x1b[90m[shell exited — click restart to respawn]\x1b[0m");
          }
        }
      ).then((fn) => {
        unlisten = fn;
        if (!disposed) {
          void ptySpawn(PTY_ID, activeWorkspace || ".", term.cols, term.rows).catch((err) => {
            term.writeln(`\x1b[31mFailed to spawn shell: ${String(err)}\x1b[0m`);
          });
        }
      });

      term.onData((data) => {
        void ptyWrite(PTY_ID, data);
      });
    }

    const resizeObserver = new ResizeObserver(() => {
      try {
        fit.fit();
        if (isTauriRuntime()) {
          void ptyResize(PTY_ID, term.cols, term.rows);
        }
      } catch {
        // ignore resize race
      }
    });
    resizeObserver.observe(el);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      unlisten?.();
      term.dispose();
      void ptyKill(PTY_ID);
    };
  }, [activeWorkspace, theme, restartTick]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(540, Math.max(130, startH + (startY - ev.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      style={{ height }}
      className="flex shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
    >
      {/* Drag resize handle */}
      <div
        onMouseDown={startResize}
        className="h-1 cursor-ns-resize transition hover:bg-[var(--border-strong)]"
      />

      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3">
        <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-secondary)]">
          <TerminalIcon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span>Terminal</span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="text-[var(--text-muted)]">
            {activeWorkspace ? baseName(activeWorkspace) : "~"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setRestartTick((n) => n + 1)}
            title="Restart shell"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setTerminalOpen(false)}
            title="Close terminal (⌘J)"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div ref={containerRef} className="min-h-0 flex-1 p-2" />
    </div>
  );
}
