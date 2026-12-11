import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  SANGI_TERM_THEME_DARK,
  SANGI_TERM_THEME_LIGHT,
  mergeAppSettings,
} from "../lib/brandThemes";
import {
  detectInstalledAgents,
  getDefaultWorkspaceDir,
  getGitDiff,
  getGitStatus,
  getProvidersStatus,
  gitCommitDiff,
  gitListBranches,
  gitListWorktrees,
  gitRecentCommits,
  isTauriRuntime,
  listInstructionDocs,
  listMcpServers,
  listSavedSessions,
  listSkills,
  listWorkspaceArtifacts,
  ompDetect,
  probeLocalLlms,
  readModelsYml,
  searchWorkspaceFiles,
  subscribeOmpEvents,
  subscribePtyEvents,
} from "../lib/tauri";

describe("Sangi-omp brand palettes & settings schema", () => {
  test("dark and light terminal palettes define all 16 ANSI colors plus Ember cursor", () => {
    const requiredKeys = [
      "background",
      "foreground",
      "cursor",
      "cursorAccent",
      "selectionBackground",
      "black",
      "brightBlack",
      "red",
      "brightRed",
      "green",
      "brightGreen",
      "yellow",
      "brightYellow",
      "blue",
      "brightBlue",
      "magenta",
      "brightMagenta",
      "cyan",
      "brightCyan",
      "white",
      "brightWhite",
    ] as const;

    for (const key of requiredKeys) {
      expect(SANGI_TERM_THEME_DARK[key]).toBeTruthy();
      expect(SANGI_TERM_THEME_LIGHT[key]).toBeTruthy();
    }
    // Distinct obsidian dark vs alabaster light backgrounds
    expect(SANGI_TERM_THEME_DARK.background).not.toBe(SANGI_TERM_THEME_LIGHT.background);
    // Warm ember cursors
    expect(SANGI_TERM_THEME_DARK.cursor).toBe("#e86f4a");
    expect(SANGI_TERM_THEME_LIGHT.cursor).toBe("#d95b34");
  });

  test("DEFAULT_SETTINGS provides cohesive Sangi-omp defaults and mergeAppSettings clamps sizes", () => {
    expect(DEFAULT_SETTINGS.brandAccent).toBe("ember");
    expect(DEFAULT_SETTINGS.watermarkEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.watermarkAnimated).toBe(true);
    expect(DEFAULT_SETTINGS.defaultPermissionMode).toBe("ask");

    expect(mergeAppSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeAppSettings(undefined)).toEqual(DEFAULT_SETTINGS);

    const merged = mergeAppSettings({
      brandAccent: "jade",
      chatFontSize: 99,
      codeFontSize: 2,
      terminalFontSize: Number.NaN,
      sendWithCmdEnter: true,
    });
    expect(merged.brandAccent).toBe("jade");
    expect(merged.chatFontSize).toBe(20);
    expect(merged.codeFontSize).toBe(10);
    expect(merged.terminalFontSize).toBe(DEFAULT_SETTINGS.terminalFontSize);
    expect(merged.sendWithCmdEnter).toBe(true);
  });
});

describe("Tauri IPC bridge browser-safe fallbacks", () => {
  test("isTauriRuntime returns false outside Tauri webview", () => {
    expect(isTauriRuntime()).toBe(false);
  });

  test("omp, session, workspace, git, manage, and provider calls degrade cleanly outside Tauri", async () => {
    expect(await ompDetect()).toMatchObject({ found: false, path: null });
    expect(await getDefaultWorkspaceDir()).toBe(".");
    expect(await listSavedSessions()).toEqual([]);
    expect(await searchWorkspaceFiles("/tmp", "app")).toEqual([]);

    expect(await getGitStatus("/tmp")).toMatchObject({
      isGitRepo: false,
      branch: null,
      files: [],
      ahead: 0,
      behind: 0,
    });
    expect(await getGitDiff("/tmp")).toBe("");
    expect(await gitListBranches("/tmp")).toEqual([]);
    expect(await gitRecentCommits("/tmp")).toEqual([]);
    expect(await gitCommitDiff("/tmp", "HEAD")).toBe("");
    expect(await gitListWorktrees("/tmp")).toEqual([]);

    expect(await listMcpServers("/tmp")).toEqual([]);
    expect(await listSkills("/tmp")).toEqual([]);
    expect(await listInstructionDocs("/tmp")).toEqual([]);
    expect(await listWorkspaceArtifacts("/tmp")).toEqual([]);

    expect(await getProvidersStatus()).toMatchObject({
      ompFound: false,
      totalModels: 0,
      providers: [],
    });
    expect(await probeLocalLlms()).toEqual([]);
    expect(await detectInstalledAgents()).toEqual([]);
    expect(await readModelsYml()).toEqual(["~/.omp/agent/models.yml", "providers:\n"]);

    // Event subscriptions return no-op cleanup functions without throwing
    const unsubOmp = await subscribeOmpEvents(() => {}, () => {}, () => {});
    const unsubPty = await subscribePtyEvents(() => {}, () => {});
    expect(typeof unsubOmp).toBe("function");
    expect(typeof unsubPty).toBe("function");
    unsubOmp();
    unsubPty();
  });
});
