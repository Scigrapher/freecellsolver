import { advanceFoundations } from "./moves";
import {
  solveFromState,
  type SearchOptions,
  type SearchProgress,
} from "./search";
import { GameState } from "./state";
import type { HashBits } from "./zobrist";

export type GameOutcome = "solvable" | "unbeatable" | "unresolved";
export type MoveMode = "with-supermoves" | "without-supermoves";
export type MoveSelectionMode = "both" | "supermoves" | "single-card";

export interface BenchmarkRunResult {
  searchStatus: "solved" | "exhausted" | "limit";
  moves: number | null;
  statesSeen: number;
  timeTakenMs: number;
}

export interface BenchmarkGameResult {
  seed: number;
  outcome: GameOutcome;
  withSupermoves: BenchmarkRunResult | null;
  withoutSupermoves: BenchmarkRunResult | null;
}

export interface BenchmarkSummary {
  games: number;
  solvable: number;
  unbeatable: number;
  unresolved: number;
  solvablePercent: number;
  unbeatablePercent: number;
  unresolvedPercent: number;
  solvedWithSupermoves: number;
  solvedWithoutSupermoves: number;
  averageStatesSeenWithSupermoves: number;
  averageStatesSeenWithoutSupermoves: number;
  averageSupermoveMoveCount: number;
  averageSingleCardMoveCount: number;
  averageSolveTimeWithSupermovesMs: number;
  averageSolveTimeWithoutSupermovesMs: number;
  averageAttemptTimeWithSupermovesMs: number;
  averageAttemptTimeWithoutSupermovesMs: number;
  totalStatesSeenWithSupermoves: number;
  totalStatesSeenWithoutSupermoves: number;
  totalSupermoveMoves: number;
  totalSingleCardMoves: number;
  totalSolveTimeWithSupermovesMs: number;
  totalSolveTimeWithoutSupermovesMs: number;
  totalAttemptTimeWithSupermovesMs: number;
  totalAttemptTimeWithoutSupermovesMs: number;
}

export interface BenchmarkGameOptions extends Omit<
  SearchOptions,
  "supermoves" | "onProgress"
> {
  moveMode?: MoveSelectionMode;
  hashBits?: HashBits;
  onProgress?: (progress: SearchProgress, mode: MoveMode) => void;
}

export class BenchmarkAccumulator {
  private games = 0;
  private solvable = 0;
  private unbeatable = 0;
  private unresolved = 0;
  private solvedWithSupermoves = 0;
  private solvedWithoutSupermoves = 0;
  private totalStatesSeenWithSupermoves = 0;
  private totalStatesSeenWithoutSupermoves = 0;
  private totalSupermoveMoves = 0;
  private totalSingleCardMoves = 0;
  private totalSolveTimeWithSupermovesMs = 0;
  private totalSolveTimeWithoutSupermovesMs = 0;
  private totalAttemptTimeWithSupermovesMs = 0;
  private totalAttemptTimeWithoutSupermovesMs = 0;

  add(result: BenchmarkGameResult): void {
    this.games += 1;
    if (result.withSupermoves) {
      this.totalStatesSeenWithSupermoves += result.withSupermoves.statesSeen;
      this.totalAttemptTimeWithSupermovesMs += result.withSupermoves.timeTakenMs;
    }
    if (result.withoutSupermoves) {
      this.totalStatesSeenWithoutSupermoves += result.withoutSupermoves.statesSeen;
      this.totalAttemptTimeWithoutSupermovesMs += result.withoutSupermoves.timeTakenMs;
    }

    if (result.withSupermoves?.searchStatus === "solved") {
      this.solvedWithSupermoves += 1;
      this.totalSupermoveMoves += result.withSupermoves.moves ?? 0;
      this.totalSolveTimeWithSupermovesMs += result.withSupermoves.timeTakenMs;
    }
    if (result.withoutSupermoves?.searchStatus === "solved") {
      this.solvedWithoutSupermoves += 1;
      this.totalSingleCardMoves += result.withoutSupermoves.moves ?? 0;
      this.totalSolveTimeWithoutSupermovesMs += result.withoutSupermoves.timeTakenMs;
    }

    if (result.outcome === "solvable") {
      this.solvable += 1;
    } else if (result.outcome === "unbeatable") {
      this.unbeatable += 1;
    } else {
      this.unresolved += 1;
    }
  }

