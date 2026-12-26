export function formatTokens(n: number | undefined | null): string {
  if (!n || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** Context windows are round numbers: 272000 → "272k", 1000000 → "1M". */
export function formatContextWindow(n: number | undefined | null): string {
  if (!n || n <= 0) return "";
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function formatCost(cost: number | undefined | null): string {
  if (!cost || cost <= 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(3)}`;
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

/** What the engine says about itself, for people who know it as Sangi. */
export const inSangi = (text: string) => text.replace(/\bOh My Pi\b( \(omp\))?|\bomp\b(?!\/|\.| login)/gi, "Sangi");

/** Whether something has only now appeared, so that restored history does not animate. */
export const justNow = (ts: number) => Date.now() - ts < 1500;

export function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function baseName(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  const idx = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return idx >= 0 ? normalized.slice(idx + 1) : normalized || path;
}

export interface ParsedDiffLine {
  type: "add" | "del" | "context" | "hunk" | "meta";
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface SplitDiffRow {
  left?: ParsedDiffLine;
  right?: ParsedDiffLine;
  meta?: ParsedDiffLine;
}

export function buildSplitRows(lines: ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === "meta" || cur.type === "hunk") {
      rows.push({ meta: cur });
      i++;
      continue;
    }
    if (cur.type === "context") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].type === "add") adds.push(lines[i++]);
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

export function parseUnifiedDiff(diffText: string): ParsedDiffLine[] {
  const lines = diffText.split(/\r?\n/);
  const result: ParsedDiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;

  // omp's edit tool numbers every line ("-2|old", "+2|new", " 3|same") and has no hunks.
  const body = lines.filter((l) => l.length > 0);
  const numbered = /^([ +-])\s*(\d+)\|(.*)$/;
  if (body.some((l) => numbered.test(l)) && !body.some((l) => l.startsWith("@@"))) {
    return body.map((line): ParsedDiffLine => {
      const m = line.match(numbered);
      if (!m) return { type: "hunk", text: line.trim() };
      const num = parseInt(m[2], 10);
      if (m[1] === "+") return { type: "add", newLine: num, text: m[3] };
      if (m[1] === "-") return { type: "del", oldLine: num, text: m[3] };
      return { type: "context", oldLine: num, newLine: num, text: m[3] };
    });
  }

  for (const line of lines) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode")
    ) {
      result.push({ type: "meta", text: line });
      continue;
    }

    if (line.startsWith("@@")) {
      const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        oldNum = parseInt(m[1], 10);
        newNum = parseInt(m[2], 10);
      }
      result.push({ type: "hunk", text: line });
      continue;
    }

    if (line.startsWith("+")) {
      result.push({ type: "add", newLine: newNum++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      result.push({ type: "del", oldLine: oldNum++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      result.push({
        type: "context",
        oldLine: oldNum++,
        newLine: newNum++,
        text: line.slice(1),
      });
    } else if (line.length > 0) {
      result.push({ type: "context", text: line });
    }
  }

  return result;
}

export function parseExtraEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq > 0) {
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (key) out[key] = val;
    }
  }
  return out;
}
