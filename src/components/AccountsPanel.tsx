import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  Check,
  CheckCircle2,
  Cpu,
  Download,
  LogIn,
  Plus,
  Radar,
  Radio,
  RefreshCw,
  Save,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  detectInstalledAgents,
  getProvidersStatus,
  isTauriRuntime,
  probeLocalLlms,
  ptyKill,
  ptyResize,
  ptySpawnOmpLogin,
  ptyWrite,
  readModelsYml,
  refreshOmpModelsCatalog,
  registerLocalProvider,
  subscribePtyEvents,
  writeModelsYml,
} from "../lib/tauri";
import {
  SANGI_TERM_THEME_DARK,
  SANGI_TERM_THEME_LIGHT,
} from "./TerminalDrawer";
import type {
  DetectedAgentInfo,
  LocalLlmServerInfo,
  ProvidersStatusResult,
} from "../types/omp";

const LOGIN_PTY_ID = "sangi-omp-login-pty";

function EmbeddedLoginTerminal({
  provider,
  cwd,
  ompPath,
  theme,
  onDone,
  onClose,
}: {
  provider: string;
  cwd: string;
  ompPath?: string;
  theme: "dark" | "light";
  onDone: () => void;
  onClose: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [exited, setExited] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      fontSize: 12,
      lineHeight: 1.45,
      fontFamily:
        '"Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: theme === "dark" ? SANGI_TERM_THEME_DARK : SANGI_TERM_THEME_LIGHT,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();
    term.focus();

    let unlisten: (() => void) | undefined;
    let disposed = false;

    if (!isTauriRuntime()) {
      term.writeln("Run inside Tauri desktop app (`bun run tauri:dev`) for interactive omp login.");
    } else {
      subscribePtyEvents(
        (env) => {
          if (!disposed && env.ptyId === LOGIN_PTY_ID) {
            term.write(env.data);
          }
        },
        (id) => {
          if (!disposed && id === LOGIN_PTY_ID) {
            setExited(true);
            term.writeln(
              "\r\n\x1b[32m✓ omp login finished — refreshing agents & reconnecting…\x1b[0m"
            );
            onDone();
          }
        }
      ).then((fn) => {
        unlisten = fn;
        if (!disposed) {
          void ptySpawnOmpLogin(
            LOGIN_PTY_ID,
            cwd || ".",
            provider === "__interactive__" ? undefined : provider,
            ompPath,
            term.cols,
            term.rows
          ).catch((err) => {
            term.writeln(`\x1b[31mFailed to start omp login: ${String(err)}\x1b[0m`);
          });
        }
      });

      term.onData((data) => {
        void ptyWrite(LOGIN_PTY_ID, data);
      });
    }

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        if (isTauriRuntime()) void ptyResize(LOGIN_PTY_ID, term.cols, term.rows);
      } catch {
        // ignore
      }
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      unlisten?.();
      term.dispose();
      void ptyKill(LOGIN_PTY_ID);
    };
  }, [cwd, ompPath, onDone, provider, theme]);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-lg">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2">
        <div className="flex items-center gap-2 font-mono text-[11.5px] text-[var(--text-primary)]">
          <Terminal className="h-3.5 w-3.5" style={{ color: "var(--brand)" }} />
          <span>
            omp login {provider === "__interactive__" ? "(interactive)" : provider}
          </span>
          {exited && (
            <span className="rounded bg-[var(--status-green-bg)] px-1.5 py-0.2 text-[10px] text-[var(--status-green)]">
              done
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div ref={hostRef} className="h-56 w-full p-2" />
      <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)]">
        Complete sign-in in your browser (or paste the callback code here). Tokens stay in omp's encrypted credential vault.
      </div>
    </div>
  );
}

