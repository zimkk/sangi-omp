import { attachment } from "../lib/workspaceHost";
import React, { useEffect, useLayoutEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, ChevronDown, Eraser, Plus, RotateCcw, Send, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { useOpenLink } from "../store/useOpenLink";
import { shortcut } from "../lib/platform";
import {
  isTauriRuntime,
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  subscribePtyEvents,
} from "../lib/tauri";
import { baseName } from "../lib/format";
import { addTerminalLinks } from "../lib/terminalLinks";
import { isPanelShortcut, macShellKey, ptyIdOf } from "../lib/terminals";
import { SANGI_TERM_THEME_DARK, SANGI_TERM_THEME_LIGHT } from "../lib/brandThemes";


export { SANGI_TERM_THEME_DARK, SANGI_TERM_THEME_LIGHT };

function SingleTerminalInstance({
  ptyId,
  cwd,
  theme,
  cursorStyle,
  cursorBlink,
  fontSize,
  optionAsMeta,
  showBanner,
  visible,
  onRegisterHandles,
  onClose,
  onEnded,
}: {
  ptyId: string;
  cwd: string;
  theme: "dark" | "light";
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
  fontSize: number;
  optionAsMeta: boolean;
  showBanner: boolean;
  visible: boolean;
  onRegisterHandles: (
    ptyId: string,
    handles: { getText: () => string; clear: () => void } | null
  ) => void;
  onClose: () => void;
  onEnded: (ptyId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const showBannerRef = useRef(showBanner);
  showBannerRef.current = showBanner;
  const onRegisterHandlesRef = useRef(onRegisterHandles);
  onRegisterHandlesRef.current = onRegisterHandles;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const links = useOpenLink();
  const linksRef = useRef(links);
  linksRef.current = links;
  /** Whether it had the keyboard when it was hidden. */
  const hadFocusRef = useRef(false);

  // Apply theme, cursor, and font settings live without killing the running shell
  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term) return;
    term.options.theme = theme === "dark" ? SANGI_TERM_THEME_DARK : SANGI_TERM_THEME_LIGHT;
    // Programs choose their colours for a dark terminal, and white text is lost on a light one
    term.options.minimumContrastRatio = theme === "dark" ? 1 : 4.5;
    term.options.cursorStyle = cursorStyle;
    term.options.cursorBlink = cursorBlink;
    term.options.fontSize = fontSize;
    term.options.macOptionIsMeta = optionAsMeta;
    // Out of sight it has no size: it is fitted when it is shown again
    if (!containerRef.current?.offsetParent) return;
    try {
      fit?.fit();
      if (isTauriRuntime()) {
        void ptyResize(ptyId, term.cols, term.rows).catch(() => {});
      }
    } catch {
      // ignore resize race
    }
  }, [cursorBlink, cursorStyle, fontSize, optionAsMeta, ptyId, theme]);

  useLayoutEffect(() => {
    if (!visible) return;
    if (hadFocusRef.current) termRef.current?.focus();
    return () => {
      hadFocusRef.current = Boolean(containerRef.current?.contains(document.activeElement));
    };
  }, [visible]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink,
      cursorStyle,
      cursorWidth: 2,
      fontSize,
      lineHeight: 1.45,
      letterSpacing: 0.1,
      fontFamily:
        '"Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: theme === "dark" ? SANGI_TERM_THEME_DARK : SANGI_TERM_THEME_LIGHT,
      minimumContrastRatio: theme === "dark" ? 1 : 4.5,
      macOptionIsMeta: optionAsMeta,
      // The only way on a Mac to select text in a program that uses the mouse
      macOptionClickForcesSelection: true,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    if (el.offsetParent) fit.fit();
    // Keep panel shortcuts available while typing in the terminal.
    term.attachCustomKeyEventHandler((e) => {
      const own = macShellKey(e);
      if (!own) return !isPanelShortcut(e);
      if (e.type === "keydown") {
        // Not also the command palette, or the tab of the session
        e.preventDefault();
        e.stopPropagation();
        if (own === "clear") term.clear();
        else onCloseRef.current();
      }
      return false;
    });
    termRef.current = term;
    fitRef.current = fit;
    const webLinks = addTerminalLinks(term, {
      open: (url, at, now) => linksRef.current.openLink(url, at, now ? "now" : "click"),
    });

    onRegisterHandlesRef.current(ptyId, {
      getText: () => {
        const sel = term.getSelection();
        if (sel && sel.trim()) return sel.trim();
        const buf = term.buffer.active;
        const lines: string[] = [];
        const start = Math.max(0, buf.length - 40);
        for (let i = start; i < buf.length; i++) {
          const line = buf.getLine(i)?.translateToString(true) ?? "";
          if (line.trim()) lines.push(line);
        }
        return lines.join("\n");
      },
      clear: () => term.clear(),
    });

    let unlisten: (() => void) | undefined;
    let disposed = false;
    let spawned: Promise<void> | undefined;

    if (!isTauriRuntime()) {
      term.writeln(
        "\x1b[38;2;232;111;74m◆ Terminal\x1b[0m \x1b[90m— launch via `bun run tauri:dev` for live Rust PTY.\x1b[0m"
      );
    } else {
      if (showBannerRef.current) {
        term.writeln(
          `\x1b[38;2;232;111;74m◆ Terminal\x1b[0m \x1b[90m(${baseName(cwd || ".")})\x1b[0m`
        );
      }
      const tail = attachment?.tails[ptyId];
      // Repainting history must not send stale device replies into a live shell.
      let replaying = Boolean(tail);
      if (tail) term.write(tail, () => { replaying = false; });
      subscribePtyEvents(
        (env) => {
          if (!disposed && env.ptyId === ptyId) {
            term.write(env.data);
          }
        },
        (id) => {
          if (!disposed && id === ptyId) {
            term.writeln("\r\n\x1b[90m[shell exited — click restart to respawn]\x1b[0m");
            onEnded(ptyId);
          }
        }
      ).then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        spawned = ptySpawn(ptyId, cwd || ".", term.cols, term.rows).catch((err) => {
          if (disposed) return;
          term.writeln(`\x1b[31mFailed to spawn shell: ${String(err)}\x1b[0m`);
          onEnded(ptyId);
        });
      });

      term.onData((data) => {
        if (!replaying) void ptyWrite(ptyId, data).catch(() => {});
      });
    }

    const resizeObserver = new ResizeObserver(() => {
      // Fitting it to nothing would break up the lines it has
      if (!el.offsetParent) return;
      try {
        fit.fit();
        if (isTauriRuntime()) {
          void ptyResize(ptyId, term.cols, term.rows).catch(() => {});
        }
      } catch {
        // ignore
      }
    });
    resizeObserver.observe(el);

    return () => {
      disposed = true;
      termRef.current = null;
      fitRef.current = null;
      onRegisterHandlesRef.current(ptyId, null);
      resizeObserver.disconnect();
      unlisten?.();
      webLinks.dispose();
      term.dispose();
      void spawned?.then(() => ptyKill(ptyId)).catch(() => {});
    };
    // Unmounted when its tab is closed, or for the next one on restart; hiding only hides it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, ptyId]);

  return (
    <div
      ref={containerRef}
      style={{
        backgroundColor:
          theme === "dark"
            ? SANGI_TERM_THEME_DARK.background
            : SANGI_TERM_THEME_LIGHT.background,
      }}
      className={`h-full w-full px-3 py-2 ${visible ? "block" : "hidden"}`}
    />
  );
}

