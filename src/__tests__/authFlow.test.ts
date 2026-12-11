import { describe, expect, test } from "bun:test";
import { INITIAL_LOGIN_STATE, LoginFlowController } from "../lib/authFlow";

describe("LoginFlowController (OAuth anti-spam state machine)", () => {
  test("starts idle with runId 0 and refuses invalid spawn claims", () => {
    const ctrl = new LoginFlowController();
    expect(ctrl.getState()).toEqual(INITIAL_LOGIN_STATE);
    expect(ctrl.claimSpawn(0)).toBe(false);
    expect(ctrl.claimSpawn(1)).toBe(false);
  });

  test("allows spawning strictly once per explicit startLogin runId", () => {
    const ctrl = new LoginFlowController();
    const run = ctrl.startLogin("anthropic");

    expect(run.runId).toBe(1);
    expect(run.provider).toBe("anthropic");
    expect(run.status).toBe("running");

    // First spawn claim succeeds
    expect(ctrl.claimSpawn(run.runId)).toBe(true);
    // Repeated spawn claims from re-renders, callback churn, or theme changes are rejected
    expect(ctrl.claimSpawn(run.runId)).toBe(false);
    expect(ctrl.claimSpawn(run.runId)).toBe(false);
    expect(ctrl.claimSpawn(run.runId)).toBe(false);
  });

  test("never respawns after OAuth completes cleanly, even if re-rendered or refreshed", () => {
    const ctrl = new LoginFlowController();
    const run = ctrl.startLogin("openai-codex");
    let spawnCount = 0;
    let onCompletedCount = 0;

    if (ctrl.claimSpawn(run.runId)) spawnCount++;

    // Simulate PTY exiting cleanly after OAuth callback succeeds
    const first = ctrl.completeRun(run.runId, 0);
    expect(first.firstCompletion).toBe(true);
    expect(first.succeeded).toBe(true);
    expect(first.state.status).toBe("succeeded");
    expect(first.state.exitCode).toBe(0);
    if (first.firstCompletion) onCompletedCount++;

    // Duplicate PTY exit events must be ignored
    const dup = ctrl.completeRun(run.runId, 0);
    expect(dup.firstCompletion).toBe(false);
    if (dup.firstCompletion) onCompletedCount++;

    // Post-auth refresh / reconnect / re-render attempts to spawn the same runId must NEVER succeed
    for (let i = 0; i < 10; i++) {
      if (ctrl.claimSpawn(run.runId)) spawnCount++;
    }

    expect(spawnCount).toBe(1);
    expect(onCompletedCount).toBe(1);

    // Resetting after reconnect returns to idle and preserves monotonic runId
    const afterReset = ctrl.reset();
    expect(afterReset.status).toBe("idle");
    expect(afterReset.provider).toBeNull();
    expect(afterReset.runId).toBe(1);
    expect(ctrl.claimSpawn(afterReset.runId)).toBe(false);
  });

  test("handles React StrictMode async mount-unmount-remount without blocking the single real spawn", async () => {
    const ctrl = new LoginFlowController();
    const run = ctrl.startLogin("anthropic");
    let spawned = 0;
    let leakedListeners = 0;

    // Simulates the exact EmbeddedLoginTerminal effect lifecycle under React 19 StrictMode
    const mountEffect = () => {
      let disposed = false;
      let unlisten: (() => void) | undefined;

      Promise.resolve(() => {
        leakedListeners--;
      }).then((fn) => {
        leakedListeners++;
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        if (ctrl.claimSpawn(run.runId)) {
          spawned++;
        }
      });

      return () => {
        disposed = true;
        unlisten?.();
      };
    };

    // StrictMode Mount 1 -> immediate synchronous cleanup -> Mount 2
    const cleanup1 = mountEffect();
    cleanup1();
    const cleanup2 = mountEffect();

    await Promise.resolve();
    await Promise.resolve();

    expect(spawned).toBe(1);
    expect(leakedListeners).toBe(1);

    // Completing auth and unmounting cleans up the single active listener
    const done = ctrl.completeRun(run.runId, 0);
    expect(done.firstCompletion).toBe(true);
    expect(done.succeeded).toBe(true);
    cleanup2();
    expect(leakedListeners).toBe(0);
  });

  test("records non-zero exit code as failed and prevents duplicate error callbacks", () => {
    const ctrl = new LoginFlowController();
    const run = ctrl.startLogin("google-gemini-cli");
    expect(ctrl.claimSpawn(run.runId)).toBe(true);

    const res = ctrl.completeRun(run.runId, 1);
    expect(res.firstCompletion).toBe(true);
    expect(res.succeeded).toBe(false);
    expect(res.state.status).toBe("failed");
    expect(res.state.exitCode).toBe(1);

    // Duplicate exit signal ignored
    expect(ctrl.completeRun(run.runId, 1).firstCompletion).toBe(false);
    // Cannot respawn failed runId without explicit new user click
    expect(ctrl.claimSpawn(run.runId)).toBe(false);
  });

  test("cancel prevents subsequent spawns and suppresses late PTY exit callbacks", () => {
    const ctrl = new LoginFlowController();
    const run = ctrl.startLogin("github-copilot");
    expect(ctrl.claimSpawn(run.runId)).toBe(true);

    const cancelled = ctrl.cancel();
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.provider).toBeNull();

    // Late PTY exit event after user clicked X must NOT fire onCompleted
    const lateExit = ctrl.completeRun(run.runId, 0);
    expect(lateExit.firstCompletion).toBe(false);
    expect(ctrl.claimSpawn(run.runId)).toBe(false);
  });

  test("allows an explicit second user login attempt with a fresh monotonic runId", () => {
    const ctrl = new LoginFlowController();
    const first = ctrl.startLogin("anthropic");
    expect(ctrl.claimSpawn(first.runId)).toBe(true);
    ctrl.completeRun(first.runId, 0);
    ctrl.reset();

    const second = ctrl.startLogin("openai-codex");
    expect(second.runId).toBe(2);
    expect(second.provider).toBe("openai-codex");
    expect(second.status).toBe("running");

    // Stale runId 1 is permanently blocked; runId 2 can spawn exactly once
    expect(ctrl.claimSpawn(first.runId)).toBe(false);
    expect(ctrl.claimSpawn(second.runId)).toBe(true);
    expect(ctrl.claimSpawn(second.runId)).toBe(false);
  });
});
