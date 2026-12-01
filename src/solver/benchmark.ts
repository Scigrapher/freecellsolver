import { advanceSafeFoundations } from "./moves";
import {
  solveFromState,
  type SearchLimitReason,
  type SearchOptions,
  type SearchProgress,
} from "./search";
import { GameState } from "./state";
import {
  validateSolution,
  type SolutionValidationResult,
} from "./validation";
import type { HashBits } from "./zobrist";

export type GameOutcome = "solvable" | "unbeatable" | "unresolved";
export type DealSource = "random" | "microsoft";
export type MoveMode = "with-supermoves" | "without-supermoves";
export type MoveSelectionMode = "both" | "supermoves" | "single-card";

export interface BenchmarkRunResult {
  searchStatus: "solved" | "exhausted" | "limit";
  limitReason?: SearchLimitReason | null;
  moves: number | null;
  standardNotation?: string;
  solutionValidation?: SolutionValidationResult;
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
  unresolvedByTableCapacity: number;
  unresolvedByMaxExpanded: number;
  unresolvedByTimeLimit: number;
  unresolvedByStopped: number;
  solvablePercent: number;
  unbeatablePercent: number;
  unresolvedPercent: number;
  solvedWithSupermoves: number;
  solvedWithoutSupermoves: number;
  averageStatesSeenWithSupermoves: number;
  averageStatesSeenWithoutSupermoves: number;
  minimumSupermoveMoveCount: number;
  averageSupermoveMoveCount: number;
  maximumSupermoveMoveCount: number;
  minimumSingleCardMoveCount: number;
  averageSingleCardMoveCount: number;
  maximumSingleCardMoveCount: number;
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
  solutionsValidated: number;
  validSolutions: number;
  invalidSolutions: number;
}

export interface BenchmarkGameOptions extends Omit<
  SearchOptions,
  "supermoves" | "onProgress"
> {
  dealSource?: DealSource;
  moveMode?: MoveSelectionMode;
  hashBits?: HashBits;
  validateSolutions?: boolean;
  onProgress?: (progress: SearchProgress, mode: MoveMode) => void;
}

export class BenchmarkAccumulator {
  private games = 0;
  private solvable = 0;
  private unbeatable = 0;
  private unresolved = 0;
  private unresolvedByTableCapacity = 0;
  private unresolvedByMaxExpanded = 0;
  private unresolvedByTimeLimit = 0;
  private unresolvedByStopped = 0;
  private solvedWithSupermoves = 0;
  private solvedWithoutSupermoves = 0;
  private totalStatesSeenWithSupermoves = 0;
  private totalStatesSeenWithoutSupermoves = 0;
  private totalSupermoveMoves = 0;
  private totalSingleCardMoves = 0;
  private minimumSupermoveMoveCount = Number.POSITIVE_INFINITY;
  private maximumSupermoveMoveCount = 0;
  private minimumSingleCardMoveCount = Number.POSITIVE_INFINITY;
  private maximumSingleCardMoveCount = 0;
  private totalSolveTimeWithSupermovesMs = 0;
  private totalSolveTimeWithoutSupermovesMs = 0;
  private totalAttemptTimeWithSupermovesMs = 0;
  private totalAttemptTimeWithoutSupermovesMs = 0;
  private solutionsValidated = 0;
  private validSolutions = 0;
  private invalidSolutions = 0;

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
    for (const run of [result.withSupermoves, result.withoutSupermoves]) {
      if (run?.solutionValidation) {
        this.solutionsValidated += 1;
        if (run.solutionValidation.valid) {
          this.validSolutions += 1;
        } else {
          this.invalidSolutions += 1;
        }
      }
    }