export function AccountsPanel() {
  const {
    activeWorkspace,
    settings,
    theme,
    reconnectOmp,
    selectModel,
    setSettingsOpen,
    sendPrompt,
    importExternalSession,
  } = useApp();

  const [detectedAgents, setDetectedAgents] = useState<DetectedAgentInfo[]>([]);
  const [status, setStatus] = useState<ProvidersStatusResult | null>(null);
  const [localServers, setLocalServers] = useState<LocalLlmServerInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [customUrl, setCustomUrl] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [customProviderName, setCustomProviderName] = useState("local-llm");
  const [activeLoginProvider, setActiveLoginProvider] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // models.yml inline editor
  const [ymlOpen, setYmlOpen] = useState(false);
  const [ymlPath, setYmlPath] = useState("~/.omp/agent/models.yml");
  const [ymlContent, setYmlContent] = useState("");
  const [ymlSaved, setYmlSaved] = useState(false);

  const refreshAll = useCallback(async () => {
    setScanning(true);
    try {
      const [agents, st, locals] = await Promise.all([
        detectInstalledAgents(settings.ompPath || undefined),
        getProvidersStatus(settings.ompPath || undefined),
        probeLocalLlms(customUrl || undefined),
      ]);
      setDetectedAgents(agents);
      setStatus(st);
      setLocalServers(locals);
    } finally {
      setScanning(false);
    }
  }, [customUrl, settings.ompPath]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleLoginDone = useCallback(async () => {
    await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
    await refreshAll();
    await reconnectOmp();
  }, [reconnectOmp, refreshAll, settings.ompPath]);

  const handleUseAgent = async (agent: DetectedAgentInfo) => {
    setFeedback(null);
    if (agent.linkedInOmp && agent.defaultSelector) {
      const [p, ...rest] = agent.defaultSelector.split("/");
      await selectModel(p, rest.join("/"));
      setSettingsOpen(false);
      return;
    }

    if (agent.kind === "local_llm" && agent.localBaseUrl) {
      if (agent.localModels.length === 0) {
        setFeedback(
          `${agent.name} is installed, but no models are currently served on ${agent.localBaseUrl}. Start it and pull a model first.`
        );
        return;
      }
      const path = await registerLocalProvider({
        providerId: agent.id,
        baseUrl: agent.localBaseUrl,
        apiKey: "local",
        models: agent.localModels,
        contextWindow: 65536,
        maxTokens: 8192,
      });
      setFeedback(`Registered ${agent.localModels.length} model(s) from ${agent.name} in ${path}. Reconnecting omp…`);
      await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
      await refreshAll();
      await reconnectOmp();
      setTimeout(() => {
        void selectModel(agent.id, agent.localModels[0]);
      }, 600);
      return;
    }

    if (agent.ompLoginProvider) {
      setActiveLoginProvider(agent.ompLoginProvider);
    }
  };

  const handleRegisterCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customUrl.trim() || !customModelId.trim()) return;
    setFeedback(null);
    try {
      const cleanBase = customUrl.trim().endsWith("/v1")
        ? customUrl.trim()
        : `${customUrl.trim().replace(/\/+$/, "")}/v1`;
      const path = await registerLocalProvider({
        providerId: customProviderName.trim() || "local-llm",
        baseUrl: cleanBase,
        apiKey: "local",
        models: customModelId
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        contextWindow: 65536,
        maxTokens: 8192,
      });
      setFeedback(`Saved custom local provider in ${path}. Reconnecting omp…`);
      await refreshAll();
      await reconnectOmp();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const openModelsYmlEditor = async () => {
    const [p, content] = await readModelsYml();
    setYmlPath(p);
    setYmlContent(content);
    setYmlOpen(true);
  };

  const saveModelsYmlEditor = async () => {
    await writeModelsYml(ymlContent);
    setYmlSaved(true);
    setTimeout(() => setYmlSaved(false), 1600);
    await refreshAll();
    await reconnectOmp();
  };

  const readyCount = detectedAgents.filter((a) => a.linkedInOmp || a.signedInLocally).length;

  return (
    <div className="space-y-5">
      {/* Live Auto-Discovery Header */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
        <div className="flex items-start gap-3">
          <div
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand)" }}
          >
            <Radar className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} strokeWidth={1.75} />
          </div>
          <div>
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              Auto-Detected Agents & Subscriptions
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              {scanning
                ? "Scanning local CLI installations, OAuth sessions, and localhost LLM engines…"
                : `${readyCount} signed-in or active agent${readyCount === 1 ? "" : "s"} detected · ${status?.totalModels ?? 0} models ready in omp`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={async () => {
              setScanning(true);
              await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
              await refreshAll();
              await reconnectOmp();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className={`h-3 w-3 ${scanning ? "animate-spin" : ""}`} />
            Rescan
          </button>
          <button
            type="button"
            onClick={() => setActiveLoginProvider("__interactive__")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <LogIn className="h-3 w-3" />
            All OAuth
          </button>
        </div>
      </div>

      {/* Live interactive OAuth Login PTY Terminal */}
      {activeLoginProvider && (
        <EmbeddedLoginTerminal
          provider={activeLoginProvider}
          cwd={activeWorkspace}
          ompPath={settings.ompPath || undefined}
          theme={theme}
          onDone={() => void handleLoginDone()}
          onClose={() => setActiveLoginProvider(null)}
        />
      )}

      {feedback && (
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 py-2 font-mono text-[11.5px] text-[var(--text-primary)]">
          {feedback}
        </div>
      )}

      {/* Auto-Detected Agent Cards */}
      <div className="space-y-2">
        {detectedAgents.map((agent) => (
          <div
            key={agent.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3 transition hover:border-[var(--border-default)]"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  {agent.name}
                </span>

                {agent.linkedInOmp ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-green-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--status-green)]">
                    <CheckCircle2 className="h-2.5 w-2.5" />
                    Active in Sangi ({agent.modelCount})
                  </span>
                ) : agent.signedInLocally ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]"
                    style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand)" }}
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    Signed in locally
                  </span>
                ) : agent.installed ? (
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                    Installed
                  </span>
                ) : (
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    Available via OAuth
                  </span>
                )}
              </div>

              <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                {agent.statusSummary}
              </div>

              {agent.localModels.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {agent.localModels.slice(0, 4).map((m) => (
                    <span
                      key={m}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {agent.importSource && agent.signedInLocally && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    void importExternalSession(agent.importSource!);
                  }}
                  title={`Import ${agent.name} chat history`}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Download className="h-3 w-3" />
                  Import
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleUseAgent(agent)}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11.5px] font-medium transition ${
                  agent.linkedInOmp
                    ? "border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                    : "bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                }`}
              >
                {agent.linkedInOmp
                  ? "Use Now"
                  : agent.signedInLocally
                    ? "Use with Sangi"
                    : agent.kind === "local_llm"
                      ? "Register Local"
                      : "Sign in"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Quick OMP Account Utilities */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <span className="text-[11.5px] text-[var(--text-muted)]">
          Multi-account & provider utilities
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: "Usage & Limits", cmd: "/usage show" },
            { label: "Pin Account", cmd: "/session pin" },
            { label: "Model Presets", cmd: "/modelpreset list" },
          ].map((item) => (
            <button
              key={item.cmd}
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                void sendPrompt(item.cmd);
              }}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void openModelsYmlEditor()}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
          >
            Edit models.yml
          </button>
        </div>
      </div>

      {/* Custom Local OpenAI-Compatible Endpoint */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-primary)]">
            <Cpu className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Custom Local / OpenAI-Compatible Server</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
            {localServers.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1">
                <Radio
                  className="h-2.5 w-2.5"
                  style={{ color: s.reachable ? "var(--status-green)" : "var(--text-muted)" }}
                />
                {s.name}
              </span>
            ))}
          </div>
        </div>
        <form onSubmit={handleRegisterCustom} className="grid grid-cols-3 gap-2">
          <input
            type="text"
            value={customProviderName}
            onChange={(e) => setCustomProviderName(e.target.value)}
            placeholder="Provider ID (mlx-local)"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
          />
          <input
            type="text"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434/v1"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="qwen2.5-coder:32b"
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
            />
            <button
              type="submit"
              disabled={!customUrl.trim() || !customModelId.trim()}
              title="Add to ~/.omp/agent/models.yml"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--accent-bg)] px-2.5 text-[var(--accent-fg)] disabled:opacity-35"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </div>

      {/* Inline ~/.omp/agent/models.yml Editor */}
      {ymlOpen && (
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11.5px] text-[var(--text-primary)]">{ymlPath}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void saveModelsYmlEditor()}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)]"
              >
                {ymlSaved ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
                {ymlSaved ? "Saved" : "Save & Reload"}
              </button>
              <button
                type="button"
                onClick={() => setYmlOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <textarea
            rows={8}
            value={ymlContent}
            onChange={(e) => setYmlContent(e.target.value)}
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
          />
        </div>
      )}
    </div>
  );
}
