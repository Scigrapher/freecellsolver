import { parentPort, workerData } from "node:worker_threads";
import { advanceFoundations, applyMove } from "../src/solver/moves";
import { solveFromState } from "../src/solver/search";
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
  const start = GameState.fromSnapshot(job.start);
  let expanded = 0;
  let generated = 0;
  let statesSeen = 0;
  let hitLimit = false;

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
    const rootFoundationMoves = advanceFoundations(branchState);

    const result = solveFromState(branchState, {
      maxExpanded: job.maxExpandedPerBranch,
      weight: job.weight,
      supermoves: job.supermoves,
      deadline: job.deadline,
      onProgress: (progress) => {
        post({
          type: "progress",
          expanded,
          generated,
          statesSeen,
          frontier: progress.frontier,
          foundationCount: progress.foundationCount,
        });
      },
    });

    expanded += result.expanded;
    generated += result.generated;
    statesSeen += result.statesSeen;

    if (result.status === "solved") {
      post({
        type: "solved",
        moves: [rootMove, ...rootFoundationMoves, ...result.moves],
        stats: stats(),
      });
      return;
    }
    if (result.status === "limit") {
      hitLimit = true;
      if (Date.now() >= job.deadline) {
        break;
      }
    }
  }

  post({
    type: "finished",
    status: hitLimit ? "limit" : "exhausted",
    stats: stats(),
  });
}

function post(message: ThreadResponse): void {
  parentPort?.postMessage(message);
}
