import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { latestOnly, ownerOf, siteOf, whyFailed, type BrowserDialog, type BrowserPage, type PageSize, type PickedElement, type Rect } from "../lib/browser";
import { PICK, highlight, picked } from "../lib/browserPick";
import { isAtWork } from "../lib/activity";
import { BrowserAgent, type BrowserHost, type ToolContent } from "../lib/browserTools";
import {
  browserAgentActive,
  browserCdp,
  browserClose,
  browserGo,
  browserLogs,
  browserOpen,
  browserPlace,
  browserStep,
  browserSupported,
  browserZoom,
  subscribeBrowser,
  type BrowserEvent,
} from "../lib/tauri";
import type { AppSettings, ExtensionUiRequest, SessionTab } from "../types/omp";

interface Store {
  tabsRef: RefObject<SessionTab[]>;
  settingsRef: RefObject<AppSettings>;
  updateSettings: (next: AppSettings) => void;
  updateTab: (tabId: string, updater: (t: SessionTab) => SessionTab) => void;
}

const FOR_NOW = "Allow in this session";
const ALWAYS = "Always allow";
const DENY = "Deny";

interface Ask {
  id: string;
  key: string;
  tabId: string;
  site: string;
  wanted: () => boolean;
  promise: Promise<boolean>;
  settle: (answer: string) => void;
}

const newPage = (id: string, tabId: string, url: string, opener?: BrowserPage): BrowserPage => ({
  id,
  tabId,
  url,
  title: "",
  icon: "",
  loading: true,
  loads: 0,
  drawn: 0,
  from: opener ? ownerOf(opener) : null,
  canGoBack: false,
  canGoForward: false,
  failed: null,
  crashed: false,
  ready: false,
  zoom: 1,
  dialog: null,
  refused: null,
  saved: null,
  blocked: null,
  opener: opener?.id ?? null,
  stray: false,
  size: null,
});

export interface BrowserStore {
  /** Undefined until it is known. */
  supported: boolean | undefined;
  open: boolean;
  /** Whether it takes the room of the chat too. */
  wide: boolean;
  setWide: (wide: boolean) => void;
  setOpen: (open: boolean | ((was: boolean) => boolean)) => void;
  pages: BrowserPage[];
  /** The page each session shows, by session tab. */
  shown: Record<string, string>;
  /** Sessions whose agent is using the browser right now. */
  working: Record<string, boolean>;
  /** Sessions in which the user keeps the browser to themselves. */
  held: Record<string, boolean>;
  hold: (tabId: string, held: boolean) => void;
  openPage: (tabId: string, url: string) => Promise<string>;
  closePage: (pageId: string) => Promise<void>;
  showPage: (tabId: string, pageId: string) => void;
  go: (pageId: string, url: string) => Promise<void>;
  step: (pageId: string, action: Parameters<typeof browserStep>[1]) => Promise<void>;
  resize: (pageId: string, size: PageSize | null) => Promise<void>;
  zoom: (pageId: string, factor: number) => Promise<void>;
  answerDialog: (pageId: string, accept: boolean, text?: string) => Promise<void>;
  dismissNote: (pageId: string) => void;
  /** Draws this page there, and no other. Hidden it has its size, but goes on out of sight. */
  place: (pageId: string | null, rect: Rect | null, scale?: number, hidden?: boolean) => Promise<void>;
  still: (pageId: string) => Promise<string | null>;
  /** Lets the user point at an element; null when they give up. */
  pick: (pageId: string) => Promise<{ element: PickedElement; image: string | null } | null>;
  stopPicking: () => void;
  picking: string | null;
}

