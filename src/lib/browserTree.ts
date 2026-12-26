/** Reads a page the way a screen reader does, which is short and names what can be used. */

interface AXValue {
  value?: unknown;
}

export interface AXNode {
  nodeId: string;
  ignored?: boolean;
  role?: AXValue;
  name?: AXValue;
  value?: AXValue;
  description?: AXValue;
  properties?: Array<{ name: string; value: AXValue }>;
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

export interface TreeLine {
  depth: number;
  role: string;
  name: string;
  detail: string;
  /** The DOM node behind it. */
  node?: number;
  /** A frame, whose content is a document of its own. */
  frame?: boolean;
}

/** Say nothing by themselves; what is in them counts. */
const HOLLOW = new Set(["none", "generic", "InlineTextBox", "LineBreak", "presentation", "GenericContainer"]);
const FRAMES = new Set(["Iframe", "IframePresentational"]);
const NAMES: Record<string, string> = { StaticText: "text", RootWebArea: "page", Iframe: "frame", IframePresentational: "frame" };
/** What can be clicked, typed into or chosen. */
export const USABLE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider",
  "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "treeitem", "listbox",
]);

const text = (v?: AXValue) => (v?.value === undefined || v.value === null ? "" : String(v.value).replace(/\s+/g, " ").trim());
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

function details(node: AXNode, name: string): string {
  const prop = (key: string) => node.properties?.find((p) => p.name === key)?.value?.value;
  const parts: string[] = [];
  const value = text(node.value);
  if (value && value !== name) parts.push(`value="${cut(value, 200)}"`);
  if (prop("level") !== undefined) parts.push(`level ${prop("level")}`);
  for (const key of ["checked", "pressed"]) {
    const state = prop(key);
    if (state !== undefined) parts.push(state === "mixed" ? `partly ${key}` : String(state) === "true" ? key : `not ${key}`);
  }
  if (prop("expanded") !== undefined) parts.push(prop("expanded") ? "expanded" : "collapsed");
  for (const key of ["selected", "disabled", "readonly", "required", "focused", "modal", "busy"]) {
    if (prop(key) === true) parts.push(key);
  }
  const invalid = prop("invalid");
  if (invalid && String(invalid) !== "false") parts.push("invalid");
  const url = prop("url");
  if (typeof url === "string" && url && text(node.role) === "link") parts.push(`→ ${cut(url, 160)}`);
  const about = text(node.description);
  if (about && about !== name) parts.push(`(${cut(about, 160)})`);
  return parts.join(" ");
}

/** The lines of one document. `within` narrows it to one node and what is in it. */
export function treeLines(nodes: AXNode[], within?: number): TreeLine[] {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = within === undefined ? nodes.find((n) => !n.parentId) ?? nodes[0] : nodes.find((n) => n.backendDOMNodeId === within);
  if (!root) return [];
  const lines: TreeLine[] = [];
  const walk = (node: AXNode, depth: number, above: string) => {
    const role = text(node.role);
    const name = text(node.name);
    const below = (d: number, named: string) =>
      node.childIds?.forEach((id) => {
        const child = byId.get(id);
        if (child) walk(child, d, named);
      });
    if (node.ignored || (HOLLOW.has(role) && !name) || !role) return below(depth, above);
    if (HOLLOW.has(role) && role !== "generic") return;
    // Text that already names what it is in
    if (role === "StaticText") {
      if (!name || above.includes(name)) return;
      lines.push({ depth, role: "text", name: cut(name, 1000), detail: "", node: node.backendDOMNodeId });
      return;
    }
    const isRoot = role === "RootWebArea";
    if (!isRoot) {
      lines.push({
        depth,
        role: NAMES[role] ?? role,
        name: cut(name, 300),
        detail: details(node, name),
        node: node.backendDOMNodeId,
        frame: FRAMES.has(role) || undefined,
      });
    }
    below(isRoot ? depth : depth + 1, isRoot ? "" : name);
  };
  walk(root, 0, "");
  return lines;
}

/** Short names for the nodes of a page, which stay the same as long as its document does. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Everything else speaks of CSS pixels, but what to capture is in those of the zoomed page. */
export const captureClip = (box: Box, view: { zoom?: number }): Box => {
  const zoom = view.zoom || 1;
  return { x: box.x * zoom, y: box.y * zoom, width: box.width * zoom, height: box.height * zoom };
};

export class Refs {
  private readonly byNode = new Map<number, string>();
  private readonly byRef = new Map<string, number>();
  /** What the elements were called when they were last printed. */
  readonly names = new Map<number, string>();

  of(node: number): string {
    let ref = this.byNode.get(node);
    if (!ref) {
      ref = `e${this.byNode.size + 1}`;
      this.byNode.set(node, ref);
      this.byRef.set(ref, node);
    }
    return ref;
  }

  node(ref: string): number | undefined {
    return this.byRef.get(ref.trim().replace(/^\[|\]$/g, ""));
  }
}

const print = (line: TreeLine, refs: Refs, depth: number) => {
  if (line.node !== undefined) refs.names.set(line.node, line.name);
  return [
    `${"  ".repeat(depth)}- ${line.role}`,
    line.name && `"${line.name.replace(/"/g, "'")}"`,
    line.node !== undefined && `[${refs.of(line.node)}]`,
    line.detail,
  ]
    .filter(Boolean)
    .join(" ");
};

/** The page as text, cut where it gets too long for a chat. */
export function printTree(lines: TreeLine[], refs: Refs, limit: number, find = ""): string {
  const wanted = find.toLowerCase();
  const shown = wanted
    ? lines.filter((l) => `${l.role} ${l.name} ${l.detail}`.toLowerCase().includes(wanted))
    : lines;
  if (shown.length === 0) return wanted ? `Nothing on the page matches "${find}".` : "The page is empty.";
  const out: string[] = [];
  let size = 0;
  for (const [i, line] of shown.entries()) {
    const row = print(line, refs, wanted ? 0 : line.depth);
    if (size + row.length > limit) {
      out.push(`… ${shown.length - i} more lines. Read one part with \`ref\`, or search with \`find\`.`);
      break;
    }
    out.push(row);
    size += row.length + 1;
  }
  return out.join("\n");
}

/** The nodes a text names, those that can be used first. */
export function matching(lines: TreeLine[], name: string): TreeLine[] {
  const want = name.replace(/\s+/g, " ").trim().toLowerCase();
  const has = (test: (n: string) => boolean) => {
    const hits = lines.filter((l) => l.node !== undefined && l.name && test(l.name.toLowerCase()));
    const usable = hits.filter((l) => USABLE.has(l.role));
    return usable.length > 0 ? usable : hits;
  };
  const exact = has((n) => n === want);
  return exact.length > 0 ? exact : has((n) => n.includes(want));
}