    if (result.withSupermoves?.searchStatus === "solved") {
      const moves = result.withSupermoves.moves ?? 0;
      this.solvedWithSupermoves += 1;
      this.totalSupermoveMoves += moves;
      this.minimumSupermoveMoveCount = Math.min(
        this.minimumSupermoveMoveCount,
        moves,
      );
      this.maximumSupermoveMoveCount = Math.max(
        this.maximumSupermoveMoveCount,
        moves,
      );
      this.totalSolveTimeWithSupermovesMs += result.withSupermoves.timeTakenMs;
    }
    if (result.withoutSupermoves?.searchStatus === "solved") {
      const moves = result.withoutSupermoves.moves ?? 0;
      this.solvedWithoutSupermoves += 1;
      this.totalSingleCardMoves += moves;
      this.minimumSingleCardMoveCount = Math.min(
        this.minimumSingleCardMoveCount,
        moves,
      );
      this.maximumSingleCardMoveCount = Math.max(
        this.maximumSingleCardMoveCount,
        moves,
      );
      this.totalSolveTimeWithoutSupermovesMs += result.withoutSupermoves.timeTakenMs;
    }

    if (result.outcome === "solvable") {
      this.solvable += 1;
    } else if (result.outcome === "unbeatable") {
      this.unbeatable += 1;
    } else {
      this.unresolved += 1;
      const reasons = new Set(
        [result.withSupermoves, result.withoutSupermoves]
          .filter(
            (run): run is BenchmarkRunResult =>
              run?.searchStatus === "limit" && run.limitReason != null,
          )
          .map((run) => run.limitReason as SearchLimitReason),
      );
      if (reasons.has("table-capacity")) {
        this.unresolvedByTableCapacity += 1;
      }
      if (reasons.has("max-expanded")) {
        this.unresolvedByMaxExpanded += 1;
      }
      if (reasons.has("time-limit")) {
        this.unresolvedByTimeLimit += 1;
      }
      if (reasons.has("stopped")) {
        this.unresolvedByStopped += 1;
      }
    }
  }

  get summary(): BenchmarkSummary {
    return {
      games: this.games,
      solvable: this.solvable,
      unbeatable: this.unbeatable,
      unresolved: this.unresolved,
      unresolvedByTableCapacity: this.unresolvedByTableCapacity,
      unresolvedByMaxExpanded: this.unresolvedByMaxExpanded,
      unresolvedByTimeLimit: this.unresolvedByTimeLimit,
      unresolvedByStopped: this.unresolvedByStopped,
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
      minimumSupermoveMoveCount: minimum(
        this.minimumSupermoveMoveCount,
        this.solvedWithSupermoves,
      ),
      averageSupermoveMoveCount: average(
        this.totalSupermoveMoves,
        this.solvedWithSupermoves,
      ),
      maximumSupermoveMoveCount: maximum(
        this.maximumSupermoveMoveCount,
        this.solvedWithSupermoves,
      ),
      minimumSingleCardMoveCount: minimum(
        this.minimumSingleCardMoveCount,
        this.solvedWithoutSupermoves,
      ),
      averageSingleCardMoveCount: average(
        this.totalSingleCardMoves,
        this.solvedWithoutSupermoves,
      ),
      maximumSingleCardMoveCount: maximum(
        this.maximumSingleCardMoveCount,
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
      solutionsValidated: this.solutionsValidated,
      validSolutions: this.validSolutions,
      invalidSolutions: this.invalidSolutions,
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
  const state = options.dealSource === "microsoft"
    ? GameState.fromMicrosoftDeal(seed, options.hashBits)
    : GameState.fromDeal(seed, options.hashBits);
  const startSnapshot = state.toSnapshot();
  const prefixMoves = advanceSafeFoundations(state);
  const mode: MoveMode = supermoves
    ? "with-supermoves"
    : "without-supermoves";
  const result = solveFromState(state, {
    maxExpanded: options.maxExpanded,
    maxTableEntries: options.maxTableEntries,
    weight: options.weight,
    deadline: options.deadline,
    shouldStop: options.shouldStop,
    onProgress: options.onProgress
      ? (progress) => options.onProgress?.(progress, mode)
      : undefined,
    supermoves,
  });
  const solutionMoves = result.status === "solved"
    ? [...prefixMoves, ...result.moves]
    : [];

  return {
    searchStatus: result.status,
    limitReason: result.limitReason,
    moves: result.status === "solved"
      ? solutionMoves.length
      : null,
    solutionValidation: options.validateSolutions &&
      result.status === "solved"
      ? validateSolution(startSnapshot, solutionMoves)
      : undefined,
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

function minimum(value: number, count: number): number {
  return count === 0 ? 0 : value;
}

function maximum(value: number, count: number): number {
  return count === 0 ? 0 : value;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
