import { isDescendingAlternating, rankOf } from "./cards";
import {
  advanceFoundations,
  applyMove,
  generateLegalMoves,
  type Move,
} from "./moves";
import type { GameState } from "./state";

export interface SearchProgress {
  expanded: number;
  frontier: number;
  foundationCount: number;
}

export interface SearchOptions {
  maxExpanded?: number;
  weight?: number;
  /** Absolute deadline as epoch milliseconds from Date.now(). */
  deadline?: number;
  optimal?: boolean;
  supermoves?: boolean;
  shouldStop?: () => boolean;
  onProgress?: (progress: SearchProgress) => void;
}

export interface SearchResult {
  status: "solved" | "exhausted" | "limit";
  moves: Move[];
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  elapsedMs: number;
}

interface SearchNode {
  state: GameState | null;
  parent: SearchNode | null;
  movesFromParent: Move[];
  g: number;
  h: number;
  f: number;
  hashLo: number;
  hashHi: number;
  sequence: number;
}

class BinaryHeap {
  private items: SearchNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: SearchNode): void {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): SearchNode | undefined {
    if (this.items.length === 0) {
      return undefined;
    }
    const first = this.items[0];
    const last = this.items.pop() as SearchNode;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return first;
  }

  private bubbleUp(index: number): void {
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!isBetter(this.items[index], this.items[parent])) {
        break;
      }
      [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
      index = parent;
    }
  }

  private bubbleDown(index: number): void {
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let best = index;

      if (left < this.items.length && isBetter(this.items[left], this.items[best])) {
        best = left;
      }
      if (right < this.items.length && isBetter(this.items[right], this.items[best])) {
        best = right;
      }
      if (best === index) {
        break;
      }
      [this.items[index], this.items[best]] = [this.items[best], this.items[index]];
      index = best;
    }
  }
}

function isBetter(a: SearchNode, b: SearchNode): boolean {
  if (a.f !== b.f) {
    return a.f < b.f;
  }
  if (a.h !== b.h) {
    return a.h < b.h;
  }
  return a.sequence < b.sequence;
}

class TranspositionTable {
  private readonly mask: number;
  private readonly keysLo: Uint32Array;
  private readonly keysHi: Uint32Array;
  private readonly costs: Uint32Array;
  private count = 0;

  constructor(maxExpanded: number) {
    let capacity = 65_536;
    while (capacity < maxExpanded * 2 && capacity < 2_097_152) {
      capacity *= 2;
    }
    this.mask = capacity - 1;
    this.keysLo = new Uint32Array(capacity);
    this.keysHi = new Uint32Array(capacity);
    this.costs = new Uint32Array(capacity);
    this.costs.fill(0xffffffff);
  }

  get size(): number {
    return this.count;
  }

  tryInsert(hashLo: number, hashHi: number, cost: number): "stored" | "worse" | "full" {
    let slot =
      (hashLo ^ Math.imul(hashHi, 0x9e3779b1) ^ (hashLo >>> 16)) & this.mask;

    for (let probes = 0; probes <= 64; probes += 1) {
      const storedCost = this.costs[slot];
      if (storedCost === 0xffffffff) {
        this.keysLo[slot] = hashLo;
        this.keysHi[slot] = hashHi;
        this.costs[slot] = cost;
        this.count += 1;
        return "stored";
      }
      if (this.keysLo[slot] === hashLo && this.keysHi[slot] === hashHi) {
        if (cost < storedCost) {
          this.costs[slot] = cost;
          return "stored";
        }
        return "worse";
      }
      slot = (slot + 1) & this.mask;
    }

    return "full";
  }

  bestCost(hashLo: number, hashHi: number): number | undefined {
    let slot =
      (hashLo ^ Math.imul(hashHi, 0x9e3779b1) ^ (hashLo >>> 16)) & this.mask;

    for (let probes = 0; probes <= 64; probes += 1) {
      const storedCost = this.costs[slot];
      if (storedCost === 0xffffffff) {
        return undefined;
      }
      if (this.keysLo[slot] === hashLo && this.keysHi[slot] === hashHi) {
        return storedCost;
      }
      slot = (slot + 1) & this.mask;
    }
    return undefined;
  }
}

export function heuristic(state: GameState): number {
  const remaining = 52 - state.foundationCount;
  if (remaining === 0) {
    return 0;
  }

  let disorder = 0;
  let lowCardsBelowTop = 0;

  for (const column of state.columns) {
    for (let index = 1; index < column.length; index += 1) {
      if (!isDescendingAlternating(column[index - 1], column[index])) {
        disorder += 1;
      }
    }
    for (let index = 0; index < column.length - 1; index += 1) {
      if (rankOf(column[index]) <= 2) {
        lowCardsBelowTop += 1;
      }
    }
  }

  const occupiedCells = state.occupiedFreeCellCount;
  const emptyColumns = state.emptyColumnCount;
  const trapped = occupiedCells === 4 && emptyColumns === 0 ? 4 : 0;

  return Math.max(
    remaining,
    remaining +
      disorder * 1.9 +
      lowCardsBelowTop * 0.22 +
      occupiedCells * 1.3 +
      trapped -
      emptyColumns * 0.5,
  );
}

