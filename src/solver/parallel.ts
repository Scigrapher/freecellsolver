import { advanceSafeFoundations, generateLegalMoves, type Move } from "./moves";
import { waitForOfflineShell } from "../offline";
import type {
  SolveWorkerRequest,
  WorkerResponse,
} from "./protocol";
import { DEFAULT_SEARCH_WEIGHT } from "./search";
import { GameState, type PositionSnapshot } from "./state";
import type { HashBits } from "./zobrist";

export interface ParallelSolveStats {
  expanded: number;
  generated: number;
  statesSeen: number;
  workers: number;
  branches: number;
  elapsedMs: number;
}

export interface ParallelSolveResult {
  status: "solved" | "proved-impossible" | "limit" | "cancelled";
  moves: Move[];
  prefixMoves: Move[];
  stats: ParallelSolveStats;
  optimal?: boolean;
  moveMode?: "with-supermoves" | "without-supermoves";
  message?: string;
}

export interface ParallelProgress {
  expanded: number;
  generated: number;
  statesSeen: number;
  foundationCount: number;
  frontier: number;
  workers: number;
  elapsedMs: number;
  supermoves: boolean;
}

export interface ParallelSolveOptions {
  threads?: number;
  /** Maximum expanded nodes per root branch. Set to 0 to disable the limit. */
  maxExpandedPerBranch?: number;
  weight?: number;
  optimal?: boolean;
  supermoves?: boolean;
  /** Per-mode wall-clock limit. Set to 0 to disable the limit. */
  timeLimitMs?: number;
  hashBits?: HashBits;
  onProgress?: (progress: ParallelProgress) => void;
}

interface WorkerSlot {
  worker: Worker;
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  foundationCount: number;
  done: boolean;
  finishedStatus: "exhausted" | "limit";
}

export class ParallelSolver {
  private workers: WorkerSlot[] = [];
  private cancelled = false;
  private settle: ((result: ParallelSolveResult) => void) | null = null;

