import type { OmpDetectResult } from "../types/omp";

export type OmpSetupGateMode = "hidden" | "install_missing" | "upgrade_recommended";

/**
 * Determines whether the First-Run OMP Setup Gate should appear.
 * - If compatible `omp` is already installed -> ALWAYS "hidden" (auto-skipped!).
 * - Outside Tauri desktop runtime -> "hidden" (browser preview).
 * - If `omp` is not installed -> "install_missing" (auto-installs compatible omp).
 * - If `omp` is installed but below minVersion -> "upgrade_recommended".
 */
export function resolveOmpSetupGateMode(
  detect: OmpDetectResult | null,
  isTauri: boolean,
  dismissed: boolean
): OmpSetupGateMode {
  if (!isTauri || dismissed || !detect) return "hidden";
  if (!detect.found) return "install_missing";
  if (detect.compatible === false) return "upgrade_recommended";
  return "hidden";
}

/**
 * Strict single-flight guard ensuring auto-installation runs AT MOST ONCE per attempt
 * (even under React 19 StrictMode double-effects) while allowing explicit user retries.
 */
export class OmpInstallGuard {
  private activeAttempt = 0;
  private running = false;
  private finished = false;

  beginAutoAttempt(): number | null {
    if (this.running || this.finished || this.activeAttempt > 0) return null;
    this.activeAttempt += 1;
    this.running = true;
    return this.activeAttempt;
  }

  beginManualRetry(): number | null {
    if (this.running) return null;
    this.activeAttempt += 1;
    this.running = true;
    this.finished = false;
    return this.activeAttempt;
  }

  markSucceeded(attemptId: number): boolean {
    if (attemptId !== this.activeAttempt) return false;
    this.running = false;
    this.finished = true;
    return true;
  }

  markFailed(attemptId: number): boolean {
    if (attemptId !== this.activeAttempt) return false;
    this.running = false;
    return true;
  }

  isRunning(): boolean {
    return this.running;
  }
}
