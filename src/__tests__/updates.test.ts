import { describe, expect, test } from "bun:test";
import pkg from "../../package.json";
import tauriConf from "../../src-tauri/tauri.conf.json";
import { cleanVersion, isNewerVersion } from "../lib/updates";

describe("update checks", () => {
  test("cleanVersion finds the version in tags and CLI output", () => {
    expect(cleanVersion("v0.1.1")).toBe("0.1.1");
    expect(cleanVersion("omp v19.9.0-canary.2")).toBe("19.9.0-canary.2");
    expect(cleanVersion("custom build")).toBeNull();
    expect(cleanVersion(null)).toBeNull();
  });

  test("isNewerVersion compares numerically, not as text", () => {
    expect(isNewerVersion("0.1.10", "0.1.9")).toBe(true);
    expect(isNewerVersion("0.2.0", "0.1.9")).toBe(true);
    expect(isNewerVersion("0.1.1", "0.1.1")).toBe(false);
    expect(isNewerVersion("0.1.0", "0.1.1")).toBe(false);
    expect(isNewerVersion("1.0.0", "1.0.0-beta.1")).toBe(true);
    expect(isNewerVersion("1.0.0-beta.1", "1.0.0")).toBe(false);
    expect(isNewerVersion("1.0.0-beta.10", "1.0.0-beta.9")).toBe(true);
  });

  test("the version the app compares with is the one it is built as", () => {
    expect(pkg.version).toBe(tauriConf.version);
  });
});
