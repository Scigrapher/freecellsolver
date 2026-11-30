import { describe, expect, it } from "vitest";
import { applyMove } from "../src/solver/moves";
import { GameState } from "../src/solver/state";
import { solveWithThreads } from "./node-parallel";

describe("Node worker-thread search", () => {
  it("splits a deal across workers and returns a legal replay", async () => {
    const original = GameState.fromDeal(1);
    const result = await solveWithThreads(original.toSnapshot(), {
      threads: 2,
      maxExpandedPerBranch: 10_000,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    expect(result.workers).toBe(2);
    expect(result.statesSeen).toBeGreaterThan(0);

    const replay = original.clone();
    for (const move of [...result.prefixMoves, ...result.moves]) {
      applyMove(replay, move);
    }
    expect(replay.isSolved()).toBe(true);
  });
});
