import React, { useMemo } from "react";
import { findLinks } from "../lib/terminalLinks";
import { useOpenLink } from "../store/useOpenLink";

/** Where a click was. One with the keyboard is below its link. */
export const placeOf = (e: React.MouseEvent) => {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const { left, bottom } = e.currentTarget.getBoundingClientRect();
  return { x: left, y: bottom };
};

/** A link to a web page. A plain one would replace the app itself with the page. */
export function WebLink({ href, children }: { href?: string; children: React.ReactNode }) {
  const { openLink } = useOpenLink();
  return (
    <a
      href={href}
      title={href}
      className="cursor-pointer text-[var(--brand)] underline decoration-from-font underline-offset-2"
      onClick={(e) => {
        e.preventDefault();
        if (href) openLink(href, placeOf(e), e.ctrlKey || e.metaKey ? "now" : "click");
      }}
      onContextMenu={(e) => {
        if (!href || !/^https?:/i.test(href)) return;
        e.preventDefault();
        openLink(href, placeOf(e), "menu");
      }}
    >
      {children}
    </a>
  );
}

/** For an element with links in ready-made HTML, which would replace the app itself with the page. */
export function useLinksInside() {
  const { openLink } = useOpenLink();
  const follow = (e: React.MouseEvent, how: "click" | "menu") => {
    const link = (e.target as Element).closest("a");
    if (!link) return;
    e.preventDefault();
    const at = e.clientX || e.clientY ? placeOf(e) : placeOf({ ...e, currentTarget: link });
    openLink(link.href, at, how === "click" && (e.ctrlKey || e.metaKey) ? "now" : how);
  };
  return {
    onClick: (e: React.MouseEvent) => follow(e, "click"),
    onContextMenu: (e: React.MouseEvent) => follow(e, "menu"),
  };
}

/** Text as it is, with the web addresses in it as links. */
export function LinkedText({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: React.ReactNode[] = [];
    let end = 0;
    for (const { start, text: found, url } of findLinks(text)) {
      if (start > end) out.push(text.slice(end, start));
      out.push(
        <WebLink key={start} href={url}>
          {found}
        </WebLink>
      );
      end = start + found.length;
    }
    if (end < text.length) out.push(text.slice(end));
    return out;
  }, [text]);
  return <>{parts}</>;
}
