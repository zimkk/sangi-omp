import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { version as APP_VERSION } from "../../package.json";
import {
  appFinishUpdate,
  appUpdate,
  isTauriRuntime,
  ompCheckUpdate,
  ompUpdate,
  subscribeOmpInstallLogs,
} from "../lib/tauri";
import { isBusy } from "../lib/orchestration";
import { cleanVersion, fetchAppUpdate } from "../lib/updates";
import { useApp } from "./useAppStore";

const RECHECK_MS = 6 * 60 * 60 * 1000;
const STORAGE_DISMISSED = "sangi_omp_dismissed_updates";

export type UpdateTarget = "app" | "omp";

export interface UpdateState {
  current: string | null;
  /** The newer version, when there is one. */
  available: string | null;
  checked: boolean;
  phase: "idle" | "checking" | "updating" | "restart";
  /** The updater's latest line of output, or how it ended. */
  message: string | null;
  error: string | null;
}

interface UpdatesContextValue {
  app: UpdateState;
  omp: UpdateState;
  lastChecked: number | null;
  /** Updates to point out: found, and not dismissed at that version. */
  notices: UpdateTarget[];
  dismiss: (target: UpdateTarget) => void;
  checkNow: () => Promise<void>;
  /** Brings the engine up to date first, as updating the app may close it. */
  updateAll: () => Promise<void>;
  restart: () => Promise<void>;
}

const IDLE: UpdateState = {
  current: null,
  available: null,
  checked: false,
  phase: "idle",
  message: null,
  error: null,
};

const UpdatesContext = createContext<UpdatesContextValue | null>(null);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function readDismissed(): Partial<Record<UpdateTarget, string>> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_DISMISSED) ?? "{}");
  } catch {
    return {};
  }
}

export function UpdatesProvider({ children }: { children: React.ReactNode }) {
  const { settings, ompDetectInfo, tabs, restartIdleSessions } = useApp();
  const [states, setStates] = useState<Record<UpdateTarget, UpdateState>>({
    app: { ...IDLE, current: APP_VERSION },
    omp: IDLE,
  });
  const [dismissed, setDismissed] = useState(readDismissed);
  const [lastChecked, setLastChecked] = useState<number | null>(null);

  const patch = useCallback((target: UpdateTarget, next: Partial<UpdateState>) => {
    setStates((cur) => ({ ...cur, [target]: { ...cur[target], ...next } }));
  }, []);
  const busyRef = useRef(false);
  const ompPathRef = useRef(settings.ompPath);
  ompPathRef.current = settings.ompPath;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const checkNow = useCallback(async () => {
    if (!isTauriRuntime() || busyRef.current) return;
    busyRef.current = true;
    const check = async (target: UpdateTarget, find: () => Promise<string | null>) => {
      patch(target, { phase: "checking", error: null, message: null });
      try {
        patch(target, { available: await find(), checked: true, phase: "idle" });
      } catch (err) {
        patch(target, { error: `Could not check: ${errorText(err)}`, phase: "idle" });
      }
    };
    await Promise.all([
      check("app", () => fetchAppUpdate(APP_VERSION)),
      check("omp", async () => (await ompCheckUpdate(ompPathRef.current || undefined)).available),
    ]);
    setLastChecked(Date.now());
    busyRef.current = false;
  }, [patch]);

  const ompFound = Boolean(ompDetectInfo?.found);
  useEffect(() => {
    if (!settings.autoCheckUpdates || !ompFound) return;
    const first = setTimeout(() => void checkNow(), 3000);
    const repeat = setInterval(() => void checkNow(), RECHECK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(repeat);
    };
  }, [checkNow, ompFound, settings.autoCheckUpdates]);

  const update = useCallback(
    async (target: UpdateTarget): Promise<boolean> => {
      if (busyRef.current) return false;
      if (target === "app" && tabsRef.current.some(isBusy)) {
        patch("app", { error: "Finish or stop the running tasks first: updating closes the app." });
        return false;
      }
      busyRef.current = true;
      patch(target, { phase: "updating", error: null, message: "Downloading and installing…" });
      // The engine's own updater speaks of itself by its own name
      const unlisten =
        target === "app"
          ? await subscribeOmpInstallLogs((log) => patch(target, { message: log.line }))
          : () => {};
      try {
        if (target === "omp") {
          const result = await ompUpdate(ompPathRef.current || undefined);
          const waiting = await restartIdleSessions();
          patch("omp", {
            available: null,
            phase: "idle",
            message:
              `Sangi is up to date (engine ${cleanVersion(result.version) ?? "updated"}).` +
              (waiting > 0 ? " Sessions still running move to it when they are reconnected." : ""),
          });
        } else {
          const { mustQuit } = await appUpdate();
          if (mustQuit) {
            patch("app", { message: "Closing so the installer can finish…" });
            await appFinishUpdate(false);
          } else {
            patch("app", { phase: "restart", message: "Installed. Restart to use it." });
          }
        }
        return true;
      } catch (err) {
        patch(target, { phase: "idle", message: null, error: errorText(err) });
        return false;
      } finally {
        unlisten();
        busyRef.current = false;
      }
    },
    [patch, restartIdleSessions]
  );

  const updateAll = useCallback(async () => {
    // One that fails must not keep back the other, which may be what fixes it
    if (states.omp.available) await update("omp");
    if (states.app.available) await update("app");
  }, [states.app.available, states.omp.available, update]);

  const restart = useCallback(async () => {
    if (tabsRef.current.some(isBusy)) {
      patch("app", { error: "Finish or stop the running tasks first." });
      return;
    }
    await appFinishUpdate(true).catch((err) => patch("app", { error: errorText(err) }));
  }, [patch]);

  const dismiss = useCallback(
    (target: UpdateTarget) => {
      const version = states[target].available;
      if (!version) return;
      setDismissed((cur) => {
        const next = { ...cur, [target]: version };
        localStorage.setItem(STORAGE_DISMISSED, JSON.stringify(next));
        return next;
      });
    },
    [states]
  );

  const value = useMemo<UpdatesContextValue>(() => {
    const omp = { ...states.omp, current: cleanVersion(ompDetectInfo?.version) };
    const all = { app: states.app, omp };
    return {
      ...all,
      lastChecked,
      notices: (["app", "omp"] as const).filter(
        (t) =>
          all[t].phase === "updating" ||
          all[t].phase === "restart" ||
          (all[t].available !== null && dismissed[t] !== all[t].available)
      ),
      dismiss,
      checkNow,
      updateAll,
      restart,
    };
  }, [states, ompDetectInfo?.version, lastChecked, dismissed, dismiss, checkNow, updateAll, restart]);

  return <UpdatesContext.Provider value={value}>{children}</UpdatesContext.Provider>;
}

export function useUpdates(): UpdatesContextValue {
  const ctx = useContext(UpdatesContext);
  if (!ctx) throw new Error("useUpdates must be used within UpdatesProvider");
  return ctx;
}
