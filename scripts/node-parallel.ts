import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import {
  advanceSafeFoundations,
  generateLegalMoves,
  type Move,
} from "../src/solver/moves";
import {
  DEFAULT_MAX_TABLE_ENTRIES,
  DEFAULT_SEARCH_WEIGHT,
  type SearchLimitReason,
  type SearchProgress,
} from "../src/solver/search";
import { GameState, type PositionSnapshot } from "../src/solver/state";
import type { HashBits } from "../src/solver/zobrist";
import type {
  ThreadResponse,
  ThreadSolveRequest,
  ThreadSearchStats,
} from "./thread-protocol";

export interface NodeParallelOptions {
  threads?: number;
  maxExpandedPerBranch?: number;
  maxTableEntriesPerBranch?: number;
  weight?: number;
  optimal?: boolean;
  deadline?: number;
  supermoves?: boolean;
  shouldStop?: () => boolean;
  hashBits?: HashBits;
  onProgress?: (progress: NodeParallelProgress) => void;
}

export interface NodeParallelProgress extends SearchProgress {
  expanded: number;
  generated: number;
  statesSeen: number;
  workers: number;
  elapsedMs: number;
}

export interface NodeParallelResult {
  status: "solved" | "exhausted" | "limit" | "cancelled";
  limitReason: SearchLimitReason | null;
  moves: Move[];
  prefixMoves: Move[];
  expanded: number;
  generated: number;
  statesSeen: number;
  workers: number;
  branches: number;
  elapsedMs: number;
}

interface WorkerSlot {
  worker: Worker;
  stats: ThreadSearchStats;
  frontier: number;
  foundationCount: number;
  done: boolean;
}

export function defaultThreadCount(): number {
  return Math.max(1, availableParallelism());
}