  get summary(): BenchmarkSummary {
    return {
      games: this.games,
      solvable: this.solvable,
      unbeatable: this.unbeatable,
      unresolved: this.unresolved,
      solvablePercent: percent(this.solvable, this.games),
      unbeatablePercent: percent(this.unbeatable, this.games),
      unresolvedPercent: percent(this.unresolved, this.games),
      solvedWithSupermoves: this.solvedWithSupermoves,
      solvedWithoutSupermoves: this.solvedWithoutSupermoves,
      averageStatesSeenWithSupermoves: average(
        this.totalStatesSeenWithSupermoves,
        this.games,
      ),
      averageStatesSeenWithoutSupermoves: average(
        this.totalStatesSeenWithoutSupermoves,
        this.games,
      ),
      averageSupermoveMoveCount: average(
        this.totalSupermoveMoves,
        this.solvedWithSupermoves,
      ),
      averageSingleCardMoveCount: average(
        this.totalSingleCardMoves,
        this.solvedWithoutSupermoves,
      ),
      averageSolveTimeWithSupermovesMs: average(
        this.totalSolveTimeWithSupermovesMs,
        this.solvedWithSupermoves,
      ),
      averageSolveTimeWithoutSupermovesMs: average(
        this.totalSolveTimeWithoutSupermovesMs,
        this.solvedWithoutSupermoves,
      ),
      averageAttemptTimeWithSupermovesMs: average(
        this.totalAttemptTimeWithSupermovesMs,
        this.games,
      ),
      averageAttemptTimeWithoutSupermovesMs: average(
        this.totalAttemptTimeWithoutSupermovesMs,
        this.games,
      ),
      totalStatesSeenWithSupermoves: this.totalStatesSeenWithSupermoves,
      totalStatesSeenWithoutSupermoves: this.totalStatesSeenWithoutSupermoves,
      totalSupermoveMoves: this.totalSupermoveMoves,
      totalSingleCardMoves: this.totalSingleCardMoves,
      totalSolveTimeWithSupermovesMs: this.totalSolveTimeWithSupermovesMs,
      totalSolveTimeWithoutSupermovesMs: this.totalSolveTimeWithoutSupermovesMs,
      totalAttemptTimeWithSupermovesMs: this.totalAttemptTimeWithSupermovesMs,
      totalAttemptTimeWithoutSupermovesMs: this.totalAttemptTimeWithoutSupermovesMs,
    };
  }
}

export function solveRandomGame(
  seed: number,
  options: BenchmarkGameOptions = {},
): BenchmarkGameResult {
  const moveMode = options.moveMode ?? "both";
  const withSupermoves = moveMode === "single-card"
    ? null
    : runDeal(seed, true, options);
  const withoutSupermoves = moveMode === "supermoves"
    ? null
    : runDeal(seed, false, options);
  return {
    seed,
    outcome: classifyOutcome(withSupermoves, withoutSupermoves),
    withSupermoves,
    withoutSupermoves,
  };
}

function runDeal(
  seed: number,
  supermoves: boolean,
  options: BenchmarkGameOptions,
): BenchmarkRunResult {
  const startedAt = now();
  const state = GameState.fromDeal(seed, options.hashBits);
  const prefixMoves = advanceFoundations(state);
  const mode: MoveMode = supermoves
    ? "with-supermoves"
    : "without-supermoves";
  const result = solveFromState(state, {
    maxExpanded: options.maxExpanded,
    weight: options.weight,
    deadline: options.deadline,
    shouldStop: options.shouldStop,
    onProgress: options.onProgress
      ? (progress) => options.onProgress?.(progress, mode)
      : undefined,
    supermoves,
  });

  return {
    searchStatus: result.status,
    moves: result.status === "solved"
      ? prefixMoves.length + result.moves.length
      : null,
    statesSeen: result.statesSeen,
    timeTakenMs: now() - startedAt,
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

function percent(value: number, total: number): number {
  return total === 0 ? 0 : (value / total) * 100;
}

function average(total: number, count: number): number {
  return count === 0 ? 0 : total / count;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
