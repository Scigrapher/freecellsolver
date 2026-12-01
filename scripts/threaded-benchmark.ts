import type {
  BenchmarkGameResult,
  BenchmarkRunResult,
  DealSource,
  GameOutcome,
  MoveMode,
  MoveSelectionMode,
} from "../src/solver/benchmark";
import { formatStandardNotation } from "../src/solver/standard-notation";
import { GameState, type PositionSnapshot } from "../src/solver/state";
import { validateSolution } from "../src/solver/validation";
import type { HashBits } from "../src/solver/zobrist";
import {
  solveWithThreads,
  type NodeParallelProgress,
  type NodeParallelResult,
} from "./node-parallel";

export interface ThreadedBenchmarkOptions {
  threads?: number;
  maxExpanded: number;
  maxTableEntries: number;
  weight: number;
  optimal?: boolean;
  dealSource?: DealSource;
  moveMode?: MoveSelectionMode;
  hashBits?: HashBits;
  timeLimitMs: number;
  validateSolutions?: boolean;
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
  const moveMode = options.moveMode ?? "both";
  const withSupermoves = moveMode === "single-card"
    ? null
    : await runDeal(seed, true, options);
  const withoutSupermoves = moveMode === "supermoves"
    ? null
    : await runDeal(seed, false, options);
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
  const state = options.dealSource === "microsoft"
    ? GameState.fromMicrosoftDeal(seed, options.hashBits)
    : GameState.fromDeal(seed, options.hashBits);
  const startSnapshot = state.toSnapshot();
  const result = await solveWithThreads(state.toSnapshot(), {
    threads: options.threads,
    maxExpandedPerBranch: options.maxExpanded,
    maxTableEntriesPerBranch: options.maxTableEntries,
    weight: options.weight,
    optimal: options.optimal,
    deadline,
    supermoves,
    hashBits: options.hashBits,
    shouldStop: options.shouldStop,
    onProgress: options.onProgress
      ? (progress) => options.onProgress?.(progress, mode)
      : undefined,
  });

  return toBenchmarkRunResult(
    result,
    startSnapshot,
    options.validateSolutions ?? false,
  );
}

function toBenchmarkRunResult(
  result: NodeParallelResult,
  startSnapshot: PositionSnapshot,
  validateSolutions: boolean,
): BenchmarkRunResult {
  const moves = result.status === "solved"
    ? [...result.prefixMoves, ...result.moves]
    : [];
  return {
    searchStatus: result.status === "cancelled" ? "limit" : result.status,
    limitReason: result.limitReason,
    moves: result.status === "solved" ? moves.length : null,
    standardNotation: result.status === "solved"
      ? formatStandardNotation(moves)
      : undefined,
    solutionValidation: validateSolutions && result.status === "solved"
      ? validateSolution(startSnapshot, moves)
      : undefined,
    statesSeen: result.statesSeen,
    timeTakenMs: result.elapsedMs,
  };
}

function classifyOutcome(
  withSupermoves: BenchmarkRunResult | null,
  withoutSupermoves: BenchmarkRunResult | null,
): GameOutcome {
  const runs = [withSupermoves, withoutSupermoves].filter(
    (run): run is BenchmarkRunResult => run !== null,
  );
  if (runs.some((run) => run.searchStatus === "solved")) {
    return "solvable";
  }
  if (runs.every((run) => run.searchStatus === "exhausted")) {
    return "unbeatable";
  }
  return "unresolved";
}