  async solve(
    snapshot: PositionSnapshot,
    options: ParallelSolveOptions = {},
  ): Promise<ParallelSolveResult> {
    this.cancel();
    this.cancelled = false;

    await waitForOfflineShell();

    const startedAt = Date.now();
    const maxExpanded = options.maxExpandedPerBranch ?? 400_000;
    const optimal = options.optimal ?? false;
    const weight = optimal ? 1 : options.weight ?? DEFAULT_SEARCH_WEIGHT;
    const supermoves = options.supermoves ?? true;
    const hashBits = options.hashBits ?? 64;
    const timeLimit = options.timeLimitMs ?? 180_000;
    const deadline = deadlineForTimeLimit(startedAt, timeLimit);

    const prepared = GameState.fromSnapshot(snapshot, hashBits);
    const prefixMoves = advanceSafeFoundations(prepared);
    if (prepared.isSolved()) {
      return {
        status: "solved",
        moves: [],
        prefixMoves,
        optimal,
        moveMode: supermoves ? "with-supermoves" : "without-supermoves",
        stats: {
          expanded: 0,
          generated: 0,
          statesSeen: 0,
          workers: 0,
          branches: 0,
          elapsedMs: Date.now() - startedAt,
        },
      };
    }

    const rootMoves = generateLegalMoves(prepared);
    if (rootMoves.length === 0) {
      return {
        status: "proved-impossible",
        moves: [],
        prefixMoves,
        optimal,
        moveMode: supermoves ? "with-supermoves" : "without-supermoves",
        stats: {
          expanded: 0,
          generated: 0,
          statesSeen: 0,
          workers: 0,
          branches: 0,
          elapsedMs: Date.now() - startedAt,
        },
        message: "No legal continuation exists from this position.",
      };
    }

    const hardwareThreads =
      typeof navigator !== "undefined" && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    const requestedThreads = Math.max(1, options.threads ?? Math.min(4, hardwareThreads));
    const workerCount = Math.min(requestedThreads, rootMoves.length);
    const buckets = Array.from({ length: workerCount }, () => [] as number[]);
    rootMoves.forEach((_move, index) => {
      buckets[index % workerCount].push(index);
    });

    return new Promise<ParallelSolveResult>((resolve, reject) => {
      this.settle = resolve;

      let completedWorkers = 0;
      let limitSeen = false;
      let bestMoves: Move[] | null = null;
      let bestMoveCount = Number.POSITIVE_INFINITY;
      const activeWorkerCount = workerCount;

      const overall = () => {
        return this.workers.reduce(
          (totals, slot) => ({
            expanded: totals.expanded + slot.expanded,
            generated: totals.generated + slot.generated,
            statesSeen: totals.statesSeen + slot.statesSeen,
            foundationCount: Math.max(totals.foundationCount, slot.foundationCount),
            frontier: totals.frontier + slot.frontier,
          }),
          {
            expanded: 0,
            generated: 0,
            statesSeen: 0,
            foundationCount: 0,
            frontier: 0,
          },
        );
      };

      const finishIfComplete = () => {
        if (completedWorkers !== this.workers.length || this.cancelled) {
          return;
        }
        const current = overall();
        this.disposeWorkers();
        const status = limitSeen
          ? "limit"
          : bestMoves
            ? "solved"
            : "proved-impossible";
        resolve({
          status,
          moves: status === "solved" ? bestMoves ?? [] : [],
          prefixMoves,
          optimal,
          moveMode: supermoves ? "with-supermoves" : "without-supermoves",
          stats: {
            expanded: current.expanded,
            generated: current.generated,
            statesSeen: current.statesSeen,
            workers: activeWorkerCount,
            branches: rootMoves.length,
            elapsedMs: Date.now() - startedAt,
          },
          message: status === "limit"
            ? "The search limits were reached before every branch could be exhausted."
            : status === "proved-impossible"
              ? "Every legal continuation was exhausted without reaching a solution."
              : undefined,
        });
      };

      this.workers = buckets.map((branchIndexes) => {
        const worker = new Worker(new URL("./search.worker.ts", import.meta.url), {
          type: "module",
          name: "freecell-zobrist-search",
        });
        const slot: WorkerSlot = {
          worker,
          expanded: 0,
          generated: 0,
          statesSeen: 0,
          frontier: 0,
          foundationCount: prepared.foundationCount,
          done: false,
          finishedStatus: "exhausted",
        };

        worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
          if (this.cancelled) {
            return;
          }
          const message = event.data;

          if (message.type === "progress") {
            slot.expanded = message.expanded;
            slot.generated = message.generated;
            slot.statesSeen = message.statesSeen;
            slot.frontier = message.frontier;
            slot.foundationCount = message.foundationCount;
            const current = overall();
            options.onProgress?.({
              ...current,
              workers: this.workers.length,
              elapsedMs: Date.now() - startedAt,
              supermoves,
            });
            return;
          }

          if (message.type === "solved") {
            slot.expanded = message.stats.expanded;
            slot.generated = message.stats.generated;
            slot.statesSeen = message.stats.statesSeen;
            const current = overall();
            this.disposeWorkers();
            resolve({
              status: "solved",
              moves: message.moves,
              prefixMoves,
              optimal,
              moveMode: supermoves ? "with-supermoves" : "without-supermoves",
              stats: {
                expanded: current.expanded,
                generated: current.generated,
                statesSeen: current.statesSeen,
                workers: activeWorkerCount,
                branches: rootMoves.length,
                elapsedMs: Date.now() - startedAt,
              },
            });
            return;
          }

          if (message.type === "optimal-finished") {
            slot.expanded = message.stats.expanded;
            slot.generated = message.stats.generated;
            slot.statesSeen = message.stats.statesSeen;
            slot.done = true;
            if (message.status === "limit") {
              limitSeen = true;
            }
            if (message.moves && (message.moveCount ?? Number.POSITIVE_INFINITY) < bestMoveCount) {
              bestMoves = message.moves;
              bestMoveCount = message.moveCount ?? message.moves.length;
            }
            completedWorkers += 1;
            finishIfComplete();
            return;
          }

          if (message.type === "finished") {
            slot.expanded = message.stats.expanded;
            slot.generated = message.stats.generated;
            slot.statesSeen = message.stats.statesSeen;
            slot.done = true;
            slot.finishedStatus = message.status;
            if (message.status === "limit") {
              limitSeen = true;
            }
            completedWorkers += 1;
            finishIfComplete();
            return;
          }

          if (message.type === "error") {
            this.disposeWorkers();
            reject(new Error(message.message));
          }
        };

        worker.onerror = (event) => {
          this.disposeWorkers();
          reject(new Error(event.message || "Search worker failed."));
        };

        const request: SolveWorkerRequest = {
          type: "solve",
          start: prepared.toSnapshot(),
          rootMoves,
          branchIndexes,
          maxExpandedPerBranch: maxExpanded,
          weight,
          optimal,
          supermoves,
          deadline,
          hashBits,
        };
        worker.postMessage(request);
        return slot;
      });
    });
  }

  cancel(): void {
    if (this.workers.length === 0 && !this.settle) {
      return;
    }
    const settle = this.settle;
    this.cancelled = true;
    this.disposeWorkers();
    this.settle = null;
    settle?.({
      status: "cancelled",
      moves: [],
      prefixMoves: [],
      optimal: false,
      stats: {
        expanded: 0,
        generated: 0,
        statesSeen: 0,
        workers: 0,
        branches: 0,
        elapsedMs: 0,
      },
    });
  }

  private disposeWorkers(): void {
    for (const slot of this.workers) {
      slot.worker.terminate();
    }
    this.workers = [];
    this.settle = null;
  }
}

export function deadlineForTimeLimit(
  startedAt: number,
  timeLimitMs: number,
): number {
  return timeLimitMs === 0
    ? Number.POSITIVE_INFINITY
    : startedAt + timeLimitMs;
}
