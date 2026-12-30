import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Lock, RotateCw, X } from "lucide-react";
import { siteOf, whyFailed, type BrowserDialog } from "../lib/browser";
import { useCover } from "../lib/covers";
import { isImeKey, takeKey } from "../lib/input";
import { refusesApps } from "../lib/signInFlow";
import {
  browserCdp,
  browserClose,
  browserGo,
  browserOpenPrivate,
  browserPlace,
  browserStep,
  subscribeBrowser,
} from "../lib/tauri";
import { DialogCard, Trouble } from "./BrowserPane";
import { PLAIN_BUTTON } from "./ProviderButtons";
import { SignInCode } from "./SignInCode";

interface Page {
  id: string;
  url: string;
  /** There is something to see. */
  ready: boolean;
  canGoBack: boolean;
  failed: string | null;
  /** It wanted to open another window, and could not. */
  blocked: boolean;
  dialog: BrowserDialog | null;
}

const blank = (id: string, url: string): Page => ({ id, url, ready: false, canGoBack: false, failed: null, blocked: false, dialog: null });

let opened = 0;

/**
 * The page of a provider, in Sangi's own browser. It keeps nothing, belongs to no session, and no
 * agent can see it.
 */
export function SignInWindow({
  url,
  code,
  name,
  other,
  onAddress,
  onSwitch,
  onClose,
}: {
  url: string;
  code: string;
  name: string;
  /** The browser that can take over. */
  other: string;
  /** It ended at an address that is meant for a program. */
  onAddress: (url: string) => void;
  onSwitch: () => void;
  onClose: () => void;
}) {
  const [pages, setPages] = useState<Page[]>([]);
  const pagesRef = useRef(pages);
  const change = useCallback((next: (cur: Page[]) => Page[]) => {
    pagesRef.current = next(pagesRef.current);
    setPages(pagesRef.current);
  }, []);
  const addressRef = useRef(onAddress);
  addressRef.current = onAddress;
  const box = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  useCover(cover);
  useEffect(() => box.current?.focus(), []);

  useEffect(() => {
    const first = `sign-in-${++opened}`;
    let gone = false;
    let unlisten: (() => void) | undefined;
    const patch = (id: string, to: Partial<Page>) =>
      change((cur) => cur.map((p) => (p.id === id ? { ...p, ...to } : p)));
    change(() => [blank(first, url)]);
    void subscribeBrowser(({ page: id, kind, data }) => {
      const d = (data ?? {}) as Record<string, unknown>;
      if (kind === "popup") {
        if (!pagesRef.current.some((p) => p.id === d.opener)) return;
        return change((cur) => [...cur, blank(id, String(d.url || "about:blank"))]);
      }
      if (!pagesRef.current.some((p) => p.id === id)) return;
      if (kind === "state") patch(id, { url: String(d.url ?? ""), canGoBack: d.canGoBack === true });
      else if (kind === "loading") patch(id, { failed: null, blocked: false });
      else if (kind === "popup-blocked") patch(id, { blocked: true });
      else if (kind === "loaded") {
        patch(id, { ready: true, failed: d.ok === true ? null : whyFailed(Number(d.status)) });
      } else if (kind === "crashed") patch(id, { failed: "The page stopped working", dialog: null });
      else if (kind === "closed" && id !== first) {
        change((cur) => cur.filter((p) => p.id !== id));
        void browserClose(id).catch(() => {});
      } else if (kind === "ends-at") addressRef.current(String(data));
      else if (kind === "cdp") {
        const params = (d.params ?? {}) as Record<string, unknown>;
        if (d.method === "Page.domContentEventFired") patch(id, { ready: true });
        else if (d.method === "Page.javascriptDialogClosed") patch(id, { dialog: null });
        else if (d.method === "Page.javascriptDialogOpening") {
          const dialog = {
            type: String(params.type),
            message: String(params.message),
            suggested: String(params.defaultPrompt ?? ""),
          };
          patch(id, { dialog, ready: true });
        }
      }
    }).then((stop) => {
      if (gone) return stop();
      unlisten = stop;
      browserOpenPrivate(first, url).then(
        () => gone && void browserClose(first).catch(() => {}),
        (err) => patch(first, { ready: true, failed: String(err) })
      );
    });
    return () => {
      gone = true;
      unlisten?.();
      for (const p of pagesRef.current) void browserClose(p.id).catch(() => {});
    };
  }, [change, url]);

  const page = pages[pages.length - 1];
  const shown = page?.ready && !page.failed ? page.id : null;

  // The page is drawn above everything, right where the empty space for it is
  const last = useRef("");
  const settle = useCallback(() => {
    const room = slot.current?.getBoundingClientRect();
    if (!room) return;
    const rect = { x: room.x, y: room.y, width: room.width, height: room.height };
    const all = pagesRef.current;
    const next = JSON.stringify([shown, rect, window.devicePixelRatio, all.map((p) => p.id)]);
    if (next === last.current) return;
    last.current = next;
    for (const p of all) void browserPlace(p.id, rect, p.id !== shown).catch(() => {});
  }, [shown]);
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
  useEffect(() => {
    if (shown) void browserStep(shown, "focus").catch(() => {});
  }, [shown]);

  const site = siteOf(page?.url ?? url) ?? siteOf(url) ?? "";
  const step = (action: "back" | "reload") => page && void browserStep(page.id, action).catch(() => {});
  const icon =
    "rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-35";

  return createPortal(
    <div ref={cover} className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-2 md:p-5">
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`Sign in to ${name}`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (isImeKey(e)) return;
          if (e.key === "Escape") {
            takeKey(e);
            onClose();
          } else if (e.key === "Tab") {
            const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("button:enabled, input")];
            const at = stops.indexOf(document.activeElement as HTMLElement);
            takeKey(e);
            stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
          }
        }}
        style={{ boxShadow: "var(--shadow-popover)", outline: "none" }}
        className="flex h-full max-h-[780px] w-full max-w-[600px] flex-col overflow-hidden rounded-t-2xl bg-[var(--bg-surface)]"
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] p-2">
          <button type="button" aria-label="Back" title="Back" className={icon} disabled={!page?.canGoBack} onClick={() => step("back")}>
            <ArrowLeft className="size-4" strokeWidth={1.65} />
          </button>
          <button type="button" aria-label="Reload" title="Reload" className={icon} onClick={() => step("reload")}>
            <RotateCw className="size-3.5" strokeWidth={1.75} />
          </button>
          <span
            title={page?.url}
            className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 text-caption text-[var(--text-secondary)]"
          >
            {(page?.url ?? url).startsWith("https:") && (
              <Lock aria-label="Secure connection" className="size-3 shrink-0" strokeWidth={1.75} />
            )}
            <span className="truncate">{site.replace(/^https?:\/\//, "")}</span>
          </span>
          <button type="button" className={PLAIN_BUTTON} onClick={onSwitch}>
            Use {other} instead
          </button>
          <button type="button" aria-label="Close" title="Close (Esc)" className={icon} onClick={onClose}>
            <X className="size-4" strokeWidth={1.65} />
          </button>
        </div>
        {code && (
          <div className="shrink-0 border-b border-[var(--border-subtle)] px-4 py-2.5">
            <SignInCode code={code} />
          </div>
        )}
        {refusesApps(page?.url ?? "") && (
          <p role="status" className="shrink-0 border-b border-[var(--border-subtle)] px-4 py-2.5 text-caption leading-relaxed text-[var(--text-secondary)]">
            Google may refuse to sign you in inside an app. If it does, go on in {other}.
          </p>
        )}
        {page?.blocked && (
          <p role="status" className="shrink-0 border-b border-[var(--border-subtle)] px-4 py-2.5 text-caption leading-relaxed text-[var(--text-secondary)]">
            This page tried to open another window, which did not work here. If it does not go on, use {other} instead.
          </p>
        )}
        {page?.dialog && (
          <DialogCard
            key={`${page.id} ${page.dialog.message}`}
            dialog={page.dialog}
            site={site.replace(/^https?:\/\//, "")}
            onAnswer={(accept, promptText) => {
              const { id } = page;
              change((cur) => cur.map((p) => (p.id === id ? { ...p, dialog: null } : p)));
              void browserCdp(id, "Page.handleJavaScriptDialog", { accept, promptText }).catch(() => {});
            }}
          />
        )}
        <div ref={slot} className="min-h-0 flex-1">
          {page?.failed ? (
            <Trouble
              title="Could not open the page"
              detail={`${page.failed[0].toUpperCase()}${page.failed.slice(1)}${/[.?]$/.test(page.failed) ? "" : "."}`}
              onRetry={() => void browserGo(page.id, page.url || url).catch(() => {})}
            />
          ) : (
            !shown && (
              <p role="status" className="flex h-full items-center justify-center text-body text-[var(--text-muted)]">
                Opening the page…
              </p>
            )
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
