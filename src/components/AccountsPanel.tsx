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
  openExternalUrl,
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
import { preferredModelForProvider, splitSelector } from "../lib/modelPicker";
import { antigravityStatus } from "../lib/localTools";
import { addTerminalLinks } from "../lib/terminalLinks";
import { LoginFlowController, type LoginRunState } from "../lib/authFlow";
import type {
  DetectedAgentInfo,
  LocalLlmServerInfo,
  ProvidersStatusResult,
} from "../types/omp";

function EmbeddedLoginTerminal({
  runId,
  provider,
  cwd,
  ompPath,
  theme,
  controller,
  onCompleted,
  onClose,
}: {
  runId: number;
  provider: string;
  cwd: string;
  ompPath?: string;
  theme: "dark" | "light";
  controller: LoginFlowController;
  onCompleted: (succeeded: boolean, exitCode: number | null) => void;
  onClose: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;

  const [exited, setExited] = useState(false);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const ptyId = `sangi-omp-login-${runId}`;

  // Update terminal theme in-place without ever respawning the login process
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme =
        theme === "dark" ? SANGI_TERM_THEME_DARK : SANGI_TERM_THEME_LIGHT;
    }
  }, [theme]);

  // Spawn `omp login` STRICTLY ONCE per explicit `runId`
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
    termRef.current = term;
    // A sign-in belongs in the browser the user is signed in with
    const webLinks = addTerminalLinks(term, {
      open: (url) => void openExternalUrl(url).catch(() => {}),
      hint: () => "Open in your browser",
    });

    let unlisten: (() => void) | undefined;
    let disposed = false;

    if (!isTauriRuntime()) {
      term.writeln("Run inside Tauri desktop app (`bun run tauri:dev`) for interactive sign-in.");
    } else {
      subscribePtyEvents(
        (env) => {
          if (!disposed && env.ptyId === ptyId) {
            term.write(env.data);
          }
        },
        (id, code) => {
          if (!disposed && id === ptyId) {
            const res = controller.completeRun(runId, code);
            if (!res.firstCompletion) return;
            setExited(true);
            setExitCode(code);
            if (res.succeeded) {
              term.writeln(
                "\r\n\x1b[32m✓ Authentication complete — refreshing Sangi models…\x1b[0m"
              );
            } else {
              term.writeln(
                `\r\n\x1b[33mLogin exited with code ${code ?? "?"}. Close or try again.\x1b[0m`
              );
            }
            onCompletedRef.current(res.succeeded, code);
          }
        }
      ).then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        if (!controller.claimSpawn(runId)) {
          return;
        }
        void ptySpawnOmpLogin(
          ptyId,
          cwd || ".",
          provider === "__interactive__" ? undefined : provider,
          ompPath,
          term.cols,
          term.rows
        ).catch((err) => {
          term.writeln(`\x1b[31mFailed to start the sign-in: ${String(err)}\x1b[0m`);
        });
      });

      term.onData((data) => {
        void ptyWrite(ptyId, data);
      });
    }

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        if (isTauriRuntime()) void ptyResize(ptyId, term.cols, term.rows).catch(() => {});
      } catch {
        // ignore
      }
    });
    ro.observe(el);

    return () => {
      disposed = true;
      termRef.current = null;
      ro.disconnect();
      unlisten?.();
      webLinks.dispose();
      term.dispose();
      void ptyKill(ptyId);
    };
    // Intentionally scoped ONLY to `runId` (one explicit user click = at most one spawn)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-lg">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2">
        <div className="flex items-center gap-2 font-mono text-caption text-[var(--text-primary)]">
          <Terminal className="h-3.5 w-3.5" style={{ color: "var(--brand)" }} />
          <span>
            omp login {provider === "__interactive__" ? "(interactive)" : provider}
          </span>
          {exited && (
            <span
              className="rounded px-1.5 py-0.2 text-micro"
              style={{
                backgroundColor:
                  exitCode === 0 || exitCode === null
                    ? "var(--status-green-bg)"
                    : "var(--status-amber-bg)",
                color:
                  exitCode === 0 || exitCode === null
                    ? "var(--status-green)"
                    : "var(--status-amber)",
              }}
            >
              {exitCode === 0 || exitCode === null ? "authenticated" : `exit ${exitCode}`}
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
      <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-1.5 text-caption text-[var(--text-muted)]">
        Complete sign-in in your browser (or paste the callback code here). Tokens stay in Sangi's encrypted vault on this computer.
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
    modelRows,
    recentModelCount,
    setSettingsOpen,
    importExternalSession,
    agentPrograms,
    refreshPrograms,
    setInspectorTab,
    setInspectorOpen,
  } = useApp();
  const antigravity = antigravityStatus(agentPrograms);

  const [detectedAgents, setDetectedAgents] = useState<DetectedAgentInfo[]>([]);
  const [status, setStatus] = useState<ProvidersStatusResult | null>(null);
  const [localServers, setLocalServers] = useState<LocalLlmServerInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [customUrl, setCustomUrl] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [customProviderName, setCustomProviderName] = useState("local-llm");
  const loginControllerRef = useRef<LoginFlowController>(new LoginFlowController());
  const [loginState, setLoginState] = useState<LoginRunState>(() =>
    loginControllerRef.current.getState()
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  // models.yml inline editor
  const [ymlOpen, setYmlOpen] = useState(false);
  const [ymlPath, setYmlPath] = useState("~/.omp/agent/models.yml");
  const [ymlContent, setYmlContent] = useState("");
  const [ymlSaved, setYmlSaved] = useState(false);

  const customUrlRef = useRef(customUrl);
  customUrlRef.current = customUrl;

  const refreshAll = useCallback(async () => {
    setScanning(true);
    try {
      const [agents, st, locals] = await Promise.all([
        detectInstalledAgents(settings.ompPath || undefined),
        getProvidersStatus(settings.ompPath || undefined),
        probeLocalLlms(customUrlRef.current || undefined),
        refreshPrograms(),
      ]);
      setDetectedAgents(agents);
      setStatus(st);
      setLocalServers(locals);
    } finally {
      setScanning(false);
    }
  }, [refreshPrograms, settings.ompPath]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const startOmpLogin = useCallback((provider: string) => {
    setFeedback(null);
    const next = loginControllerRef.current.startLogin(provider);
    setLoginState(next);
  }, []);

  const closeOmpLogin = useCallback(() => {
    const next = loginControllerRef.current.cancel();
    setLoginState(next);
  }, []);

  const handleLoginCompleted = useCallback(
    async (succeeded: boolean, exitCode: number | null) => {
      if (succeeded) {
        setFeedback("Signed in successfully — refreshing model catalog and reconnecting…");
        await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
        await refreshAll();
        await reconnectOmp();
        setLoginState(loginControllerRef.current.reset());
        setFeedback("✓ Account authenticated and connected to Sangi.");
      } else {
        setFeedback(`OAuth login exited (code ${exitCode ?? "?"}). You can retry anytime.`);
      }
    },
    [reconnectOmp, refreshAll, settings.ompPath]
  );

  const handleUseAgent = async (agent: DetectedAgentInfo) => {
    setFeedback(null);
    if (agent.linkedInOmp && agent.defaultSelector) {
      const provider = splitSelector(agent.defaultSelector)?.provider ?? "";
      // omp ranks each provider's models; the detected selector is only the first one listed
      const target = splitSelector(
        preferredModelForProvider(provider, modelRows, recentModelCount) ?? agent.defaultSelector
      );
      if (target) await selectModel(target.provider, target.id);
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
      try {
        const path = await registerLocalProvider({
          providerId: agent.id,
          baseUrl: agent.localBaseUrl,
          apiKey: "local",
          models: agent.localModels,
          contextWindow: 65536,
          maxTokens: 8192,
        });
        setFeedback(
          `Registered ${agent.localModels.length} model(s) from ${agent.name} in ${path}. Reconnecting…`
        );
        await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
        await refreshAll();
        await reconnectOmp({ model: `${agent.id}/${agent.localModels[0]}` });
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    if (agent.ompLoginProvider) {
      startOmpLogin(agent.ompLoginProvider);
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
      setFeedback(`Saved custom local provider in ${path}. Reconnecting…`);
      await refreshAll();
      await reconnectOmp();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const openModelsYmlEditor = async () => {
    try {
      const [p, content] = await readModelsYml();
      setYmlPath(p);
      setYmlContent(content);
      setYmlOpen(true);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const saveModelsYmlEditor = async () => {
    try {
      await writeModelsYml(ymlContent);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
      return;
    }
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
            <div className="text-body font-medium text-[var(--text-primary)]">
              Auto-Detected Agents & Subscriptions
            </div>
            <p className="mt-0.5 text-caption text-[var(--text-muted)]">
              {scanning
                ? "Scanning local CLI installations, OAuth sessions, and localhost LLM engines…"
                : `${readyCount} signed-in or active agent${readyCount === 1 ? "" : "s"} detected · ${status?.totalModels ?? 0} models ready`}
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-caption font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className={`h-3 w-3 ${scanning ? "animate-spin" : ""}`} />
            Rescan
          </button>
          <button
            type="button"
            onClick={() => startOmpLogin("__interactive__")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1.5 text-caption font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <LogIn className="h-3 w-3" />
            All OAuth
          </button>
        </div>
      </div>

      {/* Live interactive OAuth Login PTY Terminal (single-spawn guarded by runId) */}
      {loginState.status === "running" && loginState.provider && (
        <EmbeddedLoginTerminal
          key={loginState.runId}
          runId={loginState.runId}
          provider={loginState.provider}
          cwd={activeWorkspace}
          ompPath={settings.ompPath || undefined}
          theme={theme}
          controller={loginControllerRef.current}
          onCompleted={(succeeded, code) => void handleLoginCompleted(succeeded, code)}
          onClose={closeOmpLogin}
        />
      )}

      {feedback && (
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 py-2 font-mono text-caption text-[var(--text-primary)]">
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
                <span className="text-body font-medium text-[var(--text-primary)]">
                  {agent.name}
                </span>

                {agent.id === "antigravity" ? (
                  antigravity.ready && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-green-bg)] px-2 py-0.5 font-mono text-micro text-[var(--status-green)]">
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      Ready for agents
                    </span>
                  )
                ) : agent.linkedInOmp ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-green-bg)] px-2 py-0.5 font-mono text-micro text-[var(--status-green)]">
                    <CheckCircle2 className="h-2.5 w-2.5" />
                    Active in Sangi ({agent.modelCount})
                  </span>
                ) : agent.signedInLocally ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-micro"
                    style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand)" }}
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    Signed in locally
                  </span>
                ) : agent.installed ? (
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 font-mono text-micro text-[var(--text-secondary)]">
                    Installed
                  </span>
                ) : (
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 font-mono text-micro text-[var(--text-muted)]">
                    Available via OAuth
                  </span>
                )}
              </div>

              <div className="mt-0.5 text-caption text-[var(--text-muted)]">
                {agent.id === "antigravity" ? antigravity.text : agent.statusSummary}
              </div>

              {agent.localModels.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {agent.localModels.slice(0, 4).map((m) => (
                    <span
                      key={m}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-micro text-[var(--text-secondary)]"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Download className="h-3 w-3" />
                  Import
                </button>
              )}

              {agent.id === "antigravity" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setInspectorTab("agents");
                    setInspectorOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-1.5 text-caption font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
                >
                  Open team
                </button>
              ) : (
              <button
                type="button"
                onClick={() => void handleUseAgent(agent)}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-caption font-medium transition ${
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
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Custom Local OpenAI-Compatible Endpoint */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-body font-medium text-[var(--text-primary)]">
            <Cpu className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Custom Local / OpenAI-Compatible Server</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-micro text-[var(--text-muted)]">
            {localServers
              .filter((s) => s.reachable)
              .map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1">
                  <Radio className="h-2.5 w-2.5" style={{ color: "var(--status-green)" }} />
                  {s.name}
                </span>
              ))}
            <button
              type="button"
              onClick={() => void openModelsYmlEditor()}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-micro text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
            >
              Edit models.yml
            </button>
          </div>
        </div>
        <form onSubmit={handleRegisterCustom} className="grid grid-cols-3 gap-2">
          <input
            type="text"
            value={customProviderName}
            onChange={(e) => setCustomProviderName(e.target.value)}
            placeholder="Provider ID (mlx-local)"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
          />
          <input
            type="text"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434/v1"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="qwen2.5-coder:32b"
              className="min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
            />
            <button
              type="submit"
              disabled={!customUrl.trim() || !customModelId.trim()}
              title="Add to Sangi"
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
            <span className="font-mono text-caption text-[var(--text-primary)]">{ymlPath}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void saveModelsYmlEditor()}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-caption font-medium text-[var(--accent-fg)]"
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
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-caption text-[var(--text-primary)] outline-none"
          />
        </div>
      )}
    </div>
  );
}
