export const CLIENTS = ["Codex", "Claude Code", "agy", "Generic MCP"] as const;
export type Client = typeof CLIENTS[number];

export interface McpSetup {
  command: string;
  args: string[];
  windows: boolean;
  agy?: string | null;
  claude?: string | null;
}

export function setupFor(client: Client, setup: McpSetup): string {
  const { command, args, windows } = setup;
  if (client === "Generic MCP") {
    return JSON.stringify({ mcpServers: { sangi: { command, args } } }, null, 2);
  }
  const quote = (s: string) => "'" + s.replaceAll("'", windows ? "''" : "'\\''") + "'";
  const executable = (name: "agy" | "claude") =>
    setup[name] ? (windows ? "& " : "") + quote(setup[name]) : name;
  const prefix = client === "Codex" ? "codex mcp add sangi"
    : client === "Claude Code" ? executable("claude") + " mcp add --scope user --transport stdio sangi"
    : executable("agy") + " mcp add sangi";
  return prefix + " -- " + [command, ...args].map(quote).join(" ");
}
