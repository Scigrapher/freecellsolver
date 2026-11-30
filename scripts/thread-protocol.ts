import type { Move } from "../src/solver/moves";
import type { PositionSnapshot } from "../src/solver/state";
import type { HashBits } from "../src/solver/zobrist";

export interface ThreadSolveRequest {
  start: PositionSnapshot;
  rootMoves: Move[];
  branchIndexes: number[];
  maxExpandedPerBranch: number;
  weight: number;
  optimal: boolean;
  deadline: number;
  supermoves: boolean;
  hashBits: HashBits;
}

export interface ThreadSearchStats {
  expanded: number;
  generated: number;
  statesSeen: number;
}

export interface ThreadProgressMessage {
  type: "progress";
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  foundationCount: number;
}

export interface ThreadSolvedMessage {
  type: "solved";
  moves: Move[];
  stats: ThreadSearchStats;
}

export interface ThreadFinishedMessage {
  type: "finished";
  status: "exhausted" | "limit";
  stats: ThreadSearchStats;
}

export interface ThreadOptimalFinishedMessage {
  type: "optimal-finished";
  status: "solved" | "exhausted" | "limit";
  moves: Move[] | null;
  moveCount: number | null;
  stats: ThreadSearchStats;
}

export interface ThreadErrorMessage {
  type: "error";
  message: string;
}

export type ThreadResponse =
  | ThreadProgressMessage
  | ThreadSolvedMessage
  | ThreadFinishedMessage
  | ThreadOptimalFinishedMessage
  | ThreadErrorMessage;
