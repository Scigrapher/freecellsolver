import { describe, expect, it } from "vitest";
import { ActionBoundary } from "./action-boundary";

interface RecoveryHarness {
  boundary: ActionBoundary;
  state: {
    busy: boolean;
    buttonDisabled: boolean;
  };
  reports: string[];
}

function createHarness(
  recover?: (error: unknown, context: string) => void | Promise<void>,
): RecoveryHarness {
  const state = {
    busy: false,
    buttonDisabled: false,
  };
  const reports: string[] = [];
  const boundary = new ActionBoundary({
    recover:
      recover ??
      (() => {
        state.busy = false;
        state.buttonDisabled = false;
      }),
    report: (_error, context) => reports.push(context),
  });
  return { boundary, state, reports };
}

describe("ActionBoundary", () => {
  it("catches synchronous failures and restores blocked controls", async () => {
    const { boundary, state, reports } = createHarness();

    await expect(
      boundary.run("Solve", () => {
        state.busy = true;
        state.buttonDisabled = true;
        throw new Error("synchronous failure");
      }),
    ).resolves.toBeUndefined();

    expect(state).toEqual({ busy: false, buttonDisabled: false });
    expect(reports).toEqual(["Solve"]);
  });

  it("catches rejected actions and restores blocked controls", async () => {
    const { boundary, state, reports } = createHarness();

    await expect(
      boundary.run("Playback", async () => {
        state.busy = true;
        state.buttonDisabled = true;
        throw new Error("asynchronous failure");
      }),
    ).resolves.toBeUndefined();

    expect(state).toEqual({ busy: false, buttonDisabled: false });
    expect(reports).toEqual(["Playback"]);
  });

  it("shares one recovery pass across concurrent failures", async () => {
    let releaseRecovery!: () => void;
    const recoveryGate = new Promise<void>((resolve) => {
      releaseRecovery = resolve;
    });
    let recoveryCount = 0;
    const { boundary, reports } = createHarness(async () => {
      recoveryCount += 1;
      await recoveryGate;
    });

    const first = boundary.run("First action", () =>
      Promise.reject(new Error("first failure")),
    );
    const second = boundary.run("Second action", () => {
      throw new Error("second failure");
    });
    await Promise.resolve();

    expect(recoveryCount).toBe(1);
    releaseRecovery();
    await Promise.all([first, second]);

    expect(recoveryCount).toBe(1);
    expect([...reports].sort()).toEqual(["First action", "Second action"]);

    let nextActionRan = false;
    await boundary.run("Next action", () => {
      nextActionRan = true;
    });
    expect(nextActionRan).toBe(true);
  });

  it("contains failures thrown by recovery itself", async () => {
    const { boundary, reports } = createHarness(() => {
      throw new Error("recovery failure");
    });

    await expect(
      boundary.run("Import", () => {
        throw new Error("action failure");
      }),
    ).resolves.toBeUndefined();

    expect(reports).toEqual(["Import", "Import recovery"]);
  });
});
