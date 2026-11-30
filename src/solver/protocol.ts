import type { Move } from "./moves";
import type { PositionSnapshot } from "./state";
import type { HashBits } from "./zobrist";

export interface WorkerSearchStats {
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  elapsedMs: number;
}

export interface SolveWorkerRequest {
  type: "solve";
  start: PositionSnapshot;
  rootMoves: Move[];
  branchIndexes: number[];
  maxExpandedPerBranch: number;
  weight: number;
  optimal: boolean;
  supermoves: boolean;
  deadline: number;
  hashBits: HashBits;
}

export interface WorkerProgressMessage {
  type: "progress";
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  foundationCount: number;
}

export interface WorkerSolvedMessage {
  type: "solved";
  moves: Move[];
  stats: WorkerSearchStats;
}

export interface WorkerFinishedMessage {
  type: "finished";
  status: "exhausted" | "limit";
  branchesCompleted: number;
  stats: WorkerSearchStats;
}

export interface WorkerOptimalFinishedMessage {
  type: "optimal-finished";
  status: "solved" | "exhausted" | "limit";
  moves: Move[] | null;
  moveCount: number | null;
  stats: WorkerSearchStats;
}

export interface WorkerErrorMessage {
  type: "error";
  message: string;
}

export type WorkerResponse =
  | WorkerProgressMessage
  | WorkerSolvedMessage
  | WorkerFinishedMessage
  | WorkerOptimalFinishedMessage
  | WorkerErrorMessage;
