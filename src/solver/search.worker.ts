import { advanceSafeFoundations, applyMove, type Move } from "./moves";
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
  const start = GameState.fromSnapshot(request.start, request.hashBits);
  let expanded = 0;
  let generated = 0;
  let statesSeen = 0;
  let branchesCompleted = 0;
  let hitLimit = false;
  let bestMoves: Move[] | null = null;
  let bestMoveCount = Number.POSITIVE_INFINITY;
  const startedAt = Date.now();

  for (const branchIndex of request.branchIndexes) {
    if (cancelled || Date.now() >= request.deadline) {
      hitLimit = true;
      break;
    }

    const branchState = start.clone();
    const rootMove = request.rootMoves[branchIndex];
    applyMove(branchState, rootMove);
    const rootFoundationMoves = advanceSafeFoundations(branchState);

    const result = solveFromState(branchState, {
      maxExpanded: request.maxExpandedPerBranch,
      weight: request.weight,
      optimal: request.optimal,
      supermoves: request.supermoves,
      deadline: request.deadline,
      shouldStop: () => cancelled,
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
    branchesCompleted += 1;

    if (result.status === "solved") {
      const moves = [rootMove, ...rootFoundationMoves, ...result.moves];
      if (request.optimal) {
        if (moves.length < bestMoveCount) {
          bestMoves = moves;
          bestMoveCount = moves.length;
        }
        continue;
      }
      post({
        type: "solved",
        moves,
        stats: {
          expanded,
          generated,
          statesSeen,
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

  if (request.optimal) {
    post({
      type: "optimal-finished",
      status: hitLimit ? "limit" : bestMoves ? "solved" : "exhausted",
      moves: bestMoves,
      moveCount: bestMoves ? bestMoveCount : null,
      stats: {
        expanded,
        generated,
        statesSeen,
        frontier: 0,
        elapsedMs: Date.now() - startedAt,
      },
    });
    return;
  }

  post({
    type: "finished",
    status: hitLimit ? "limit" : "exhausted",
    branchesCompleted,
    stats: {
      expanded,
      generated,
      statesSeen,
      frontier: 0,
      elapsedMs: Date.now() - startedAt,
    },
  });
}

function post(message: WorkerResponse): void {
  self.postMessage(message);
}
