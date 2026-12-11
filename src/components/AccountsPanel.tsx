import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  Check,
  CheckCircle2,
  Cpu,
  KeyRound,
  LogIn,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Terminal,
  X,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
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
import type { LocalLlmServerInfo, ProvidersStatusResult } from "../types/omp";

const SUBSCRIPTION_PROVIDERS = [
  {
    id: "anthropic",
    label: "Claude Pro / Max Subscription",
    sub: "Uses your Anthropic Claude account via omp OAuth (no separate API billing)",
    cliArg: "anthropic",
  },
  {
    id: "openai-codex",
    label: "OpenAI Codex / ChatGPT Plus & Pro",
    sub: "Uses your ChatGPT / Codex subscription via omp OAuth",
    cliArg: "openai-codex",
  },
  {
    id: "github-copilot",
    label: "GitHub Copilot",
    sub: "Uses your GitHub Copilot subscription via device OAuth",
    cliArg: "github-copilot",
  },
  {
    id: "google-gemini-cli",
    label: "Google Gemini CLI",
    sub: "Uses your Google account via Gemini CLI OAuth",
    cliArg: "google-gemini-cli",
  },
  {
    id: "google-antigravity",
    label: "Google Antigravity",
    sub: "Uses your Antigravity OAuth session",
    cliArg: "google-antigravity",
  },
];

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
            term.writeln("\r\n\x1b[32m✓ omp login finished — refreshing providers & reconnecting…\x1b[0m");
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
          <Terminal className="h-3.5 w-3.5 text-[var(--status-green)]" />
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
        Complete sign-in in your browser (or paste the callback code directly into this terminal). Credentials stay inside omp's encrypted vault.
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
    setManagementOpen,
    sendPrompt,
  } = useApp();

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
      const [st, locals] = await Promise.all([
        getProvidersStatus(settings.ompPath || undefined),
        probeLocalLlms(customUrl || undefined),
      ]);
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

  const handleRegisterServer = async (srv: LocalLlmServerInfo) => {
    setFeedback(null);
    const models = srv.models.length > 0 ? srv.models : customModelId.trim() ? [customModelId.trim()] : [];
    if (models.length === 0) {
      setFeedback(`No models loaded on ${srv.name}. Start a model first (e.g. \`ollama pull qwen2.5-coder\`) or specify a model ID below.`);
      return;
    }
    try {
      const path = await registerLocalProvider({
        providerId: srv.id,
        baseUrl: srv.baseUrl,
        apiKey: "local",
        models,
        contextWindow: 65536,
        maxTokens: 8192,
      });
      setFeedback(`Registered ${models.length} model(s) from ${srv.name} in ${path}. Reconnecting omp…`);
      await refreshOmpModelsCatalog(settings.ompPath || undefined).catch(() => {});
      await refreshAll();
      await reconnectOmp();
      // Auto-select the first discovered local model
      setTimeout(() => {
        void selectModel(srv.id, models[0]);
      }, 600);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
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

  const connectedMap = new Map(
    (status?.providers ?? []).map((p) => [p.provider.toLowerCase(), p])
  );

  return (
    <div className="space-y-6">
      {/* Header summary */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Connect your <strong>Claude Pro/Max</strong>, <strong>OpenAI Codex / ChatGPT</strong>,{" "}
            <strong>Copilot</strong>, or <strong>Google</strong> subscription directly into{" "}
            <span className="font-mono text-[var(--text-primary)]">omp</span> — or auto-connect local LLMs (Ollama, LM Studio, llama.cpp, vLLM).
          </p>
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
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11.5px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className={`h-3 w-3 ${scanning ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setActiveLoginProvider("__interactive__")}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <LogIn className="h-3 w-3" />
            All Providers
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

      {/* 1. SUBSCRIPTION & OAUTH ACCOUNTS */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <KeyRound className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Subscription Accounts (OAuth via omp)</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
            <span>{status?.totalModels ?? 0} total models ready</span>
            <button
              type="button"
              onClick={() => {
                setManagementOpen(false);
                void sendPrompt("/session pin");
              }}
              className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
            >
              Pin Account
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SUBSCRIPTION_PROVIDERS.map((prov) => {
            const conn = connectedMap.get(prov.id);
            return (
              <div
                key={prov.id}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
                      {prov.label}
                    </span>
                    {conn ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-green-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--status-green)]">
                        <CheckCircle2 className="h-3 w-3" />
                        {conn.modelCount} models
                      </span>
                    ) : (
                      <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        not linked
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">{prov.sub}</p>
                  {conn && conn.sampleModels.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {conn.sampleModels.slice(0, 3).map((m) => (
                        <span
                          key={m}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    omp login {prov.cliArg}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {conn?.defaultSelector && (
                      <button
                        type="button"
                        onClick={() => {
                          const [p, ...rest] = conn.defaultSelector!.split("/");
                          void selectModel(p, rest.join("/"));
                          setManagementOpen(false);
                        }}
                        className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Use
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveLoginProvider(prov.cliArg)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        conn
                          ? "border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          : "bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                      }`}
                    >
                      <LogIn className="h-3 w-3" />
                      {conn ? "Add / Re-auth" : "Sign in"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. LOCAL LLMs (OLLAMA, LM STUDIO, LLAMA.CPP, VLLM) */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <Cpu className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <span>Local LLM Engines (Auto-Detected on Localhost)</span>
          </div>
          <button
            type="button"
            onClick={() => void openModelsYmlEditor()}
            className="font-mono text-[11px] text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
          >
            Edit ~/.omp/agent/models.yml
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {localServers.map((srv) => (
            <div
              key={srv.id}
              className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    <Radio
                      className="h-3.5 w-3.5"
                      style={{
                        color: srv.reachable ? "var(--status-green)" : "var(--text-muted)",
                      }}
                    />
                    {srv.name}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px]"
                    style={{
                      backgroundColor: srv.reachable
                        ? "var(--status-green-bg)"
                        : "var(--bg-subtle)",
                      color: srv.reachable ? "var(--status-green)" : "var(--text-muted)",
                    }}
                  >
                    {srv.reachable ? `${srv.models.length} models` : "offline"}
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                  {srv.baseUrl}
                </div>
                {srv.models.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {srv.models.slice(0, 4).map((m) => (
                      <span
                        key={m}
                        className="rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {srv.reachable && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => void handleRegisterServer(srv)}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    <Plus className="h-3 w-3" />
                    Register in OMP & Use
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Custom Local / OpenAI-Compatible Endpoint Registration */}
        <form
          onSubmit={handleRegisterCustom}
          className="mt-3 space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
        >
          <div className="text-[12px] font-medium text-[var(--text-primary)]">
            Add Custom Local / OpenAI-Compatible Server (vLLM, MLX, Jan, LiteLLM, etc.)
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={customProviderName}
              onChange={(e) => setCustomProviderName(e.target.value)}
              placeholder="Provider ID (e.g. mlx-local)"
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434/v1"
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={customModelId}
              onChange={(e) => setCustomModelId(e.target.value)}
              placeholder="Model IDs (comma-separated)"
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Probe URL
            </button>
            <button
              type="submit"
              disabled={!customUrl.trim() || !customModelId.trim()}
              className="rounded-md bg-[var(--accent-bg)] px-3 py-1 text-[11px] font-medium text-[var(--accent-fg)] disabled:opacity-40"
            >
              Save to models.yml
            </button>
          </div>
        </form>

        {/* Inline models.yml editor */}
        {ymlOpen && (
          <div className="mt-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11.5px] text-[var(--text-primary)]">{ymlPath}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void saveModelsYmlEditor()}
                  className="inline-flex items-center gap-1 rounded bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)]"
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

      {/* 3. DETECTED LOCAL AI CLIs */}
      {status && (
        <div>
          <div className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
            Detected Local CLI Tools on This Machine
          </div>
          <div className="flex flex-wrap gap-2">
            {status.localClis.map((cli) => (
              <div
                key={cli.name}
                title={cli.path || "Not found on PATH"}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor: cli.found ? "var(--status-green)" : "var(--text-muted)",
                  }}
                />
                <span className={cli.found ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>
                  {cli.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
