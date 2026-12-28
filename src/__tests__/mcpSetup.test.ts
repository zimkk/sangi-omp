import { expect, test } from "bun:test";
import { setupFor } from "../lib/mcpSetup";

const config = {
  windows: true,
  command: "C:\\Users\\O'Neil\\Sangi App\\sangi-omp.exe",
  args: ["--mcp", "C:\\Data & Work\\profile"],
  agy: "C:\\My Programs\\agy.exe",
};

test("CLI registrations preserve stdio arguments and quote PowerShell paths", () => {
  const args = " -- 'C:\\Users\\O''Neil\\Sangi App\\sangi-omp.exe' '--mcp' 'C:\\Data & Work\\profile'";
  expect(setupFor("Codex", config)).toBe("codex mcp add sangi" + args);
  expect(setupFor("Claude Code", config)).toBe("claude mcp add --scope user --transport stdio sangi" + args);
  expect(setupFor("agy", config)).toBe("& 'C:\\My Programs\\agy.exe' mcp add sangi" + args);
});

test("POSIX shells preserve apostrophes and generic JSON has no client-specific metadata", () => {
  const setup = { ...config, windows:false, command:"/opt/O'Neil/Sangi", args:["--mcp","/home/Dev Box"] };
  expect(setupFor("Codex",setup)).toBe("codex mcp add sangi -- '/opt/O'\\''Neil/Sangi' '--mcp' '/home/Dev Box'");
  expect(JSON.parse(setupFor("Generic MCP",setup))).toEqual({
    mcpServers: { sangi: { command: setup.command, args: setup.args } },
  });
});
