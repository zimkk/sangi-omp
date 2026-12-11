import { describe, expect, test } from "bun:test";
import { OmpInstallGuard, resolveOmpSetupGateMode } from "../lib/ompSetup";
import type { OmpDetectResult } from "../types/omp";

const INSTALLED_COMPATIBLE: OmpDetectResult = {
  found: true,
  path: "/Users/zimkk/.local/bin/omp",
  version: "omp v19.4.11",
  compatible: true,
  minVersion: "19.0.0",
  recommendedVersion: "19.4.11",
  error: null,
};

const MISSING_OMP: OmpDetectResult = {
  found: false,
  path: null,
  version: null,
  compatible: false,
  minVersion: "19.0.0",
  recommendedVersion: "19.4.11",
  error: "not found",
};

const OLD_INCOMPATIBLE_OMP: OmpDetectResult = {
  found: true,
  path: "/usr/local/bin/omp",
  version: "omp v18.2.0",
  compatible: false,
  minVersion: "19.0.0",
  recommendedVersion: "19.4.11",
  error: null,
};

describe("resolveOmpSetupGateMode (automatic omp prerequisite check)", () => {
  test("automatically skips installer when compatible omp is already installed", () => {
    expect(resolveOmpSetupGateMode(INSTALLED_COMPATIBLE, true, false)).toBe("hidden");
  });

  test("triggers automatic omp installation when omp is missing in Tauri desktop app", () => {
    expect(resolveOmpSetupGateMode(MISSING_OMP, true, false)).toBe("install_missing");
  });

  test("recommends upgrade when installed omp is below minimum compatible version", () => {
    expect(resolveOmpSetupGateMode(OLD_INCOMPATIBLE_OMP, true, false)).toBe("upgrade_recommended");
  });

  test("stays hidden outside Tauri desktop runtime or after user dismissal", () => {
    expect(resolveOmpSetupGateMode(MISSING_OMP, false, false)).toBe("hidden");
    expect(resolveOmpSetupGateMode(MISSING_OMP, true, true)).toBe("hidden");
    expect(resolveOmpSetupGateMode(null, true, false)).toBe("hidden");
  });
});

describe("OmpInstallGuard (StrictMode-safe single-run installer guard)", () => {
  test("runs automatic installation strictly once even if effect double-fires", () => {
    const guard = new OmpInstallGuard();
    const first = guard.beginAutoAttempt();
    expect(first).toBe(1);
    expect(guard.isRunning()).toBe(true);

    // Second auto attempt from StrictMode or re-render is rejected
    expect(guard.beginAutoAttempt()).toBeNull();
    // Manual retry while already running is also rejected
    expect(guard.beginManualRetry()).toBeNull();

    expect(guard.markSucceeded(first!)).toBe(true);
    expect(guard.isRunning()).toBe(false);
    // After success, auto-attempt never re-triggers
    expect(guard.beginAutoAttempt()).toBeNull();
  });

  test("allows explicit manual retry after an installation failure", () => {
    const guard = new OmpInstallGuard();
    const first = guard.beginAutoAttempt();
    expect(first).toBe(1);
    expect(guard.markFailed(first!)).toBe(true);
    expect(guard.isRunning()).toBe(false);

    // Auto attempt still will not spam-loop on failure
    expect(guard.beginAutoAttempt()).toBeNull();

    // Explicit user click on Retry starts attempt #2
    const retry = guard.beginManualRetry();
    expect(retry).toBe(2);
    expect(guard.isRunning()).toBe(true);
    expect(guard.markSucceeded(retry!)).toBe(true);
  });
});
