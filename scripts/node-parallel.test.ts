import { describe, expect, it } from "vitest";
import { cardsFromText } from "../src/solver/cards";
import { applyMove } from "../src/solver/moves";
import { solveFromState } from "../src/solver/search";
import { GameState, type PositionSnapshot } from "../src/solver/state";
import {
  solveWithThreads,
  type NodeParallelProgress,
} from "./node-parallel";

describe("Node worker-thread search", () => {
  it("solves Microsoft seed 1941 and returns a legal replay", async () => {
    const original = GameState.fromMicrosoftDeal(1941);
    const result = await solveWithThreads(original.toSnapshot(), {
      threads: 1,
      maxExpandedPerBranch: 500_000,
      deadline: Date.now() + 120_000,
      supermoves: true,
    });

    expect(result.status).toBe("solved");

    const replay = original.clone();
    for (const move of [...result.prefixMoves, ...result.moves]) {
      applyMove(replay, move);
    }
    expect(replay.isSolved()).toBe(true);
  }, 120_000);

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

  it("treats zero max expansions as unlimited in worker threads", async () => {
    const state = GameState.fromSnapshot(endgameSnapshot());
    const result = await solveWithThreads(state.toSnapshot(), {
      threads: 2,
      optimal: true,
      maxExpandedPerBranch: 0,
      deadline: Number.POSITIVE_INFINITY,
    });

    expect(result.status).toBe("solved");
    expect(result.moves.length).toBeGreaterThan(0);
  });

  it("reports expansions while a worker branch is still running", async () => {
    const state = GameState.fromDeal(1);
    const progressSamples: NodeParallelProgress[] = [];
    const result = await solveWithThreads(state.toSnapshot(), {
      threads: 2,
      optimal: true,
      maxExpandedPerBranch: 1_000,
      deadline: Date.now() + 5_000,
      onProgress: (progress) => progressSamples.push(progress),
    });

    expect(result.status).toBe("limit");
    expect(result.limitReason).toBe("max-expanded");
    expect(progressSamples.length).toBeGreaterThan(0);
    expect(progressSamples.every((progress) => progress.expanded > 0)).toBe(true);
    expect(progressSamples.every((progress) => progress.generated > 0)).toBe(true);
    expect(progressSamples.at(-1)?.expanded).toBeLessThanOrEqual(result.expanded);
    expect(progressSamples.at(-1)?.generated).toBeLessThanOrEqual(result.generated);
  });

  it("solves with a 128-bit hash across worker threads", async () => {
    const state = GameState.fromSnapshot(endgameSnapshot());
    const result = await solveWithThreads(state.toSnapshot(), {
      threads: 2,
      optimal: true,
      maxExpandedPerBranch: 20_000,
      deadline: Date.now() + 5_000,
      hashBits: 128,
    });

    expect(result.status).toBe("solved");
    expect(result.moves.length).toBeGreaterThan(0);
  });

  it("matches a single global optimal search across threaded root branches", async () => {
    const state = GameState.fromSnapshot(endgameSnapshot());
    const global = solveFromState(state.clone(), {
      optimal: true,
      maxExpanded: 20_000,
      deadline: Date.now() + 5_000,
    });
    const threaded = await solveWithThreads(state.toSnapshot(), {
      threads: 2,
      optimal: true,
      maxExpandedPerBranch: 20_000,
      deadline: Date.now() + 5_000,
    });

    expect(global.status).toBe("solved");
    expect(threaded.status).toBe("solved");
    expect(threaded.prefixMoves.length + threaded.moves.length).toBe(
      global.moves.length,
    );
  });
});

function endgameSnapshot(): PositionSnapshot {
  return {
    columns: [
      cardsFromText("QH KS"),
      cardsFromText("QS KC"),
      cardsFromText("QD KH"),
      cardsFromText("QC KD"),
      [],
      [],
      [],
      [],
    ],
    freeCells: [null, null, null, null],
    foundations: [11, 11, 11, 11],
  };
}
