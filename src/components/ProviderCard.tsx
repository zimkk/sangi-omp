import React, { useState } from "react";
import { ChevronDown, ExternalLink, Eye, EyeOff, Loader2 } from "lucide-react";
import { CODE_INPUT } from "../lib/input";
import { keyProblem, type ProviderMethod, type ProviderRow } from "../lib/providers";
import { openExternalUrl } from "../lib/tauri";
import type { ProviderSetup } from "../types/omp";
import { ProviderSignIn } from "./ProviderSignIn";
import { FIELD, PLAIN_BUTTON, QUIET_BUTTON, SOLID_BUTTON } from "./ProviderButtons";

/** What the screen does for a row. Each one that fails says why in its error. */
export interface ProviderActions {
  setup: ProviderSetup;
  use: (row: ProviderRow) => Promise<void>;
  saveKey: (row: ProviderRow, method: ProviderMethod, key: string) => Promise<void>;
  signedIn: (row: ProviderRow, method: ProviderMethod) => void;
  signInStopped: (row: ProviderRow, method: ProviderMethod) => void;
  switchOn: (row: ProviderRow) => Promise<void>;
  disconnect: (row: ProviderRow) => Promise<void>;
  importChats: (from: "claude" | "codex") => void;
  openEngineSettings: () => void;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function KeyForm({
  row,
  method,
  onSave,
  onCancel,
}: {
  row: ProviderRow;
  method: ProviderMethod;
  onSave: (key: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = !key.trim() && !method.optional;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || missing) return;
    const wrong = keyProblem(key);
    setProblem(wrong);
    if (wrong) return;
    setSaving(true);
    try {
      await onSave(key.trim());
    } catch (err) {
      setProblem(errorText(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void save(e)} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_220px]">
          <input
            autoFocus
            type={shown ? "text" : "password"}
            autoComplete="off"
            {...CODE_INPUT}
            aria-label={`Key for ${row.name}`}
            aria-invalid={Boolean(problem)}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={method.optional ? "Key, if your server asks for one" : (method.placeholder ?? "Paste your key")}
            className={`${FIELD} w-full pr-9 font-mono`}
          />
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={shown ? "Hide the key" : "Show the key"}
            className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </button>
        </div>
        <button type="submit" disabled={saving || missing} className={SOLID_BUTTON}>
          {saving && <Loader2 className="size-3 animate-spin" />}
          {saving ? (method.checked ? "Checking" : "Saving") : "Save"}
        </button>
        <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
          Cancel
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-caption leading-relaxed break-words text-[var(--status-red)]">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-caption text-[var(--text-muted)]">
        <span>
          {method.checked
            ? `${row.name} is asked whether the key works before it is saved.`
            : "The key cannot be checked here. If it is wrong, you will see that with your first message."}
        </span>
        {method.url && (
          <button
            type="button"
            onClick={() => void openExternalUrl(method.url!).catch(() => {})}
            className="inline-flex items-center gap-1 text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
          >
            {row.use === "local" ? "Read how it works" : "Get a key"}
            <ExternalLink className="size-3" />
          </button>
        )}
      </div>
    </form>
  );
}

function Disconnect({ row, onDisconnect }: { row: ProviderRow; onDisconnect: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!asking) {
    return (
      <button type="button" className={QUIET_BUTTON} onClick={() => setAsking(true)}>
        {row.added ? "Remove" : "Disconnect"}
      </button>
    );
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2 text-caption text-[var(--text-secondary)]">
      <span className="min-w-0 flex-[1_1_220px] leading-relaxed">
        {problem ??
          (row.variables.length > 0
            ? `Sangi forgets what you saved for ${row.name}. It stays connected as long as ${row.variables[0]} is set on this computer.`
            : `Sangi forgets ${row.added ? "this server" : `your sign-in and keys for ${row.name}`}.`)}
      </span>
      <button
        type="button"
        disabled={working}
        className={`${PLAIN_BUTTON} text-[var(--status-red)]`}
        onClick={async () => {
          setWorking(true);
          try {
            await onDisconnect();
          } catch (err) {
            setProblem(errorText(err));
            setWorking(false);
          }
        }}
      >
        {row.added ? "Remove" : "Disconnect"}
      </button>
      <button type="button" className={QUIET_BUTTON} onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  );
}

const DOTS = {
  connected: "var(--status-green)",
  found: "var(--brand)",
  available: "var(--border-strong)",
};
const STATES = { connected: "Connected", found: "Found on this computer", available: "Not connected" };

export function ProviderCard({
  row,
  open,
  setOpen,
  actions,
}: {
  row: ProviderRow;
  open: boolean;
  setOpen: (open: boolean) => void;
  actions: ProviderActions;
}) {
  const [chosen, setChosen] = useState(0);
  const [signingIn, setSigningIn] = useState(false);
  const method = row.methods[chosen] ?? row.methods[0];
  const connected = row.state === "connected";
  // Nothing is saved for these: they are there while their server or program is
  const automatic = row.id === "apple" || (row.use === "local" && !row.variables.length && !row.added);
  const canForget =
    connected && !automatic && (row.added || row.methods.some((m) => m.kind !== "cloud"));
  const hasMore = row.methods.length > 0 || canForget || Boolean(row.imports);
  const close = () => {
    setSigningIn(false);
    setOpen(false);
  };

  return (
    <div data-provider={row.id} className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_200px]">
          <div className="flex items-center gap-2 text-body font-medium text-[var(--text-primary)]">
            <span
              role="img"
              aria-label={STATES[row.state]}
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: DOTS[row.state] }}
            />
            <span className="truncate">{row.name}</span>
          </div>
          {row.note && (
            <p className="mt-0.5 pl-3.5 text-caption leading-relaxed break-words text-[var(--text-muted)]">
              {row.note}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {connected && row.selector && (
            <button type="button" className={PLAIN_BUTTON} onClick={() => void actions.use(row)}>
              Use
            </button>
          )}
          {row.off && (
            <button type="button" className={PLAIN_BUTTON} onClick={() => void actions.switchOn(row)}>
              Turn on
            </button>
          )}
          {hasMore && !row.off && (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${connected ? "Manage" : "Connect"} ${row.name}`}
              className={connected ? QUIET_BUTTON : PLAIN_BUTTON}
              onClick={() => {
                if (open) return close();
                // There is nothing to choose, so it starts right away
                setSigningIn(!connected && row.methods.length === 1 && method?.kind === "signin");
                setOpen(true);
              }}
            >
              {connected ? "Manage" : "Connect"}
              <ChevronDown className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-3 pl-3.5">
          {row.methods.length > 1 && !signingIn && (
            <div
              role="group"
              aria-label={`Ways to connect ${row.name}`}
              className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-[var(--bg-surface-hover)] p-0.5"
            >
              {row.methods.map((m, i) => (
                <button
                  key={`${m.id} ${m.kind}`}
                  type="button"
                  aria-pressed={m === method}
                  onClick={() => setChosen(i)}
                  className={`rounded-md px-2.5 py-1 text-caption transition ${
                    m === method
                      ? "bg-[var(--bg-canvas)] font-medium text-[var(--text-primary)] shadow-sm"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {signingIn && method ? (
            <ProviderSignIn
              key={method.id}
              method={method.id}
              name={row.name}
              setup={actions.setup}
              onDone={() => {
                close();
                actions.signedIn(row, method);
              }}
              onStopped={() => actions.signInStopped(row, method)}
              onClose={close}
            />
          ) : method?.kind === "signin" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-[1_1_220px] text-caption leading-relaxed text-[var(--text-secondary)]">
                {connected
                  ? "Sign in once more, or with another account."
                  : "Sangi takes you through the sign-in step by step."}
              </p>
              <button type="button" className={SOLID_BUTTON} onClick={() => setSigningIn(true)}>
                {method.label === "API key" ? "Start" : "Sign in"}
              </button>
              <button type="button" className={QUIET_BUTTON} onClick={close}>
                Cancel
              </button>
            </div>
          ) : method?.kind === "cloud" ? (
            <div className="space-y-2">
              <p className="text-caption leading-relaxed text-[var(--text-secondary)]">{method.help}</p>
              <button type="button" className={PLAIN_BUTTON} onClick={actions.openEngineSettings}>
                Set variables in Sangi
              </button>
            </div>
          ) : method ? (
            <KeyForm
              key={`${method.id} ${method.kind}`}
              row={row}
              method={method}
              onSave={async (key) => {
                await actions.saveKey(row, method, key);
                close();
              }}
              onCancel={close}
            />
          ) : null}
          {!signingIn && (canForget || row.imports) && (
            <div className="flex flex-wrap items-center gap-1 border-t border-[var(--border-subtle)] pt-2">
              {row.imports && (
                <button
                  type="button"
                  className={QUIET_BUTTON}
                  onClick={() => actions.importChats(row.imports!)}
                >
                  Import {row.imports === "claude" ? "Claude Code" : "Codex"} chats
                </button>
              )}
              {canForget && <Disconnect row={row} onDisconnect={() => actions.disconnect(row)} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