export function remainingCardHeuristic(state: GameState): number {
  return 52 - state.foundationCount;
}

export function solveFromState(
  initialState: GameState,
  options: SearchOptions = {},
): SearchResult {
  const startedAt = now();
  const maxExpanded = options.maxExpanded ?? 500_000;
  const optimal = options.optimal ?? false;
  const weight = optimal ? 1 : options.weight ?? 1.28;
  const heuristicForState = optimal ? remainingCardHeuristic : heuristic;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  const table = new TranspositionTable(maxExpanded);
  const frontier = new BinaryHeap();
  let expanded = 0;
  let generated = 0;
  let sequence = 0;
  let tableFull = false;

  const initialH = heuristicForState(initialState);
  const root: SearchNode = {
    state: initialState.clone(),
    parent: null,
    movesFromParent: [],
    g: 0,
    h: initialH,
    f: initialH * weight,
    hashLo: initialState.hashLo,
    hashHi: initialState.hashHi,
    sequence: sequence++,
  };
  table.tryInsert(root.hashLo, root.hashHi, 0);
  frontier.push(root);

  if (initialState.isSolved()) {
    return {
      status: "solved",
      moves: [],
      expanded,
      generated,
      statesSeen: table.size,
      frontier: 0,
      elapsedMs: now() - startedAt,
    };
  }

  while (frontier.size > 0) {
    if (
      expanded >= maxExpanded ||
      tableFull ||
      Date.now() >= deadline ||
      options.shouldStop?.()
    ) {
      return {
        status: "limit",
        moves: [],
        expanded,
        generated,
        statesSeen: table.size,
        frontier: frontier.size,
        elapsedMs: now() - startedAt,
      };
    }

    const node = frontier.pop();
    if (!node || node.state === null) {
      continue;
    }
    const bestKnownCost = table.bestCost(node.hashLo, node.hashHi);
    if (bestKnownCost !== undefined && bestKnownCost < node.g) {
      node.state = null;
      continue;
    }
    if (node.state.isSolved()) {
      return {
        status: "solved",
        moves: reconstructMoves(node),
        expanded,
        generated,
        statesSeen: table.size,
        frontier: frontier.size,
        elapsedMs: now() - startedAt,
      };
    }

    const state = node.state;
    node.state = null;
    expanded += 1;

    for (const move of generateLegalMoves(state, {
      supermoves: options.supermoves,
    })) {
      generated += 1;
      const childState = state.clone();
      applyMove(childState, move);
      const foundationMoves = advanceFoundations(childState);
      const movesFromParent = [move, ...foundationMoves];
      const g = node.g + movesFromParent.length;
      const hashLo = childState.hashLo;
      const hashHi = childState.hashHi;
      const insertion = table.tryInsert(hashLo, hashHi, g);

      if (insertion === "full") {
        tableFull = true;
        break;
      }
      if (insertion === "worse") {
        continue;
      }

      const h = heuristicForState(childState);
      const child: SearchNode = {
        state: childState,
        parent: node,
        movesFromParent,
        g,
        h,
        f: g + h * weight,
        hashLo,
        hashHi,
        sequence: sequence++,
      };

      if (childState.isSolved() && !optimal) {
        return {
          status: "solved",
          moves: reconstructMoves(child),
          expanded,
          generated,
          statesSeen: table.size,
          frontier: frontier.size,
          elapsedMs: now() - startedAt,
        };
      }

      frontier.push(child);
    }

    if (expanded % 256 === 0) {
      options.onProgress?.({
        expanded,
        frontier: frontier.size,
        foundationCount: state.foundationCount,
      });
    }
  }

  return {
    status: "exhausted",
    moves: [],
    expanded,
    generated,
    statesSeen: table.size,
    frontier: 0,
    elapsedMs: now() - startedAt,
  };
}

function reconstructMoves(goal: SearchNode): Move[] {
  const chunks: Move[][] = [];
  let node: SearchNode | null = goal;

  while (node?.parent) {
    chunks.push(node.movesFromParent);
    node = node.parent;
  }

  const moves: Move[] = [];
  for (let index = chunks.length - 1; index >= 0; index -= 1) {
    moves.push(...chunks[index]);
  }
  return moves;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