export async function solveWithThreads(
  snapshot: PositionSnapshot,
  options: NodeParallelOptions = {},
): Promise<NodeParallelResult> {
  const startedAt = now();
  const hashBits = options.hashBits ?? 64;
  const prepared = GameState.fromSnapshot(snapshot, hashBits);
  const prefixMoves = advanceSafeFoundations(prepared);
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  const maxExpandedPerBranch = options.maxExpandedPerBranch ?? 10_000_000;
  const maxTableEntriesPerBranch =
    options.maxTableEntriesPerBranch ??
    (options.maxExpandedPerBranch === 0 ? 0 : DEFAULT_MAX_TABLE_ENTRIES);
  const optimal = options.optimal ?? false;
  const weight = optimal ? 1 : options.weight ?? DEFAULT_SEARCH_WEIGHT;
  const supermoves = options.supermoves ?? true;

  if (prepared.isSolved()) {
    return result(
      "solved",
      null,
      [],
      prefixMoves,
      0,
      0,
      0,
      0,
      0,
      startedAt,
    );
  }

  const rootMoves = generateLegalMoves(prepared, { supermoves });
  if (rootMoves.length === 0) {
    return result(
      "exhausted",
      null,
      [],
      prefixMoves,
      0,
      0,
      0,
      0,
      0,
      startedAt,
    );
  }

  const requestedThreads = Math.max(1, options.threads ?? defaultThreadCount());
  const workerCount = Math.min(requestedThreads, rootMoves.length);
  const buckets = Array.from({ length: workerCount }, () => [] as number[]);
  rootMoves.forEach((_move, index) => {
    buckets[index % workerCount].push(index);
  });

  return new Promise<NodeParallelResult>((resolve, reject) => {
    const workers: WorkerSlot[] = [];
    let completedWorkers = 0;
    let settled = false;
    let limitSeen = false;
    let limitReason: SearchLimitReason | null = null;
    let bestMoves: Move[] | null = null;
    let bestMoveCount = Number.POSITIVE_INFINITY;

    const poll = setInterval(() => {
      if (options.shouldStop?.()) {
        finish("cancelled", [], "stopped");
      }
    }, 50);

    const totals = () => {
      return workers.reduce(
        (sum, slot) => ({
          expanded: sum.expanded + slot.stats.expanded,
          generated: sum.generated + slot.stats.generated,
          statesSeen: sum.statesSeen + slot.stats.statesSeen,
          frontier: sum.frontier + slot.frontier,
          foundationCount: Math.max(sum.foundationCount, slot.foundationCount),
        }),
        {
          expanded: 0,
          generated: 0,
          statesSeen: 0,
          frontier: 0,
          foundationCount: prepared.foundationCount,
        },
      );
    };

    const finish = (
      status: NodeParallelResult["status"],
      moves: Move[],
      reason: SearchLimitReason | null = null,
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearInterval(poll);
      const current = totals();
      for (const slot of workers) {
        void slot.worker.terminate();
      }
      resolve(
        result(
          status,
          reason,
          moves,
          prefixMoves,
          current.expanded,
          current.generated,
          current.statesSeen,
          workerCount,
          rootMoves.length,
          startedAt,
        ),
      );
    };

    const fail = (error: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearInterval(poll);
      for (const slot of workers) {
        void slot.worker.terminate();
      }
      reject(error);
    };

    const finishAllBranches = (): void => {
      if (limitSeen) {
        finish("limit", [], limitReason);
      } else if (bestMoves) {
        finish("solved", bestMoves);
      } else {
        finish("exhausted", []);
      }
    };

    buckets.forEach((branchIndexes) => {
      const request: ThreadSolveRequest = {
        start: prepared.toSnapshot(),
        rootMoves,
        branchIndexes,
        maxExpandedPerBranch,
        maxTableEntriesPerBranch,
        weight,
        optimal,
        deadline,
        supermoves,
        hashBits,
      };
      const worker = new Worker(
        new URL("./thread-search.worker.ts", import.meta.url),
        {
          workerData: request,
          execArgv: ["--import", "tsx"],
        },
      );
      const slot: WorkerSlot = {
        worker,
        stats: { expanded: 0, generated: 0, statesSeen: 0 },
        frontier: 0,
        foundationCount: prepared.foundationCount,
        done: false,
      };
      workers.push(slot);

      worker.on("message", (message: ThreadResponse) => {
        if (settled) {
          return;
        }
        if (message.type === "progress") {
          slot.stats = {
            expanded: message.expanded,
            generated: message.generated,
            statesSeen: message.statesSeen,
          };
          slot.frontier = message.frontier;
          slot.foundationCount = message.foundationCount;
          const current = totals();
          options.onProgress?.({
            expanded: current.expanded,
            generated: current.generated,
            statesSeen: current.statesSeen,
            frontier: current.frontier,
            foundationCount: current.foundationCount,
            workers: workerCount,
            elapsedMs: now() - startedAt,
          });
          return;
        }
        if (message.type === "solved") {
          slot.stats = message.stats;
          finish("solved", message.moves);
          return;
        }
        if (message.type === "optimal-finished") {
          slot.stats = message.stats;
          slot.done = true;
          if (message.status === "limit") {
            limitSeen = true;
            limitReason ??= message.limitReason;
          }
          if (
            message.moves &&
            (message.moveCount ?? Number.POSITIVE_INFINITY) < bestMoveCount
          ) {
            bestMoves = message.moves;
            bestMoveCount = message.moveCount ?? message.moves.length;
          }
          completedWorkers += 1;
          if (completedWorkers === workers.length) {
            finishAllBranches();
          }
          return;
        }
        if (message.type === "finished") {
          slot.stats = message.stats;
          slot.done = true;
          if (message.status === "limit") {
            limitSeen = true;
            limitReason ??= message.limitReason;
          }
          completedWorkers += 1;
          if (completedWorkers === workers.length) {
            finish(limitSeen ? "limit" : "exhausted", [], limitReason);
          }
          return;
        }
        if (message.type === "error") {
          fail(new Error(message.message));
        }
      });

      worker.on("error", (error) => {
        fail(error instanceof Error ? error : new Error(String(error)));
      });

      worker.on("exit", (code) => {
        if (!settled && !slot.done && code !== 0) {
          fail(new Error(`Search worker exited with code ${code}.`));
        }
      });
    });
  });
}

function result(
  status: NodeParallelResult["status"],
  limitReason: SearchLimitReason | null,
  moves: Move[],
  prefixMoves: Move[],
  expanded: number,
  generated: number,
  statesSeen: number,
  workers: number,
  branches: number,
  startedAt: number,
): NodeParallelResult {
  return {
    status,
    limitReason,
    moves,
    prefixMoves,
    expanded,
    generated,
    statesSeen,
    workers,
    branches,
    elapsedMs: now() - startedAt,
  };
}

function now(): number {
  return performance.now();
}
