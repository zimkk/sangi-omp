import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Code2,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Monitor,
  Maximize2,
  Minimize2,
  Minus,
  MonitorSmartphone,
  MoreHorizontal,
  Plus,
  RotateCw,
  Smartphone,
  SquareMousePointer,
  Tablet,
  X,
} from "lucide-react";
import {
  PAGE_SIZES,
  isLocal,
  nextZoom,
  pageTitle,
  placePage,
  shortAddress,
  sizeId,
  toAddress,
  type BrowserDialog,
  type BrowserPage,
} from "../lib/browser";
import { useIsCovered } from "../lib/covers";
import { baseName } from "../lib/format";
import { isImeKey } from "../lib/input";
import { shortcut } from "../lib/platform";
import { browserLocalServers, openExternalUrl } from "../lib/tauri";
import { useApp } from "../store/useAppStore";
import { useLayout } from "../store/useLayout";
import { MenuHeading, MenuItem, PopoverPanel, useDismiss } from "./Popover";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const SIZE_ICONS: Record<string, typeof Monitor> = {
  fit: MonitorSmartphone,
  phone: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
};

function IconButton({
  icon: Icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: typeof Monitor;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-35 ${
        active
          ? "bg-[var(--brand-soft)] text-[var(--brand)]"
          : "text-[var(--text-muted)] enabled:hover:bg-[var(--bg-surface-hover)] enabled:hover:text-[var(--text-primary)]"
      }`}
    >
      <Icon className="h-[14px] w-[14px]" strokeWidth={1.7} />
    </button>
  );
}

function PageIcon({ page }: { page: BrowserPage }) {
  const [broken, setBroken] = useState("");
  if (page.loading) {
    return <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--brand)]" strokeWidth={1.9} />;
  }
  if (page.icon && broken !== page.icon) {
    return (
      <img
        src={page.icon}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(page.icon)}
        className="h-3 w-3 shrink-0 rounded-[2px]"
      />
    );
  }
  return <Globe className="h-3 w-3 shrink-0 opacity-70" strokeWidth={1.7} />;
}

/** One line above the page about what is going on. */
function Notice({
  icon: Icon,
  children,
  action,
  onAction,
}: {
  icon: typeof Monitor;
  children: React.ReactNode;
  action: string;
  onAction: () => void;
}) {
  return (
    <div
      role="status"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--brand-soft)] px-3 text-caption text-[var(--text-primary)]"
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" strokeWidth={1.7} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <button
        type="button"
        onClick={onAction}
        className="shrink-0 rounded-md px-2 py-0.5 font-medium hover:bg-[var(--bg-surface-hover)]"
      >
        {action}
      </button>
    </div>
  );
}

/** A message of the page, which waits for its answer. */
export function DialogCard({
  dialog,
  site,
  onAnswer,
}: {
  dialog: BrowserDialog;
  site: string;
  onAnswer: (accept: boolean, text?: string) => void;
}) {
  const [text, setText] = useState(dialog.suggested ?? "");
  const isPrompt = dialog.type === "prompt";
  const leaving = dialog.type === "beforeunload";
  return (
    <form
      role="alertdialog"
      aria-label={`${site} says`}
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer(true, isPrompt ? text : undefined);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || isImeKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        onAnswer(false);
      }}
      className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3"
    >
      <p className="text-caption text-[var(--text-muted)]">{site} says</p>
      <p className="mt-0.5 max-h-40 overflow-y-auto text-body break-words whitespace-pre-wrap text-[var(--text-primary)]">
        {leaving ? "Leave this page? Changes you made may not be saved." : dialog.message}
      </p>
      {isPrompt && (
        <input
          autoFocus
          value={text}
          aria-label="Answer"
          onChange={(e) => setText(e.target.value)}
          className="mt-2 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      )}
      <div className="mt-2.5 flex justify-end gap-2">
        {dialog.type !== "alert" && (
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="rounded-md border border-[var(--border-default)] px-3 py-1 text-caption font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            {leaving ? "Stay" : "Cancel"}
          </button>
        )}
        <button
          type="submit"
          autoFocus={!isPrompt}
          className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1 text-caption font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          {leaving ? "Leave" : "OK"}
        </button>
      </div>
    </form>
  );
}

/** What there is to open while no page is. */
function StartPage({ onOpen }: { onOpen: (url: string) => void }) {
  const [servers, setServers] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const found = await browserLocalServers().catch(() => []);
      if (!on) return;
      setServers(found);
      timer = setTimeout(look, 5000);
    };
    void look();
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, []);
  return (
    <div className="flex h-full flex-col items-center justify-center-safe gap-4 overflow-y-auto px-6 py-4 text-center">
      <Globe className="h-6 w-6 text-[var(--text-muted)]" strokeWidth={1.4} />
      <div className="max-w-[320px]">
        <p className="text-body font-medium text-[var(--text-primary)]">Open a page</p>
        <p className="mt-1 text-caption leading-relaxed text-[var(--text-muted)]">
          Type an address above, or ask the agent to open what it is building, look at it and try it out.
        </p>
      </div>
      {servers.length > 0 && (
        <div className="flex w-full max-w-[320px] shrink-0 flex-col gap-1">
          <span className="text-caption text-[var(--text-muted)]">Running on this computer</span>
          {servers.map((url) => (
            <button
              key={url}
              type="button"
              onClick={() => onOpen(url)}
              className="flex h-8 shrink-0 items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-2.5 text-left text-body text-[var(--text-secondary)] transition-colors hover:border-[var(--border-default)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-green)]" />
              {shortAddress(url)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Stands in for a page that cannot be shown. */
export function Trouble({ title, detail, onRetry }: { title: string; detail: string; onRetry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
      <p className="text-body font-medium text-[var(--text-primary)]">{title}</p>
      <p className="max-w-[340px] text-caption break-words text-[var(--text-muted)]">{detail}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
      >
        Try again
      </button>
    </div>
  );
}

function AddressBar({ page, onGo }: { page?: BrowserPage; onGo: (url: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const url = page && page.url !== "about:blank" ? page.url : "";
  useEffect(() => setTyped(null), [page?.id]);
  const secure = url.startsWith("https:");
  return (
    <form
      className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-[var(--bg-surface-hover)] px-2.5 focus-within:ring-1 focus-within:ring-[var(--border-strong)]"
      onSubmit={(e) => {
        e.preventDefault();
        const text = (typed ?? "").trim();
        input.current?.blur();
        if (text) onGo(toAddress(text));
      }}
    >
      {typed === null && secure && (
        <Lock className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.8} />
      )}
      {typed === null && url.startsWith("http:") && !isLocal(url) && (
        <span className="shrink-0 text-caption text-[var(--status-amber)]">Not secure</span>
      )}
      <input
        ref={input}
        data-address-bar
        value={typed ?? shortAddress(url)}
        spellCheck={false}
        autoComplete="off"
        placeholder="Search or type an address"
        aria-label="Address"
        onFocus={(e) => {
          setTyped(url);
          const field = e.currentTarget;
          requestAnimationFrame(() => field.select());
        }}
        onBlur={() => setTyped(null)}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (isImeKey(e)) {
            if (e.key === "Enter") e.preventDefault();
            return;
          }
          if (e.key !== "Escape") return;
          // Must not also stop the running turn
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.blur();
        }}
        className="sangi-quiet-focus min-w-0 flex-1 bg-transparent text-body text-ellipsis text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
      />
    </form>
  );
}

/** Keeps the page where the pane has room for it, and out of the way of menus. */
function PageSlot({ page }: { page: BrowserPage }) {
  const { browser } = useApp();
  const { layout } = useLayout();
  const { place, still } = browser;
  const slot = useRef<HTMLDivElement>(null);
  const covered = useIsCovered(slot);
  const [picture, setPicture] = useState<{
    pageId: string;
    url: string | null;
    /** It has reached the screen, so the page above it can go. */
    painted?: boolean;
  } | null>(null);
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number }>();
  const last = useRef("");
  const { size, id, ready } = page;
  const hidden = !ready || (covered && picture?.pageId === id && picture.painted === true);

  useEffect(() => {
    if (!covered) {
      // The page is back on top of it by then
      const timer = setTimeout(() => setPicture(null), 250);
      return () => clearTimeout(timer);
    }
    let on = true;
    void still(id).then(async (url) => {
      if (url) {
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => {});
      }
      if (!on) return;
      setPicture({ pageId: id, url });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => on && setPicture({ pageId: id, url, painted: true }))
      );
    });
    return () => {
      on = false;
    };
  }, [covered, id, still]);

  const settle = useCallback(() => {
    const box = slot.current?.getBoundingClientRect();
    if (!box) return;
    const room = { x: box.x, y: box.y, width: box.width, height: box.height };
    const { rect, scale } = placePage(room, size, 1 / layout.zoom);
    const next = JSON.stringify([id, hidden, rect, scale, window.devicePixelRatio]);
    if (next === last.current) return;
    last.current = next;
    setFrame({ left: rect.x - box.x, top: rect.y - box.y, width: rect.width, height: rect.height });
    void place(id, rect, scale, hidden);
  }, [hidden, id, layout.zoom, place, size]);

  // The slot can move without a change of its own size, whenever something beside it changes
  useLayoutEffect(settle);
  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    const watch = new ResizeObserver(settle);
    watch.observe(el);
    window.addEventListener("resize", settle);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", settle);
    };
  }, [settle]);
  useLayoutEffect(() => () => void place(null, null), [place]);

  return (
    <div ref={slot} className="relative h-full w-full overflow-hidden">
      {picture?.url && picture.pageId === id && frame && (
        <img src={picture.url} alt="" className="absolute max-w-none" style={frame} />
      )}
    </div>
  );
}

/** Web pages next to the chat, which the user and the agent share. */
export function BrowserPane() {
  const { activeTab, browser, setComposerImages, setMainView, showAgent } = useApp();
  const tabId = activeTab.id;
  const pages = browser.pages.filter((p) => p.tabId === tabId);
  const page = pages.find((p) => p.id === browser.shown[tabId]);
  const [menu, setMenu] = useState<"size" | "more" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const menus = useRef<HTMLDivElement>(null);
  useDismiss(menus, menu !== null, () => setMenu(null));
  // A page that could not be opened is gone again, and its problem has to stay
  useEffect(() => {
    if (page?.id) setProblem(null);
  }, [page?.id, page?.url]);

  const attempt = (work: Promise<unknown>) => {
    setProblem(null);
    work.catch((err) => setProblem(errorText(err)));
  };
  const go = (url: string) => {
    attempt(
      (async () => {
        let id = page?.id;
        if (id && !page?.crashed) await browser.go(id, url);
        else {
          if (id) await browser.closePage(id);
          id = await browser.openPage(tabId, url);
        }
        await browser.step(id, "focus");
      })()
    );
  };

  const picking = page !== undefined && browser.picking === page.id;
  const point = () => {
    if (!page) return;
    if (picking) return browser.stopPicking();
    attempt(
      browser.pick(page.id).then((got) => {
        void browser.step(page.id, "leave").catch(() => {});
        if (!got) return;
        const { element, image } = got;
        // To where the element is added
        showAgent(tabId, null);
        setMainView("chat");
        setComposerImages((cur) => [
          ...cur,
          {
            id: `pick_${Date.now()}`,
            name: element.label,
            mimeType: "image/png",
            dataUrl: image ? `data:image/png;base64,${image}` : "",
            base64: image ?? "",
            element,
          },
        ]);
        // The chat may only come back with this
        requestAnimationFrame(() =>
          document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus()
        );
      })
    );
  };

  const size = page ? sizeId(page.size) : "fit";
  const usable = page !== undefined && !page.crashed && !page.failed;
  const held = browser.held[tabId] === true;

  return (
    <section
      aria-label="Browser"
      className="browser-pane flex h-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-rail)]"
    >
      {/* There from the start, so that nothing moves when the first page opens */}
      <div role="tablist" aria-label="Browser tabs" className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto px-2 pt-1">
        {pages.map((p) => (
          <div
            key={p.id}
            onAuxClick={(e) => e.button === 1 && void browser.closePage(p.id)}
            className={`group flex h-8 max-w-[190px] min-w-0 shrink-0 items-center gap-1.5 rounded-lg px-2 text-caption ${
              p.id === page?.id
                ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={p.id === page?.id}
              title={p.url}
              onClick={() => browser.showPage(tabId, p.id)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <PageIcon page={p} />
              <span className="truncate">{pageTitle(p)}</span>
            </button>
            <button
              type="button"
              aria-label={`Close ${pageTitle(p)}`}
              onClick={() => void browser.closePage(p.id)}
              className={`shrink-0 rounded p-0.5 text-[var(--text-muted)] group-focus-within:opacity-100 group-hover:opacity-100 hover:text-[var(--text-primary)] ${
                p.id === page?.id ? "" : "opacity-0"
              }`}
            >
              <X className="h-3 w-3" strokeWidth={1.7} />
            </button>
          </div>
        ))}
        <button
          type="button"
          title={`New page (${shortcut("⌘T")} in a page)`}
          aria-label="New page"
          onClick={() => browser.showPage(tabId, "")}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${
            page ? "text-[var(--text-muted)]" : "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
          }`}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />
        </button>
      </div>

      <div className="browser-bar relative flex h-12 shrink-0 items-center gap-0.5 border-b border-[var(--border-subtle)] px-2">
        {page?.loading && (
          <div className="absolute inset-x-0 -bottom-px h-[2px] overflow-hidden">
            <div className="sangi-loading h-full w-1/3 bg-[var(--brand)]" />
          </div>
        )}
        <IconButton
          icon={ArrowLeft}
          label="Back"
          disabled={!page?.canGoBack}
          onClick={() => page && attempt(browser.step(page.id, "back"))}
        />
        <IconButton
          icon={ArrowRight}
          label="Forward"
          disabled={!page?.canGoForward}
          onClick={() => page && attempt(browser.step(page.id, "forward"))}
        />
        <IconButton
          icon={page?.loading ? X : RotateCw}
          label={page?.loading ? "Stop loading" : "Reload"}
          disabled={!page}
          onClick={() => page && attempt(browser.step(page.id, page.loading ? "stop" : "reload"))}
        />
        <div className="mx-1 flex min-w-0 flex-1">
          <AddressBar page={page} onGo={go} />
        </div>
        <IconButton
          icon={SquareMousePointer}
          label="Point at something for the agent to change"
          active={picking}
          disabled={!usable}
          onClick={point}
        />
        <div ref={menus} className="browser-menus flex items-center gap-0.5">
          <div className="relative">
            <IconButton
              icon={SIZE_ICONS[size] ?? MonitorSmartphone}
              label="Size of the page"
              active={size !== "fit"}
              disabled={!usable}
              onClick={() => setMenu((m) => (m === "size" ? null : "size"))}
            />
            {menu === "size" && page && (
              <PopoverPanel align="right" className="w-52 p-1">
                <MenuHeading>Show the page as on</MenuHeading>
                {PAGE_SIZES.map((s) => (
                  <MenuItem
                    key={s.id}
                    icon={SIZE_ICONS[s.id]}
                    label={s.label}
                    detail={s.size ? `${s.size.width} × ${s.size.height}` : undefined}
                    checked={size === s.id}
                    onSelect={() => {
                      setMenu(null);
                      attempt(browser.resize(page.id, s.size));
                    }}
                  />
                ))}
              </PopoverPanel>
            )}
          </div>
          <div className="relative">
            <IconButton
              icon={MoreHorizontal}
              label="More"
              onClick={() => setMenu((m) => (m === "more" ? null : "more"))}
            />
            {menu === "more" && (
              <PopoverPanel align="right" className="w-60 p-1">
                {usable && (
                  <div className="flex items-center gap-1 px-2 py-1 text-body text-[var(--text-secondary)]">
                    <span className="flex-1">Zoom</span>
                    <IconButton
                      icon={Minus}
                      label="Zoom out"
                      onClick={() => attempt(browser.zoom(page.id, nextZoom(page.zoom, -1)))}
                    />
                    <button
                      type="button"
                      title="Reset zoom"
                      onClick={() => attempt(browser.zoom(page.id, 1))}
                      className="w-11 rounded-md py-1 text-center text-caption tabular-nums hover:bg-[var(--bg-surface-hover)]"
                    >
                      {Math.round(page.zoom * 100)}%
                    </button>
                    <IconButton
                      icon={Plus}
                      label="Zoom in"
                      onClick={() => attempt(browser.zoom(page.id, nextZoom(page.zoom, 1)))}
                    />
                  </div>
                )}
                <MenuItem
                  icon={ExternalLink}
                  label="Open in my browser"
                  detail="Where you are already signed in"
                  disabled={!page || !/^https?:/.test(page.url)}
                  onSelect={() => {
                    setMenu(null);
                    if (page) attempt(openExternalUrl(page.url));
                  }}
                />
                <MenuItem
                  icon={Code2}
                  label="Developer tools"
                  disabled={!usable}
                  onSelect={() => {
                    setMenu(null);
                    if (page) attempt(browser.step(page.id, "devtools"));
                  }}
                />
                <MenuItem
                  icon={Bot}
                  label={held ? "Let the agent use it" : "Keep the agent out"}
                  onSelect={() => {
                    setMenu(null);
                    browser.hold(tabId, !held);
                  }}
                />
              </PopoverPanel>
            )}
          </div>
        </div>
        <IconButton
          icon={browser.wide ? Minimize2 : Maximize2}
          label={browser.wide ? "Show the chat again" : "Use the room of the chat too"}
          onClick={() => browser.setWide(!browser.wide)}
        />
        <IconButton
          icon={X}
          label={`Close the browser (${shortcut("⌘⇧B")})`}
          onClick={() => browser.setOpen(false)}
        />
      </div>

      {picking ? (
        <Notice icon={SquareMousePointer} action="Cancel" onAction={browser.stopPicking}>
          Click what you want to change
        </Notice>
      ) : held ? (
        <Notice icon={Bot} action="Hand back" onAction={() => browser.hold(tabId, false)}>
          The agent stays out until you hand the browser back
        </Notice>
      ) : (
        browser.working[tabId] && (
          <Notice icon={Bot} action="Take over" onAction={() => browser.hold(tabId, true)}>
            The agent is using the browser
          </Notice>
        )
      )}
      {problem && (
        <Notice icon={Globe} action="OK" onAction={() => setProblem(null)}>
          {problem}
        </Notice>
      )}
      {page?.refused && (
        <Notice
          icon={Globe}
          action={held ? "OK" : "Take over"}
          onAction={() => {
            browser.dismissNote(page.id);
            browser.hold(tabId, true);
          }}
        >
          Not downloaded: the agent is at work, and only you can download
        </Notice>
      )}
      {page?.saved && (
        <Notice icon={Globe} action="OK" onAction={() => browser.dismissNote(page.id)}>
          Saved {baseName(page.saved)} in your Downloads folder
        </Notice>
      )}
      {page?.stray && (
        <Notice icon={Globe} action="Reload" onAction={() => attempt(browser.step(page.id, "reload"))}>
          A script of the agent may still be running in this page
        </Notice>
      )}
      {page?.blocked && (
        <Notice
          icon={Globe}
          action="Open it"
          onAction={() => {
            browser.dismissNote(page.id);
            attempt(browser.openPage(tabId, page.blocked!));
          }}
        >
          This page wanted to open another one: {shortAddress(page.blocked)}
        </Notice>
      )}

      {page?.dialog && (
        <DialogCard
          key={`${page.id} ${page.dialog.message}`}
          dialog={page.dialog}
          site={shortAddress(page.url).split("/")[0]}
          onAnswer={(accept, text) => attempt(browser.answerDialog(page.id, accept, text))}
        />
      )}

      <div className="min-h-0 flex-1">
        {!page ? (
          <StartPage onOpen={go} />
        ) : page.crashed ? (
          <Trouble
            title="This page stopped working"
            detail={shortAddress(page.url)}
            onRetry={() => go(page.url)}
          />
        ) : page.failed ? (
          <Trouble
            title={`Could not open ${shortAddress(page.url) || "the page"}`}
            detail={`${page.failed[0].toUpperCase()}${page.failed.slice(1)}${/[.?]$/.test(page.failed) ? "" : "."}`}
            onRetry={() => attempt(browser.step(page.id, "reload"))}
          />
        ) : (
          <PageSlot page={page} />
        )}
      </div>
    </section>
  );
}
