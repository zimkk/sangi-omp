export type LoginRunStatus = "idle" | "running" | "succeeded" | "failed" | "cancelled";

export interface LoginRunState {
  runId: number;
  provider: string | null;
  status: LoginRunStatus;
  exitCode: number | null;
}

export const INITIAL_LOGIN_STATE: LoginRunState = {
  runId: 0,
  provider: null,
  status: "idle",
  exitCode: null,
};

/**
 * Pure state machine + single-spawn guard for interactive `omp login` PTY sessions.
 * Guarantees each explicit user login attempt spawns `omp login` AT MOST ONCE
 * and fires completion callbacks AT MOST ONCE — eliminating OAuth respawn loops.
 */
export class LoginFlowController {
  private state: LoginRunState = { ...INITIAL_LOGIN_STATE };
  private spawnedRunIds = new Set<number>();
  private completedRunIds = new Set<number>();

  getState(): LoginRunState {
    return { ...this.state };
  }

  startLogin(provider: string): LoginRunState {
    const nextId = this.state.runId + 1;
    this.state = {
      runId: nextId,
      provider,
      status: "running",
      exitCode: null,
    };
    return this.getState();
  }

  /**
   * Returns true ONLY on the first spawn attempt for a given active runId.
   * Any React re-render, effect replay, or prop change for the same runId returns false.
   */
  claimSpawn(runId: number): boolean {
    if (runId <= 0) return false;
    if (this.state.runId !== runId || this.state.status !== "running") return false;
    if (this.spawnedRunIds.has(runId)) return false;
    this.spawnedRunIds.add(runId);
    return true;
  }

  /**
   * Marks the PTY exit for a runId. Returns true ONLY the first time this runId exits,
   * preventing duplicate `onDone` / `reconnectOmp` cascades.
   */
  completeRun(runId: number, exitCode: number | null): {
    firstCompletion: boolean;
    succeeded: boolean;
    state: LoginRunState;
  } {
    if (this.completedRunIds.has(runId)) {
      return {
        firstCompletion: false,
        succeeded: this.state.status === "succeeded",
        state: this.getState(),
      };
    }
    this.completedRunIds.add(runId);
    const succeeded = exitCode === 0 || exitCode === null;
    if (this.state.runId === runId) {
      this.state = {
        ...this.state,
        status: succeeded ? "succeeded" : "failed",
        exitCode,
      };
    }
    return {
      firstCompletion: true,
      succeeded,
      state: this.getState(),
    };
  }

  cancel(): LoginRunState {
    if (this.state.status === "running") {
      this.completedRunIds.add(this.state.runId);
    }
    this.state = {
      ...this.state,
      provider: null,
      status: "cancelled",
    };
    return this.getState();
  }

  reset(): LoginRunState {
    this.state = {
      ...this.state,
      provider: null,
      status: "idle",
      exitCode: null,
    };
    return this.getState();
  }
}
