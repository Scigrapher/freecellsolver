import { parentPort, workerData } from "node:worker_threads";
import {
  advanceSafeFoundations,
  applyMove,
  type Move,
} from "../src/solver/moves";
import {
  solveFromState,
  type SearchLimitReason,
} from "../src/solver/search";
import { GameState } from "../src/solver/state";
import type {
  ThreadResponse,
  ThreadSearchStats,
  ThreadSolveRequest,
} from "./thread-protocol";

const request = workerData as ThreadSolveRequest;

try {
  runSearch(request);
} catch (error) {
  post({
    type: "error",
    message: error instanceof Error ? error.message : String(error),
  });
}

function runSearch(job: ThreadSolveRequest): void {
  const start = GameState.fromSnapshot(job.start, job.hashBits);
  let expanded = 0;
  let generated = 0;
  let statesSeen = 0;
  let hitLimit = false;
  let limitReason: SearchLimitReason | null = null;
  let bestMoves: Move[] | null = null;
  let bestMoveCount = Number.POSITIVE_INFINITY;

  const stats = (): ThreadSearchStats => ({
    expanded,
    generated,
    statesSeen,
  });

  for (const branchIndex of job.branchIndexes) {
    if (Date.now() >= job.deadline) {
      hitLimit = true;
      break;
    }

    const branchState = start.clone();
    const rootMove = job.rootMoves[branchIndex];
    applyMove(branchState, rootMove);
    const rootFoundationMoves = advanceSafeFoundations(branchState);

    const result = solveFromState(branchState, {
      maxExpanded: job.maxExpandedPerBranch,
      maxTableEntries: job.maxTableEntriesPerBranch,
      weight: job.weight,
      optimal: job.optimal,
      supermoves: job.supermoves,
      deadline: job.deadline,
      onProgress: (progress) => {
        post({
          type: "progress",
          expanded: expanded + progress.expanded,
          generated: generated + progress.generated,
          statesSeen: statesSeen + progress.statesSeen,
          frontier: progress.frontier,
          foundationCount: progress.foundationCount,
        });
      },
    });

    expanded += result.expanded;
    generated += result.generated;
    statesSeen += result.statesSeen;

    if (result.status === "solved") {
      const moves = [rootMove, ...rootFoundationMoves, ...result.moves];
      if (job.optimal) {
        if (moves.length < bestMoveCount) {
          bestMoves = moves;
          bestMoveCount = moves.length;
        }
        continue;
      }
      post({
        type: "solved",
        moves,
        stats: stats(),
      });
      return;
    }
    if (result.status === "limit") {
      hitLimit = true;
      limitReason ??= result.limitReason;
      if (Date.now() >= job.deadline) {
        break;
      }
    }
  }

  if (job.optimal) {
    post({
      type: "optimal-finished",
      status: hitLimit ? "limit" : bestMoves ? "solved" : "exhausted",
      limitReason: hitLimit ? limitReason : null,
      moves: bestMoves,
      moveCount: bestMoves ? bestMoveCount : null,
      stats: stats(),
    });
    return;
  }

  post({
    type: "finished",
    status: hitLimit ? "limit" : "exhausted",
    limitReason: hitLimit ? limitReason : null,
    stats: stats(),
  });
}

function post(message: ThreadResponse): void {
  parentPort?.postMessage(message);
}
