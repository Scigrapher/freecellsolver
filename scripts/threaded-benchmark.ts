import type {
  BenchmarkGameResult,
  BenchmarkRunResult,
  GameOutcome,
  MoveMode,
} from "../src/solver/benchmark";
import { GameState } from "../src/solver/state";
import {
  solveWithThreads,
  type NodeParallelProgress,
  type NodeParallelResult,
} from "./node-parallel";

export interface ThreadedBenchmarkOptions {
  threads?: number;
  maxExpanded: number;
  weight: number;
  optimal?: boolean;
  timeLimitMs: number;
  shouldStop?: () => boolean;
  onProgress?: (
    progress: NodeParallelProgress,
    mode: MoveMode,
  ) => void;
}

export async function solveRandomGameThreaded(
  seed: number,
  options: ThreadedBenchmarkOptions,
): Promise<BenchmarkGameResult> {
  const withSupermoves = await runDeal(seed, true, options);
  const withoutSupermoves = await runDeal(seed, false, options);
  return {
    seed,
    outcome: classifyOutcome(withSupermoves, withoutSupermoves),
    withSupermoves,
    withoutSupermoves,
  };
}

async function runDeal(
  seed: number,
  supermoves: boolean,
  options: ThreadedBenchmarkOptions,
): Promise<BenchmarkRunResult> {
  const mode: MoveMode = supermoves
    ? "with-supermoves"
    : "without-supermoves";
  const deadline = options.timeLimitMs === 0
    ? Number.POSITIVE_INFINITY
    : Date.now() + options.timeLimitMs;
  const result = await solveWithThreads(GameState.fromDeal(seed).toSnapshot(), {
    threads: options.threads,
    maxExpandedPerBranch: options.maxExpanded,
    weight: options.weight,
    optimal: options.optimal,
    deadline,
    supermoves,
    shouldStop: options.shouldStop,
    onProgress: options.onProgress
      ? (progress) => options.onProgress?.(progress, mode)
      : undefined,
  });

  return toBenchmarkRunResult(result);
}

function toBenchmarkRunResult(
  result: NodeParallelResult,
): BenchmarkRunResult {
  return {
    searchStatus: result.status === "cancelled" ? "limit" : result.status,
    moves: result.status === "solved"
      ? result.prefixMoves.length + result.moves.length
      : null,
    statesSeen: result.statesSeen,
    timeTakenMs: result.elapsedMs,
  };
}

function classifyOutcome(
  withSupermoves: BenchmarkRunResult,
  withoutSupermoves: BenchmarkRunResult,
): GameOutcome {
  if (
    withSupermoves.searchStatus === "solved" ||
    withoutSupermoves.searchStatus === "solved"
  ) {
    return "solvable";
  }
  if (
    withSupermoves.searchStatus === "exhausted" &&
    withoutSupermoves.searchStatus === "exhausted"
  ) {
    return "unbeatable";
  }
  return "unresolved";
}
