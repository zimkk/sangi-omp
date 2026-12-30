import type { IBuffer, IBufferRange, IDisposable, ILink, Terminal } from "@xterm/xterm";
import { isMacPlatform } from "./platform";

// Up to spaces, quotes, brackets that hold an address, the lines boxes are drawn with, the marks
// of other scripts, the second half of a Markdown link, and the next address of a list
const ADDRESS =
  /(?:https?:\/\/|www\.(?=[a-z0-9-]+\.)|(?<![\w.@/:-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?=:\d))(?:(?!\]\(|,https?:\/\/)[^\s"'`<>{}|\\^\u2500-\u259f\u2018-\u201f\u2026\u3001-\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f])*/gi;
/** Longer than any address worth opening, and short enough to look through while hovering. */
const LONGEST = 8192;

export interface FoundLink {
  start: number;
  text: string;
  url: string;
}

/** Without the end of the sentence, or the bracket, that it stands in. */
function trimmed(text: string): string {
  // How many more of each bracket are closed than opened
  const count = (c: string) => text.split(c).length;
  const extra: Record<string, number> = { ")": count(")") - count("("), "]": count("]") - count("[") };
  let end = text.length;
  for (; end > 0; end--) {
    const last = text[end - 1];
    if (/[.,:;!?*]/.test(last)) continue;
    if (!(extra[last] > 0)) break;
    extra[last]--;
  }
  return text.slice(0, end);
}

/** What to open for an address as a program prints it; null for what is no web address. */
export function linkAddress(text: string): string | null {
  const full = /^https?:\/\//i.test(text)
    ? text.replace(/^\w+/, (scheme) => scheme.toLowerCase())
    : `${/^www\./i.test(text) ? "https" : "http"}://${text}`;
  // Servers print where they listen, and nothing can be opened at "everywhere"
  const url = full.replace(/^(https?:\/\/)(?:0\.0\.0\.0|\[::\])(?=[:/?#]|$)/i, "$1localhost");
  try {
    return new URL(url).hostname ? url : null;
  } catch {
    return null;
  }
}

export function findLinks(line: string): FoundLink[] {
  return [...line.matchAll(ADDRESS)].flatMap((match) => {
    const text = trimmed(match[0]);
    const url = linkAddress(text);
    return url ? [{ start: match.index, text, url }] : [];
  });
}

/** The links on a row of the terminal (from 1), also those that go on over several rows. */
export function linksAt(buffer: IBuffer, row: number): Array<{ range: IBufferRange; url: string }> {
  let first = row - 1;
  let last = row - 1;
  const width = buffer.getLine(first)?.length ?? 0;
  const most = Math.ceil(LONGEST / Math.max(width, 1));
  while (row - 1 - first < most && buffer.getLine(first)?.isWrapped) first--;
  while (last - (row - 1) < most && buffer.getLine(last + 1)?.isWrapped) last++;

  let text = "";
  const cells: Array<{ x: number; y: number; width: number }> = [];
  for (let y = first; y <= last; y++) {
    const line = buffer.getLine(y);
    for (let x = 0; line && x < line.length; x++) {
      const cell = line.getCell(x);
      const wide = cell?.getWidth() ?? 0;
      // The second half of a wide character
      if (!cell || wide === 0) continue;
      const chars = cell.getChars();
      // Left empty because a wide character did not fit
      if (!chars && x === line.length - 1 && y < last) continue;
      for (const _ of (chars || " ").split("")) cells.push({ x: x + 1, y: y + 1, width: wide });
      text += chars || " ";
    }
  }
  return findLinks(text).flatMap(({ start, text: found, url }) => {
    const from = cells[start];
    const to = cells[start + found.length - 1];
    if (to.y < row || from.y > row) return [];
    return [{ url, range: { start: { x: from.x, y: from.y }, end: { x: to.x + to.width - 1, y: to.y } } }];
  });
}

/**
 * Makes addresses in a terminal links. With Ctrl, or ⌘ on a Mac, a click opens them right away.
 * Programs that use the mouse themselves get every other click.
 */
export function addTerminalLinks(
  term: Terminal,
  { open }: { open: (url: string, at: { x: number; y: number }, now: boolean) => void }
): IDisposable {
  const mac = isMacPlatform();
  const held = (e: MouseEvent | KeyboardEvent) => (mac ? e.metaKey : e.ctrlKey);
  const free = () => term.modes.mouseTrackingMode === "none";
  let leave = () => {};
  const hover = (event: MouseEvent, url: string, link?: ILink) => {
    leave();
    const at = term.element;
    const direct = `${mac ? "⌘" : "Ctrl"}+click`;
    if (at) at.title = `${url}\n${free() ? `Click to open, ${direct} to open it right away` : `${direct} to open`}`;
    const point = (e: MouseEvent | KeyboardEvent) => {
      if (link?.decorations) link.decorations.pointerCursor = free() || held(e);
    };
    // The terminal starts following the decorations once this returns
    let over = true;
    queueMicrotask(() => over && point(event));
    // Before the terminal takes the key
    window.addEventListener("keydown", point, true);
    window.addEventListener("keyup", point, true);
    leave = () => {
      over = false;
      window.removeEventListener("keydown", point, true);
      window.removeEventListener("keyup", point, true);
      at?.removeAttribute("title");
      leave = () => {};
    };
  };
  const activate = (event: MouseEvent, url: string) => {
    if (event.button !== 0) return;
    const now = held(event);
    // Whoever drags over an address wants to copy it
    if (now || (free() && !term.hasSelection())) open(url, { x: event.clientX, y: event.clientY }, now);
  };

  // Links a program marks as such can show any text, so the hint says where they lead
  term.options.linkHandler = {
    activate: (event, text) => {
      const url = /^https?:/i.test(text) && linkAddress(text);
      if (url) activate(event, url);
    },
    hover: (event, text) => hover(event, linkAddress(text) ?? text),
    leave: () => leave(),
  };
  const provider = term.registerLinkProvider({
    provideLinks(row, callback) {
      const links = linksAt(term.buffer.active, row).map(({ range, url }) => {
        const link: ILink = {
          range,
          text: url,
          decorations: { underline: true, pointerCursor: false },
          activate: (event) => activate(event, url),
          hover: (event) => hover(event, url, link),
          leave: () => leave(),
        };
        return link;
      });
      callback(links.length ? links : undefined);
    },
  });
  return {
    dispose() {
      leave();
      provider.dispose();
    },
  };
}
