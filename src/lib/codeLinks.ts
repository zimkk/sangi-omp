import { findLinks } from "./terminalLinks";

/**
 * Makes the web addresses in highlighted code links. `markup` is `code` with elements around parts
 * of it, which can begin or end in the middle of an address.
 */
export function linkMarkup(markup: string, code: string): string {
  const links = findLinks(code);
  if (links.length === 0) return markup;
  const quoted = (url: string) => url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  let at = 0;
  let next = 0;
  return markup.replace(/<[^>]+>|&#?\w+;|[^<&]+/g, (piece) => {
    if (piece[0] === "<") return piece;
    // An escaped character stands for one, and is never split
    const size = piece[0] === "&" ? 1 : piece.length;
    let out = "";
    let from = 0;
    while (from < size) {
      while (next < links.length && links[next].start + links[next].text.length <= at + from) next++;
      const link = links[next];
      const inside = link !== undefined && link.start <= at + from;
      const end = Math.min(size, (inside ? link.start + link.text.length : (link?.start ?? Infinity)) - at);
      const part = piece[0] === "&" ? piece : piece.slice(from, end);
      out += inside ? `<a href="${quoted(link.url)}">${part}</a>` : part;
      from = end;
    }
    at += size;
    return out;
  });
}