export function TerminalDrawer() {
  const { terminals, theme, insertIntoComposer, settings } = useApp();
  const { shown } = terminals;
  const handlesRef = useRef<Map<string, { getText: () => string; clear: () => void }>>(
    new Map()
  );

  const registerHandles = React.useCallback(
    (id: string, handles: { getText: () => string; clear: () => void } | null) => {
      if (handles) handlesRef.current.set(id, handles);
      else handlesRef.current.delete(id);
    },
    []
  );

  const handles = () => (shown ? handlesRef.current.get(ptyIdOf(shown)) : undefined);

  const sendOutputToAgent = () => {
    const snippet = handles()?.getText();
    if (!snippet) return;
    insertIntoComposer(
      `\n\`\`\`terminal\n${snippet}\n\`\`\`\nHelp me diagnose this terminal output.`
    );
  };

  const clearActiveTerm = () => handles()?.clear();

  return (
    <div
      role="region" aria-label="Terminal"
      className="flex h-full flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-rail)]"
    >
      {/* Branded Sangi Terminal Chrome */}
      <div className="@container flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-3 select-none">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          <div className="mr-1 flex shrink-0 items-center gap-1.5">
            <Terminal className="size-4 shrink-0 text-[var(--brand)]" />
            <span className="hidden text-body font-medium text-[var(--text-secondary)] @xl:inline">
              Terminal
            </span>
          </div>

          <div className="h-3.5 w-[1px] shrink-0 bg-[var(--border-subtle)]" />

          {terminals.here.map((t) => {
            const active = t.id === shown?.id;
            return (
              <div
                key={t.id}
                className={`group relative flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 font-mono text-caption transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {active && (
                  <span
                    className="pointer-events-none absolute right-2 bottom-0 left-2 h-[1.5px] rounded-full"
                    style={{ backgroundColor: "var(--brand)" }}
                  />
                )}
                <button type="button" aria-pressed={active} onClick={() => terminals.show(t.id)}>
                  {t.label}
                </button>
                <button
                  type="button"
                  onClick={() => terminals.close(t.id)}
                  title="Close, and end what runs in it"
                  aria-label={`Close ${t.label}`}
                  className="opacity-50 hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={terminals.add}
            title="New shell tab"
            className="sticky right-0 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--bg-rail)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" strokeWidth={1.7} />
          </button>

          <span className="ml-1 hidden min-w-0 truncate font-mono text-micro text-[var(--text-muted)] @xl:inline">
            {baseName(terminals.folder) || "~"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={sendOutputToAgent}
            aria-label="Send to Sangi"
            title="Send selected output (or last 40 lines) into Sangi composer"
            className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-micro font-medium transition hover:opacity-90"
            style={{
              backgroundColor: "var(--brand-soft)",
              color: "var(--brand)",
            }}
          >
            <Send className="h-2.5 w-2.5" strokeWidth={1.8} />
            <span className="hidden @md:inline">Send to Sangi</span>
          </button>

          <button
            type="button"
            onClick={clearActiveTerm}
            title="Clear terminal"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Eraser className="h-3 w-3" strokeWidth={1.65} />
          </button>

          <button
            type="button"
            onClick={() => shown && terminals.restart(shown.id)}
            title="Restart active shell"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.65} />
          </button>

          <button
            type="button"
            onClick={() => terminals.setOpen(false)}
            title={`Hide terminal (${shortcut("⌘J")}). What runs in it goes on.`}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        {terminals.all.map((t) => (
          <SingleTerminalInstance
            key={ptyIdOf(t)}
            ptyId={ptyIdOf(t)}
            cwd={t.folder}
            theme={theme}
            cursorStyle={settings.terminalCursorStyle}
            cursorBlink={settings.terminalCursorBlink}
            fontSize={settings.terminalFontSize}
            optionAsMeta={settings.terminalOptionAsMeta}
            showBanner={settings.terminalShowBanner}
            visible={terminals.open && t.id === shown?.id}
            onRegisterHandles={registerHandles}
            onClose={() => terminals.close(t.id)}
            onEnded={terminals.ended}
          />
        ))}
      </div>
    </div>
  );
}
