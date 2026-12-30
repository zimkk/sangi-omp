import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Search, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { CODE_INPUT } from "../lib/input";
import { preferredModelForProvider, splitSelector } from "../lib/modelPicker";
import { matchesProvider, providerRows, type ProviderRow, type ProviderState, type SignIns } from "../lib/providers";
import { providerSetup, scan } from "../lib/providerScan";
import {
  connectServer,
  disconnectProvider,
  isTauriRuntime,
  readModelsYml,
  saveProviderKey,
  switchProviderOn,
  writeModelsYml,
} from "../lib/tauri";
import type { ProviderScan, ProviderSetup } from "../types/omp";
import { ProviderCard, type ProviderActions } from "./ProviderCard";
import { FIELD, PLAIN_BUTTON, QUIET_BUTTON, SOLID_BUTTON } from "./ProviderButtons";

/** How many of the providers that are not connected are listed at first. */
const FIRST = 12;
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 flex items-baseline gap-2 px-1 text-body font-semibold text-[var(--text-primary)]">
        {title}
        <span className="text-caption font-normal text-[var(--text-muted)] tabular-nums">{count}</span>
      </h3>
      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
        {children}
      </div>
    </section>
  );
}

/** Adds a server that Sangi does not know by itself. */
function OwnServer({ onAdd }: { onAdd: (name: string, url: string, key: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="space-y-2 px-4 py-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setAdding(true);
        setProblem(null);
        try {
          await onAdd(name, url, key);
          setName("");
          setUrl("");
          setKey("");
        } catch (err) {
          setProblem(errorText(err));
        } finally {
          setAdding(false);
        }
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Name of the server"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name"
          {...CODE_INPUT}
          className={`${FIELD} flex-[1_1_110px]`}
        />
        <input
          aria-label="Address of the server"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="http://localhost:8000/v1"
          {...CODE_INPUT}
          className={`${FIELD} flex-[2_1_190px] font-mono`}
        />
        <input
          aria-label="Key of the server"
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Key (optional)"
          className={`${FIELD} flex-[1_1_140px]`}
        />
        <button type="submit" disabled={adding || !name.trim() || !url.trim()} className={SOLID_BUTTON}>
          {adding ? "Connecting" : "Add"}
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-caption leading-relaxed break-words text-[var(--status-red)]">
          {problem}
        </p>
      )}
    </form>
  );
}

