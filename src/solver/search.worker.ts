import { advanceFoundations, applyMove } from "./moves";
import type {
  SolveWorkerRequest,
  WorkerResponse,
} from "./protocol";
import { solveFromState } from "./search";
import { GameState } from "./state";

let cancelled = false;

self.onmessage = (event: MessageEvent<SolveWorkerRequest>) => {
  if (event.data.type !== "solve") {
    return;
  }

  cancelled = false;
  try {
    runSearch(event.data);
  } catch (error) {
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

function runSearch(request: SolveWorkerRequest): void {
  const start = GameState.fromSnapshot(request.start);
  let expanded = 0;
  let generated = 0;
  let branchesCompleted = 0;
  let hitLimit = false;
  const startedAt = Date.now();

  const emitProgress = (frontier: number, foundationCount: number) => {
    post({
      type: "progress",
      expanded,
      generated,
      frontier,
      foundationCount,
    });
  };

  for (const branchIndex of request.branchIndexes) {
    if (cancelled || Date.now() >= request.deadline) {
      hitLimit = true;
      break;
    }

    const branchState = start.clone();
    const rootMove = request.rootMoves[branchIndex];
    applyMove(branchState, rootMove);
    const rootFoundationMoves = advanceFoundations(branchState);

    const result = solveFromState(branchState, {
      maxExpanded: request.maxExpandedPerBranch,
      weight: request.weight,
      supermoves: request.supermoves,
      deadline: request.deadline,
      shouldStop: () => cancelled,
      onProgress: (progress) => {
        emitProgress(progress.frontier, progress.foundationCount);
      },
    });

    expanded += result.expanded;
    generated += result.generated;
    branchesCompleted += 1;

    if (result.status === "solved") {
      post({
        type: "solved",
        moves: [rootMove, ...rootFoundationMoves, ...result.moves],
        stats: {
          expanded,
          generated,
          frontier: result.frontier,
          elapsedMs: Date.now() - startedAt,
        },
      });
      return;
    }
    if (result.status === "limit") {
      hitLimit = true;
      if (cancelled || Date.now() >= request.deadline) {
        break;
      }
    }
  }

  post({
    type: "finished",
    status: hitLimit ? "limit" : "exhausted",
    branchesCompleted,
    stats: {
      expanded,
      generated,
      frontier: 0,
      elapsedMs: Date.now() - startedAt,
    },
  });
}

function post(message: WorkerResponse): void {
  self.postMessage(message);
}