/** The pages of the browser pane, for the user and for the leads of the sessions. */
export function useBrowser(store: Store) {
  const latest = useRef(store);
  latest.current = store;
  const [supported, setSupported] = useState<boolean>();
  const supportedRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  /** Pages the engine is still making. */
  const making = useRef(new Map<string, Promise<void>>());

  // Tools look at these in the middle of a call, before React has drawn anything
  const pagesRef = useRef<BrowserPage[]>([]);
  const [pages, setPages] = useState<BrowserPage[]>([]);
  const change = useCallback((next: (cur: BrowserPage[]) => BrowserPage[]) => {
    pagesRef.current = next(pagesRef.current);
    setPages(pagesRef.current);
  }, []);
  const patch = useCallback(
    (id: string, next: (page: BrowserPage) => Partial<BrowserPage>) =>
      change((cur) => cur.map((p) => (p.id === id ? { ...p, ...next(p) } : p))),
    [change]
  );
  const shownRef = useRef<Record<string, string>>({});
  const [shown, setShown] = useState<Record<string, string>>({});
  const showPage = useCallback((tabId: string, pageId: string) => {
    shownRef.current = { ...shownRef.current, [tabId]: pageId };
    setShown(shownRef.current);
  }, []);

  const [working, setWorking] = useState<Record<string, boolean>>({});
  const heldRef = useRef<Record<string, boolean>>({});
  const [held, setHeld] = useState<Record<string, boolean>>({});
  const numbers = useRef(0);
  /** Pages that began to load since they were asked to. */
  const started = useRef(new Set<string>());
  /** Pages asked to be empty, which then are nobody's. */
  const emptied = useRef(new Set<string>());
  /** Until when each session's agent counts as using its pages. */
  const releases = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** How many tool calls each session has open. */
  const calls = useRef(new Map<string, number>());
  const scales = useRef(new Map<string, number>());
  const picks = useRef<{ pageId: string; done: (node: number | null) => void } | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  /** What users allowed until their session ends, by session. */
  const allowed = useRef(new Set<string>());
  const asks = useRef<Ask[]>([]);

  const page = useCallback((id: string) => pagesRef.current.find((p) => p.id === id), []);

  const placed = useRef<string | null>(null);
  const placer = useMemo(
    () =>
      latestOnly(async (to: { pageId: string | null; rect: Rect | null; hidden: boolean }) => {
        const { pageId, rect, hidden } = to;
        const before = placed.current;
        placed.current = pageId;
        if (pageId) {
          await making.current.get(pageId)?.catch(() => {});
          await browserPlace(pageId, rect, hidden).catch(() => {});
        }
        // Last, so that nothing shines through between the two
        if (before && before !== pageId && pagesRef.current.some((p) => p.id === before)) {
          await browserPlace(before, null).catch(() => {});
        }
      }),
    []
  );

  /** Pretends to have another size, drawn as small as it has to be. */
  const applySize = useCallback(async (pageId: string, size: PageSize | null, scale: number) => {
    scales.current.set(pageId, size ? scale : 1);
    if (!size) return browserCdp<void>(pageId, "Emulation.clearDeviceMetricsOverride");
    await browserCdp(pageId, "Emulation.setDeviceMetricsOverride", {
      width: size.width,
      height: size.height,
      deviceScaleFactor: 0,
      mobile: size.mobile === true,
      scale,
    });
    await browserCdp(pageId, "Emulation.setTouchEmulationEnabled", { enabled: size.mobile === true });
  }, []);

  const place = useCallback(
    async (pageId: string | null, rect: Rect | null, scale = 1, hidden = false) => {
      const moved = placer({ pageId, rect, hidden });
      const size = pageId ? page(pageId)?.size : null;
      if (pageId && rect && size && scales.current.get(pageId) !== scale) {
        await applySize(pageId, size, scale).catch(() => {});
      }
      await moved;
    },
    [applySize, page, placer]
  );

  const resize = useCallback(
    async (pageId: string, size: PageSize | null) => {
      patch(pageId, () => ({ size }));
      // On screen the pane draws it as small as it has to be right after this
      await applySize(pageId, size, scales.current.get(pageId) ?? 1);
    },
    [applySize, patch]
  );

  const openPage = useCallback(
    async (tabId: string, url: string, byAgent = false) => {
      const id = `p${++numbers.current}`;
      change((cur) => [...cur, newPage(id, tabId, url)]);
      showPage(tabId, id);
      const made = browserOpen(id, url, null, byAgent);
      making.current.set(id, made);
      try {
        await made;
      } catch (err) {
        change((cur) => cur.filter((p) => p.id !== id));
        throw err;
      } finally {
        making.current.delete(id);
      }
      return id;
    },
    [change, showPage]
  );

  const agent = useRef<BrowserAgent | null>(null);

  const closePage = useCallback(
    async (pageId: string) => {
      const closing = page(pageId);
      if (!closing) return;
      const mine = pagesRef.current.filter((p) => p.tabId === closing.tabId);
      const at = mine.indexOf(closing);
      change((cur) => cur.filter((p) => p.id !== pageId));
      if (shownRef.current[closing.tabId] === pageId) {
        const next = mine.find((p) => p.id === closing.opener) ?? mine[at + 1] ?? mine[at - 1];
        const { [closing.tabId]: _, ...rest } = shownRef.current;
        shownRef.current = next ? { ...rest, [closing.tabId]: next.id } : rest;
        setShown(shownRef.current);
      }
      if (picks.current?.pageId === pageId) picks.current.done(null);
      if (placed.current === pageId) placed.current = null;
      scales.current.delete(pageId);
      agent.current?.forget(pageId);
      await browserClose(pageId).catch(() => {});
    },
    [change, page]
  );

  const go = useCallback(
    async (pageId: string, url: string) => {
      // Otherwise it looks finished until the engine says that it has started
      patch(pageId, () => ({ loading: true, failed: null, crashed: false, refused: null }));
      started.current.delete(pageId);
      if (url === "about:blank") emptied.current.add(pageId);
      else emptied.current.delete(pageId);
      try {
        await browserGo(pageId, url);
      } catch (err) {
        patch(pageId, () => ({ loading: false }));
        throw err;
      }
      // Going elsewhere within the same page loads nothing
      setTimeout(() => {
        if (started.current.has(pageId)) return;
        emptied.current.delete(pageId);
        patch(pageId, () => ({ loading: false }));
      }, 400);
    },
    [patch]
  );

  const answerAsk = useCallback((id: string, answer: string): boolean => {
    const ask = asks.current.find((a) => a.id === id);
    ask?.settle(answer);
    return ask !== undefined;
  }, []);

  const siteKey = (tab: SessionTab, site: string) => `${tab.id} ${tab.ompState.sessionId ?? ""} ${site}`;

  const isAllowed = useCallback((tabId: string, site: string): boolean => {
    const { tabsRef, settingsRef } = latest.current;
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tab) return false;
    return (
      tab.permissionMode === "yolo" ||
      allowed.current.has(siteKey(tab, site)) ||
      settingsRef.current.browserSites.includes(site)
    );
  }, []);

  const allow = useCallback((tabId: string, site: string, wanted: () => boolean): Promise<boolean> => {
    if (isAllowed(tabId, site)) return Promise.resolve(true);
    const { tabsRef, updateSettings, updateTab } = latest.current;
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tab) return Promise.resolve(false);
    const key = siteKey(tab, site);
    const same = asks.current.find((a) => a.key === key);
    if (same) return same.promise;
    const id = `browser_${++numbers.current}`;
    const ask: Ask = { id, key, tabId, site, wanted, settle: () => {}, promise: Promise.resolve(false) };
    ask.promise = new Promise((resolve) => {
      // Its run may be stopped, or its session end, while it waits
      const watch = setInterval(() => wanted() || ask.settle(DENY), 500);
      ask.settle = (answer) => {
        clearInterval(watch);
        asks.current = asks.current.filter((a) => a !== ask);
        updateTab(tabId, (t) => ({ ...t, pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== id) }));
        if (answer === FOR_NOW) allowed.current.add(key);
        if (answer === ALWAYS) {
          const now = latest.current.settingsRef.current;
          updateSettings({ ...now, browserSites: [...now.browserSites.filter((s) => s !== site), site].sort() });
        }
        resolve(answer === FOR_NOW || answer === ALWAYS || answer === "Approve");
      };
    });
    asks.current = [...asks.current, ask];
    const request: ExtensionUiRequest = {
      id,
      method: "select",
      title: `Let the agent use ${site} in the browser?`,
      // A file outside of the project is not allowed for good
      options: site.startsWith("file:") ? [FOR_NOW, DENY] : [FOR_NOW, ALWAYS, DENY],
      raw: { method: "select", approval: true, browserSite: site },
    };
    updateTab(tabId, (t) => ({ ...t, pendingUiRequests: [...t.pendingUiRequests, request] }));
    return ask.promise;
  }, [isAllowed]);

  /** A mode that asks nothing answers what is still open. */
  const allowAll = useCallback((tabId: string) => {
    for (const ask of asks.current.filter((a) => a.tabId === tabId)) ask.settle("Approve");
  }, []);

  const dismissNote = useCallback(
    (pageId: string) => patch(pageId, () => ({ refused: null, saved: null, blocked: null })),
    [patch]
  );

  const host = useMemo<BrowserHost>(
    () => ({
      pages: (tabId) => pagesRef.current.filter((p) => p.tabId === tabId),
      page,
      current: (tabId) => pagesRef.current.find((p) => p.id === shownRef.current[tabId]),
      open: (tabId, url) => openPage(tabId, url, true),
      go,
      step: async (pageId, action) => {
        patch(pageId, () => ({ loading: true, failed: null, refused: null }));
        started.current.delete(pageId);
        await browserStep(pageId, action);
        setTimeout(() => {
          if (!started.current.has(pageId)) patch(pageId, () => ({ loading: false }));
        }, 400);
      },
      select: showPage,
      close: closePage,
      dismissNote,
      stray: (pageId, running) => patch(pageId, () => ({ stray: running })),
      resize,
      scale: (pageId) => scales.current.get(pageId) ?? 1,
      cdp: browserCdp,
      logs: browserLogs,
      allow,
      allowed: isAllowed,
      cwd: (tabId) => latest.current.tabsRef.current.find((t) => t.id === tabId)?.cwd ?? "",
    }),
    [allow, closePage, dismissNote, go, isAllowed, openPage, page, patch, resize, showPage]
  );
  agent.current ??= new BrowserAgent(host);

  const runTool = useCallback(
    async (tabId: string, name: string, args: Record<string, unknown>, wanted: () => boolean): Promise<ToolContent[]> => {
      if (!supportedRef.current) throw new Error("The browser of Sangi is not available on this system. It needs Windows or macOS.");
      const free = () => {
        if (heldRef.current[tabId]) {
          throw new Error("The user has taken over the browser. Go on without it, or end your turn and let them tell you when it is free.");
        }
      };
      free();
      const mine = () => pagesRef.current.filter((p) => p.tabId === tabId);
      setWorking((cur) => ({ ...cur, [tabId]: true }));
      calls.current.set(tabId, (calls.current.get(tabId) ?? 0) + 1);
      // So the user sees what it does, once: a pane they close stays closed
      if (!introduced.current.has(tabId) && wantsPane.current(tabId)) introduced.current.add(tabId);
      try {
        await Promise.all(mine().map((p) => browserAgentActive(p.id, true).catch(() => {})));
        return await agent.current!.run(tabId, name, args, () => wanted() && !heldRef.current[tabId]);
      } finally {
        const left = (calls.current.get(tabId) ?? 1) - 1;
        calls.current.set(tabId, left);
        const release = () => {
          if (calls.current.get(tabId) !== 0) return;
          // Between two calls it is still at work
          setWorking((cur) => (cur[tabId] ? { ...cur, [tabId]: false } : cur));
          // What it clicked can start a download much later, so that waits for the end of its run
          const tab = latest.current.tabsRef.current.find((t) => t.id === tabId);
          if (tab && isAtWork(tab) && !heldRef.current[tabId]) {
            releases.current.set(tabId, setTimeout(release, 2000));
            return;
          }
          releases.current.delete(tabId);
          for (const p of mine()) void browserAgentActive(p.id, false).catch(() => {});
        };
        clearTimeout(releases.current.get(tabId));
        releases.current.set(tabId, setTimeout(release, 4000));
      }
    },
    []
  );
  const introduced = useRef(new Set<string>());
  const wantsPane = useRef<(tabId: string) => boolean>(() => false);

  const hold = useCallback((tabId: string, on: boolean) => {
    heldRef.current = { ...heldRef.current, [tabId]: on };
    setHeld(heldRef.current);
    if (!on) return;
    setWorking((cur) => ({ ...cur, [tabId]: false }));
    // From here on what happens there is the user's doing
    for (const p of pagesRef.current.filter((x) => x.tabId === tabId)) {
      void browserAgentActive(p.id, false).catch(() => {});
    }
  }, []);

  /** Closes what belongs to a session that is closed. */
  const dropTab = useCallback(
    (tabId: string) => {
      for (const ask of asks.current.filter((a) => a.tabId === tabId)) ask.settle(DENY);
      for (const p of pagesRef.current.filter((x) => x.tabId === tabId)) void closePage(p.id);
      introduced.current.delete(tabId);
      hold(tabId, false);
    },
    [closePage, hold]
  );

  const receive = useCallback(
    ({ page: id, kind, data }: BrowserEvent, pressed: (key: string, shift: boolean) => void) => {
      const d = (data ?? {}) as Record<string, unknown>;
      if (kind === "popup") {
        // It belongs to a sign-in, which takes care of its own pages
        if (d.private === true) return;
        const opener = page(String(d.opener));
        if (!opener) return void browserClose(id).catch(() => {});
        change((cur) => {
          const at = cur.findIndex((p) => p.id === opener.id) + 1;
          return [...cur.slice(0, at), newPage(id, opener.tabId, String(d.url || "about:blank"), opener), ...cur.slice(at)];
        });
        showPage(opener.tabId, id);
        // The agent can have finished, or begun, while this was being made
        const busy = (calls.current.get(opener.tabId) ?? 0) > 0 || releases.current.has(opener.tabId);
        void browserAgentActive(id, busy && !heldRef.current[opener.tabId]).catch(() => {});
        return;
      }
      if (!page(id)) return;
      switch (kind) {
        case "state":
          patch(id, (p) => ({
            url: String(d.url ?? ""),
            from: siteOf(String(d.url ?? "")) === null && emptied.current.delete(id) ? null : siteOf(p.url) === null ? p.from : p.url,
            title: String(d.title ?? ""),
            canGoBack: d.canGoBack === true,
            canGoForward: d.canGoForward === true,
          }));
          break;
        case "loading":
          started.current.add(id);
          patch(id, (p) => ({
            loading: true,
            loads: p.loads + 1,
            failed: null,
            crashed: false,
            refused: null,
            blocked: null,
            stray: false,
            icon: siteOf(String(d.url)) === siteOf(p.url) ? p.icon : "",
          }));
          break;
        case "loaded":
          patch(id, (p) => ({
            loading: false,
            ready: true,
            drawn: d.ok === true ? p.loads : p.drawn,
            failed: d.ok === true ? null : whyFailed(Number(d.status)),
          }));
          break;
        case "zoom":
          patch(id, () => ({ zoom: Number(data) || 1 }));
          break;
        case "icon":
          patch(id, () => ({ icon: typeof data === "string" && /^(https?|data:image)/.test(data) ? data : "" }));
          break;
        case "closed":
          void closePage(id);
          break;
        case "crashed":
          patch(id, () => ({ crashed: true, loading: false, dialog: null }));
          break;
        case "download-refused":
          patch(id, () => ({ refused: String(data) }));
          break;
        case "downloaded":
          patch(id, () => ({ saved: String(data) }));
          break;
        case "popup-blocked":
          patch(id, () => ({ blocked: String(data) || null }));
          break;
        case "key":
          pressed(String(d.key), d.shift === true);
          break;
        case "cdp": {
          const params = (d.params ?? {}) as Record<string, unknown>;
          if (d.method === "Page.domContentEventFired") patch(id, (p) => ({ ready: true, drawn: p.loads }));
          else if (d.method === "Page.javascriptDialogOpening") {
            const dialog: BrowserDialog = {
              type: String(params.type),
              message: String(params.message),
              suggested: String(params.defaultPrompt ?? ""),
            };
            patch(id, () => ({ dialog, ready: true }));
          } else if (d.method === "Page.javascriptDialogClosed") patch(id, () => ({ dialog: null }));
          else if (d.method === "Overlay.inspectNodeRequested" && picks.current?.pageId === id) {
            picks.current.done(Number(params.backendNodeId));
          } else if (d.method === "Overlay.inspectModeCanceled" && picks.current?.pageId === id) {
            picks.current.done(null);
          }
        }
      }
    },
    [change, closePage, page, patch, showPage]
  );

  /** Set by the app: what to do with its shortcuts pressed in a page, and to show the pane. */
  const onKey = useRef<(key: string, shift: boolean) => unknown>(() => {});
  useEffect(() => {
    void browserSupported().then((yes) => {
      supportedRef.current = yes;
      setSupported(yes);
    }, () => setSupported(false));
  }, []);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let mounted = true;
    void subscribeBrowser((event) => receive(event, (key, shift) => onKey.current(key, shift))).then((unlisten) => {
      if (mounted) stop = unlisten;
      else unlisten();
    });
    return () => {
      mounted = false;
      stop?.();
    };
  }, [receive]);

  const still = useCallback(async (pageId: string) => {
    const shot = browserCdp<{ data: string }>(pageId, "Page.captureScreenshot", { format: "jpeg", quality: 80 });
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), 400));
    const got = await Promise.race([shot, late]).catch(() => null);
    return got ? `data:image/jpeg;base64,${got.data}` : null;
  }, []);

  const stopPicking = useCallback(() => picks.current?.done(null), []);

  const pick = useCallback(async (pageId: string) => {
    picks.current?.done(null);
    const cdp = <T,>(method: string, params?: Record<string, unknown>) => browserCdp<T>(pageId, method, params);
    await cdp("DOM.enable");
    await cdp("Overlay.enable");
    setPicking(pageId);
    try {
      const node = await new Promise<number | null>((resolve, reject) => {
        picks.current = { pageId, done: resolve };
        cdp("Overlay.setInspectMode", { mode: "searchForNode", highlightConfig: highlight() }).catch(reject);
      });
      if (node === null) return null;
      return await picked(cdp, node, PICK);
    } finally {
      picks.current = null;
      setPicking(null);
      await cdp("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }).catch(() => {});
      await cdp("Overlay.disable").catch(() => {});
    }
  }, []);

  const browser = useMemo<BrowserStore>(
    () => ({
      supported,
      open: open && supported === true,
      wide,
      setWide,
      setOpen,
      pages,
      shown,
      working,
      held,
      hold,
      openPage,
      closePage,
      showPage,
      go,
      step: browserStep,
      resize,
      zoom: browserZoom,
      answerDialog: (pageId, accept, text) =>
        browserCdp<void>(pageId, "Page.handleJavaScriptDialog", {
          accept,
          ...(text !== undefined ? { promptText: text } : {}),
        }),
      dismissNote,
      place,
      still,
      pick,
      stopPicking,
      picking,
    }),
    [supported, open, wide, pages, shown, working, held, hold, openPage, closePage, showPage, dismissNote, go, resize, place, still, pick, stopPicking, picking]
  );

  return { browser, supportedRef, runTool, answerAsk, allowAll, dropTab, onKey, wantsPane };
}