function ModelsFile({ setup, onSaved, onClose }: { setup: ProviderSetup; onSaved: () => Promise<void>; onClose: () => void }) {
  const [path, setPath] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    readModelsYml(setup).then(
      ([where, content]) => {
        setPath(where);
        setText(content);
      },
      (err) => setProblem(errorText(err))
    );
  }, [setup]);
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="font-mono text-caption break-all text-[var(--text-muted)]">{path}</div>
      {text !== null && (
        <textarea
          aria-label="models.yml"
          rows={10}
          value={text}
          onChange={(e) => setText(e.target.value)}
          {...CODE_INPUT}
          className={`${FIELD} w-full font-mono text-caption`}
        />
      )}
      {problem && (
        <p role="alert" className="text-caption text-[var(--status-red)]">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={QUIET_BUTTON} onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          disabled={text === null}
          className={SOLID_BUTTON}
          onClick={async () => {
            try {
              await writeModelsYml(setup, text ?? "");
              onClose();
              await onSaved();
            } catch (err) {
              setProblem(errorText(err));
            }
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function AccountsPanel() {
  const {
    activeWorkspace,
    activeTabId,
    connectionStatus,
    settings,
    reconnectOmp,
    restartIdleSessions,
    requestRpc,
    selectModel,
    modelRows,
    recentModelCount,
    setSettingsOpen,
    openSettings,
    importExternalSession,
  } = useApp();

  const [found, setFound] = useState<ProviderScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [signIns, setSignIns] = useState<SignIns>([]);
  const [query, setQuery] = useState("");
  /** The row the user works on. It stays where it is, whatever a scan finds meanwhile. */
  const [open, setOpen] = useState<{ id: string; state: ProviderState } | null>(null);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);
  const runRef = useRef(0);
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    messageRef.current?.scrollIntoView({ block: "nearest" });
  }, [message]);

  const setup = useMemo(
    () => providerSetup(settings, activeWorkspace),
    [settings.ompPath, settings.profile, settings.extraEnvText, activeWorkspace]
  );

  const look = useCallback(
    async (how: "recent" | "again" | "thorough") => {
      const run = ++runRef.current;
      setScanning(true);
      try {
        const result = await scan(setup, how);
        if (run === runRef.current) setFound(result);
        return result;
      } catch (err) {
        if (run === runRef.current) setMessage({ text: errorText(err), failed: true });
        return null;
      } finally {
        if (run === runRef.current) setScanning(false);
      }
    },
    [setup]
  );

  useEffect(() => {
    if (isTauriRuntime()) void look("recent");
    return () => void runRef.current++;
  }, [look]);

  // A session also knows of sign-ins that have no models, such as for searching the web
  useEffect(() => {
    if (connectionStatus !== "ready") return;
    let gone = false;
    requestRpc<{ providers?: SignIns }>(activeTabId, { type: "get_login_providers" }).then(
      (answer) => {
        if (!gone) setSignIns(answer?.providers ?? []);
      },
      () => {}
    );
    return () => {
      gone = true;
    };
  }, [activeTabId, connectionStatus, requestRpc]);

  const rows = useMemo(() => providerRows(found, signIns), [found, signIns]);

  /** Sessions learn of a provider when they start. Those at work are left alone. */
  const changed = useCallback(
    async (says: string, connected?: ProviderRow) => {
      setMessage({ text: says });
      const missing = (result: ProviderScan | null) =>
        connected && !connected.use && !result?.models.some((m) => m.provider === connected.id);
      // Of some, the engine has no models until it has asked them
      let result = await look("again");
      if (missing(result)) result = await look("thorough");
      if (missing(result)) {
        says = `${connected?.name} is signed in, but ${result?.error ? "its models are not there yet" : "it did not give any models. Your account may not include them"}. You do not need to sign in again.`;
      }
      if (result?.error) says = `${says} ${result.error}`;
      if (missing(result) || result?.error) setMessage({ text: says, failed: true });
      const busy = await restartIdleSessions();
      const later =
        busy === 1 ? "The session that is working now" : `The ${busy} sessions that are working now`;
      if (busy > 0) setMessage((was) => ({ ...was, text: `${says} ${later} will notice after a restart.` }));
    },
    [look, restartIdleSessions]
  );

  /** Kept in mind even when the engine has no models of it, so that nobody signs in twice. */
  const connectedNow = async (row: ProviderRow, method: string) => {
    setSignIns((list) => [...list.filter((p) => p.id !== method), { id: method, authenticated: true }]);
    if (found?.switchedOff.includes(row.id)) await switchProviderOn(setup, row.id).catch(() => {});
    await changed(`${row.name} is connected.`, row);
  };

  const actions: ProviderActions = {
    setup,
    use: async (row) => {
      // The engine ranks the models of each provider. The scan only has the first in its list.
      const model = preferredModelForProvider(row.id, modelRows, recentModelCount);
      const target = splitSelector(model ?? "");
      setSettingsOpen(false);
      if (target && connectionStatus === "ready") await selectModel(target.provider, target.id);
      else await reconnectOmp({ model: model ?? row.selector });
    },
    saveKey: async (row, method, key) => {
      await saveProviderKey(setup, method.id, key);
      void connectedNow(row, method.id);
    },
    signedIn: (row, method) => void connectedNow(row, method.id),
    // The engine keeps a sign-in before it ends, so one that was closed early may hold all the same
    signInStopped: (row, method) =>
      void look("again").then((result) => {
        const holds = result?.models.some((m) => m.provider === row.id);
        if (holds && row.models === 0) void connectedNow(row, method.id);
      }),
    switchOn: async (row) => {
      try {
        await switchProviderOn(setup, row.id);
        await changed(`${row.name} is turned on.`);
      } catch (err) {
        setMessage({ text: errorText(err), failed: true });
      }
    },
    disconnect: async (row) => {
      await disconnectProvider(setup, row.id);
      setOpen(null);
      const ways = new Set(row.methods.map((m) => m.id));
      setSignIns((list) => list.filter((p) => !ways.has(p.id)));
      void changed(row.added ? `${row.name} is removed.` : `${row.name} is disconnected.`);
    },
    importChats: (from) => {
      setSettingsOpen(false);
      void importExternalSession(from);
    },
    openEngineSettings: () => openSettings("harness"),
  };

  const searching = query.trim() !== "";
  // The one the user works on stays, or its sign-in would end
  const matching = rows.filter((row) => row.id === open?.id || matchesProvider(row, query));
  const inState = (state: ProviderRow["state"]) => matching.filter((row) => (open?.id === row.id ? open.state : row.state) === state);
  const connected = inState("connected");
  const here = inState("found");
  const others = inState("available");
  const listed = all || searching ? others : others.filter((row, i) => i < FIRST || row.id === open?.id);
  const total = rows.filter((row) => row.state === "connected").length;
  const models = rows.reduce((sum, row) => sum + row.models, 0);

  const cards = (list: ProviderRow[]) =>
    list.map((row) => (
      <ProviderCard
        key={row.id}
        row={row}
        open={open?.id === row.id}
        setOpen={(is) => {
          if (is) setMessage(null);
          setOpen(is ? { id: row.id, state: row.state } : null);
        }}
        actions={actions}
      />
    ));

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div>
            <h3 className="text-body font-semibold text-[var(--text-primary)]">Providers</h3>
            <p aria-live="polite" className="mt-0.5 text-caption text-[var(--text-muted)]">
              {!found
                ? scanning
                  ? "Looking for what you have…"
                  : "Connect the accounts, keys and servers you want to use."
                : `${total} connected · ${models} ${models === 1 ? "model" : "models"} · ${rows.length} supported`}
            </p>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={() => {
              setMessage(null);
              void look("thorough");
            }}
            className={PLAIN_BUTTON}
          >
            <RefreshCw className={`size-3 ${scanning ? "animate-spin" : ""}`} />
            {scanning ? "Scanning" : "Scan again"}
          </button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            aria-label="Search providers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search providers, such as OpenCode, Z.AI or Groq"
            {...CODE_INPUT}
            className={`${FIELD} w-full py-2 pr-9 pl-8.5`}
          />
          {searching && (
            <button
              type="button"
              aria-label="Clear the search"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        {(message || found?.error || found?.engineFound === false) && (
          <p
            ref={messageRef}
            role="status"
            className={`rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 py-2 text-caption leading-relaxed break-words ${
              message && !message.failed ? "text-[var(--text-primary)]" : "text-[var(--status-red)]"
            }`}
          >
            {message?.text ??
              found?.error ??
              "Sangi's engine is not installed yet. Install it in Settings under Engine to connect providers."}
          </p>
        )}
      </div>

      {connected.length > 0 && (
        <Section title="Connected" count={connected.length}>
          {cards(connected)}
        </Section>
      )}
      {here.length > 0 && (
        <Section title="Found on this computer" count={here.length}>
          {cards(here)}
        </Section>
      )}
      {others.length > 0 && (
        <Section title="More providers" count={others.length}>
          {cards(listed)}
          {listed.length < others.length && (
            <button
              type="button"
              onClick={() => setAll(true)}
              className="w-full px-4 py-2.5 text-caption font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              Show all {others.length}
            </button>
          )}
        </Section>
      )}
      {searching && matching.length === 0 && (
        <p className="px-1 text-body text-[var(--text-muted)]">
          No provider goes by “{query.trim()}”. If it offers an API like OpenAI's, add it below as your own server.
        </p>
      )}

      <section aria-label="Your own server">
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2 px-1">
          <div className="min-w-0 flex-[1_1_240px]">
            <h3 className="text-body font-semibold text-[var(--text-primary)]">Your own server</h3>
            <p className="mt-0.5 text-caption leading-relaxed text-[var(--text-muted)]">
              Add any server with an API like OpenAI's. Sangi finds its models by itself.
            </p>
          </div>
          <button type="button" className={QUIET_BUTTON} onClick={() => setEditing(!editing)}>
            Edit models.yml
          </button>
        </div>
        <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
          <OwnServer
            onAdd={async (name, url, key) => {
              const added = await connectServer(setup, name, url, key);
              void changed(
                `${added.provider} is connected with ${added.count} ${added.count === 1 ? "model" : "models"}.`
              );
            }}
          />
          {editing && (
            <ModelsFile
              setup={setup}
              onSaved={() => changed("Your models.yml is saved.")}
              onClose={() => setEditing(false)}
            />
          )}
        </div>
      </section>
    </div>
  );
}
