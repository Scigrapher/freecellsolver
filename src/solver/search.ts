import { isDescendingAlternating, rankOf } from "./cards";
import {
  advanceFoundations,
  advanceFoundationsInPlace,
  applyKnownLegalMove,
  generateLegalMoves,
  undoAppliedMoves,
  type AppliedMove,
  type Move,
} from "./moves";
import type { GameState } from "./state";
import type { HashBits } from "./zobrist";

export interface SearchProgress {
  expanded: number;
  generated: number;
  statesSeen: number;
  frontier: number;
  foundationCount: number;
}

export interface SearchOptions {
  /**
   * Maximum expanded search nodes. Set to 0 to disable this limit.
   * The transposition table's separate capacity ceiling still applies.
   */
  maxExpanded?: number;
  /**
   * Maximum transposition-table entries per branch. Set to 0 to remove the
   * fixed cap and grow until the process runs out of memory.
   */
  maxTableEntries?: number;
  weight?: number;
  /** Absolute deadline as epoch milliseconds from Date.now(). */
  deadline?: number;
  optimal?: boolean;
  supermoves?: boolean;
  shouldStop?: () => boolean;
  onProgress?: (progress: SearchProgress) => void;
}

export const DEFAULT_MAX_TABLE_ENTRIES = 2_097_152;
export const MIN_TABLE_ENTRIES = 65_536;
const MAX_INDEXABLE_TABLE_CAPACITY = 2 ** 30;

export type SearchLimitReason =
  | "max-expanded"
  | "time-limit"
  | "table-capacity"
  | "stopped";

export interface SearchResult {
  status: "solved" | "exhausted" | "limit";
  limitReason: SearchLimitReason | null;
  moves: Move[];
  expanded: number;
  generated: number;
  statesSeen: number;
  hashCollisions: number;
  frontier: number;
  elapsedMs: number;
}

interface SearchNode {
  parent: SearchNode | null;
  move: Move | null;
  g: number;
  h: number;
  f: number;
  hashLo: number;
  hashHi: number;
  hashLo2: number;
  hashHi2: number;
  sequence: number;
}

interface AppliedPathEntry {
  node: SearchNode;
  applications: AppliedMove[];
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
  private readonly hashBits: HashBits;
  private mask: number;
  private keysLo: Uint32Array;
  private keysHi: Uint32Array;
  private keysLo2: Uint32Array;
  private keysHi2: Uint32Array;
  private costs: Uint32Array;
  private readonly maxCapacity: number;
  private count = 0;
  private collisionCount = 0;

  constructor(
    maxExpanded: number,
    hashBits: HashBits,
    maxTableEntries: number,
  ) {
    this.hashBits = hashBits;
    let maxCapacity = MIN_TABLE_ENTRIES;
    const configuredLimit = maxTableEntries === 0
      ? MAX_INDEXABLE_TABLE_CAPACITY
      : Math.min(maxTableEntries, MAX_INDEXABLE_TABLE_CAPACITY);
    const expansionLimit = Number.isFinite(maxExpanded)
      ? Math.min(maxExpanded * 2, MAX_INDEXABLE_TABLE_CAPACITY)
      : MAX_INDEXABLE_TABLE_CAPACITY;
    const targetCapacity = Math.min(configuredLimit, expansionLimit);
    const tableConstrained =
      maxTableEntries !== 0 && maxTableEntries < expansionLimit;
    while (
      (tableConstrained
        ? maxCapacity * 2 <= targetCapacity
        : maxCapacity < targetCapacity) &&
      maxCapacity < MAX_INDEXABLE_TABLE_CAPACITY
    ) {
      maxCapacity *= 2;
    }
    const capacity = Math.min(65_536, maxCapacity);
    this.maxCapacity = maxCapacity;
    this.mask = capacity - 1;
    this.keysLo = new Uint32Array(capacity);
    this.keysHi = new Uint32Array(capacity);
    this.keysLo2 = new Uint32Array(hashBits === 128 ? capacity : 0);
    this.keysHi2 = new Uint32Array(hashBits === 128 ? capacity : 0);
    this.costs = new Uint32Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  get collisions(): number {
    return this.collisionCount;
  }

  tryInsert(
    hashLo: number,
    hashHi: number,
    hashLo2: number,
    hashHi2: number,
    cost: number,
  ): "stored" | "worse" | "full" {
    let slot =
      (hashLo ^ Math.imul(hashHi, 0x9e3779b1) ^ (hashLo >>> 16)) & this.mask;

    for (let probes = 0; probes <= 64; probes += 1) {
      const storedCost = this.costs[slot];
      if (storedCost === 0) {
        if (
          (this.count + 1) * 10 > this.keysLo.length * 7 &&
          this.grow()
        ) {
          return this.tryInsert(hashLo, hashHi, hashLo2, hashHi2, cost);
        }
        this.keysLo[slot] = hashLo;
        this.keysHi[slot] = hashHi;
        if (this.hashBits === 128) {
          this.keysLo2[slot] = hashLo2;
          this.keysHi2[slot] = hashHi2;
        }
        this.costs[slot] = cost + 1;
        this.count += 1;
        return "stored";
      }
      if (
        this.keysLo[slot] === hashLo &&
        this.keysHi[slot] === hashHi
      ) {
        if (
          this.hashBits === 128 &&
          (this.keysLo2[slot] !== hashLo2 || this.keysHi2[slot] !== hashHi2)
        ) {
          this.collisionCount += 1;
        } else {
          if (cost + 1 < storedCost) {
            this.costs[slot] = cost + 1;
            return "stored";
          }
          return "worse";
        }
      }
      slot = (slot + 1) & this.mask;
    }

    if (this.grow()) {
      return this.tryInsert(hashLo, hashHi, hashLo2, hashHi2, cost);
    }
    return "full";
  }

  bestCost(
    hashLo: number,
    hashHi: number,
    hashLo2: number,
    hashHi2: number,
  ): number | undefined {
    let slot =
      (hashLo ^ Math.imul(hashHi, 0x9e3779b1) ^ (hashLo >>> 16)) & this.mask;

    for (let probes = 0; probes <= 64; probes += 1) {
      const storedCost = this.costs[slot];
      if (storedCost === 0) {
        return undefined;
      }
      if (
        this.keysLo[slot] === hashLo &&
        this.keysHi[slot] === hashHi &&
        (this.hashBits === 64 ||
          (this.keysLo2[slot] === hashLo2 && this.keysHi2[slot] === hashHi2))
      ) {
        return storedCost - 1;
      }
      slot = (slot + 1) & this.mask;
    }
    return undefined;
  }

  private grow(): boolean {
    if (this.keysLo.length >= this.maxCapacity) {
      return false;
    }

    const oldLo = this.keysLo;
    const oldHi = this.keysHi;
    const oldLo2 = this.keysLo2;
    const oldHi2 = this.keysHi2;
    const oldCosts = this.costs;
    const capacity = Math.min(this.keysLo.length * 2, this.maxCapacity);
    this.mask = capacity - 1;
    this.keysLo = new Uint32Array(capacity);
    this.keysHi = new Uint32Array(capacity);
    this.keysLo2 = new Uint32Array(this.hashBits === 128 ? capacity : 0);
    this.keysHi2 = new Uint32Array(this.hashBits === 128 ? capacity : 0);
    this.costs = new Uint32Array(capacity);
    this.count = 0;

    for (let index = 0; index < oldCosts.length; index += 1) {
      const cost = oldCosts[index];
      if (cost === 0) {
        continue;
      }
      let slot =
        (oldLo[index] ^ Math.imul(oldHi[index], 0x9e3779b1) ^ (oldLo[index] >>> 16)) &
        this.mask;
      while (this.costs[slot] !== 0) {
        slot = (slot + 1) & this.mask;
      }
      this.keysLo[slot] = oldLo[index];
      this.keysHi[slot] = oldHi[index];
      if (this.hashBits === 128) {
        this.keysLo2[slot] = oldLo2[index];
        this.keysHi2[slot] = oldHi2[index];
      }
      this.costs[slot] = cost;
      this.count += 1;
    }
    return true;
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
  const maxExpanded =
    options.maxExpanded === 0
      ? Number.POSITIVE_INFINITY
      : options.maxExpanded ?? 500_000;
  const maxTableEntries =
    options.maxTableEntries ??
    (options.maxExpanded === 0 ? 0 : DEFAULT_MAX_TABLE_ENTRIES);
  const optimal = options.optimal ?? false;
  const weight = optimal ? 1 : options.weight ?? 1.28;
  const heuristicForState = optimal ? remainingCardHeuristic : heuristic;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  const hashBits = initialState.hashBits;
  const table = new TranspositionTable(
    maxExpanded,
    hashBits,
    maxTableEntries,
  );
  const frontier = new BinaryHeap();
  const searchState = initialState.clone();
  const currentPath: AppliedPathEntry[] = [];
  let expanded = 0;
  let generated = 0;
  let sequence = 0;
  let tableFull = false;

  const initialH = heuristicForState(initialState);
  const root: SearchNode = {
    parent: null,
    move: null,
    g: 0,
    h: initialH,
    f: initialH * weight,
    hashLo: initialState.hashLo,
    hashHi: initialState.hashHi,
    hashLo2: initialState.hashLo2,
    hashHi2: initialState.hashHi2,
    sequence: sequence++,
  };
  table.tryInsert(root.hashLo, root.hashHi, root.hashLo2, root.hashHi2, 0);
  frontier.push(root);

  if (initialState.isSolved()) {
    return {
      status: "solved",
      limitReason: null,
      moves: [],
      expanded,
      generated,
      statesSeen: table.size,
      hashCollisions: table.collisions,
      frontier: 0,
      elapsedMs: now() - startedAt,
    };
  }

  while (frontier.size > 0) {
    const limitReason: SearchLimitReason | null =
      expanded >= maxExpanded
        ? "max-expanded"
        : tableFull
          ? "table-capacity"
          : Date.now() >= deadline
            ? "time-limit"
            : options.shouldStop?.()
              ? "stopped"
              : null;
    if (limitReason) {
      return {
        status: "limit",
        limitReason,
        moves: [],
        expanded,
        generated,
        statesSeen: table.size,
        hashCollisions: table.collisions,
        frontier: frontier.size,
        elapsedMs: now() - startedAt,
      };
    }

    const node = frontier.pop();
    if (!node) {
      continue;
    }
    const bestKnownCost = table.bestCost(
      node.hashLo,
      node.hashHi,
      node.hashLo2,
      node.hashHi2,
    );
    if (bestKnownCost !== undefined && bestKnownCost < node.g) {
      continue;
    }
    seekNodeState(searchState, currentPath, node);
    if (
      searchState.hashLo !== node.hashLo ||
      searchState.hashHi !== node.hashHi ||
      (hashBits === 128 &&
        (searchState.hashLo2 !== node.hashLo2 ||
          searchState.hashHi2 !== node.hashHi2))
    ) {
      throw new Error("Search state diverged from the frontier node hash.");
    }
    if (searchState.isSolved()) {
      return {
        status: "solved",
        limitReason: null,
        moves: reconstructMoves(node, initialState),
        expanded,
        generated,
        statesSeen: table.size,
        hashCollisions: table.collisions,
        frontier: frontier.size,
        elapsedMs: now() - startedAt,
      };
    }

    expanded += 1;

    for (const move of generateLegalMoves(searchState, {
      supermoves: options.supermoves,
    })) {
      generated += 1;
      const applications: AppliedMove[] = [
        {
          move,
          cards: applyKnownLegalMove(searchState, move),
        },
      ];
      const foundationMoveCount = advanceFoundationsInPlace(
        searchState,
        undefined,
        applications,
      );
      const g = node.g + 1 + foundationMoveCount;
      const hashLo = searchState.hashLo;
      const hashHi = searchState.hashHi;
      const hashLo2 = searchState.hashLo2;
      const hashHi2 = searchState.hashHi2;
      const insertion = table.tryInsert(hashLo, hashHi, hashLo2, hashHi2, g);

      if (insertion === "full") {
        undoAppliedMoves(searchState, applications);
        tableFull = true;
        break;
      }
      if (insertion === "worse") {
        undoAppliedMoves(searchState, applications);
        continue;
      }

      const h = heuristicForState(searchState);
      const child: SearchNode = {
        parent: node,
        move,
        g,
        h,
        f: g + h * weight,
        hashLo,
        hashHi,
        hashLo2,
        hashHi2,
        sequence: sequence++,
      };

      if (searchState.isSolved() && !optimal) {
        return {
          status: "solved",
          limitReason: null,
          moves: reconstructMoves(child, initialState),
          expanded,
          generated,
          statesSeen: table.size,
          hashCollisions: table.collisions,
          frontier: frontier.size,
          elapsedMs: now() - startedAt,
        };
      }

      frontier.push(child);
      undoAppliedMoves(searchState, applications);
    }

    if (expanded % 256 === 0) {
      options.onProgress?.({
        expanded,
        generated,
        statesSeen: table.size,
        frontier: frontier.size,
        foundationCount: searchState.foundationCount,
      });
    }
  }

  return {
    status: "exhausted",
    limitReason: null,
    moves: [],
    expanded,
    generated,
    statesSeen: table.size,
    hashCollisions: table.collisions,
    frontier: 0,
    elapsedMs: now() - startedAt,
  };
}

function seekNodeState(
  state: GameState,
  currentPath: AppliedPathEntry[],
  target: SearchNode,
): void {
  const targetPath: SearchNode[] = [];
  let cursor: SearchNode | null = target;
  while (cursor?.parent) {
    targetPath.push(cursor);
    cursor = cursor.parent;
  }
  targetPath.reverse();

  let commonLength = 0;
  while (
    commonLength < currentPath.length &&
    commonLength < targetPath.length &&
    currentPath[commonLength].node === targetPath[commonLength]
  ) {
    commonLength += 1;
  }

  for (let index = currentPath.length - 1; index >= commonLength; index -= 1) {
    undoAppliedMoves(state, currentPath[index].applications);
  }
  currentPath.length = commonLength;

  for (let index = commonLength; index < targetPath.length; index += 1) {
    const node = targetPath[index];
    const move = node.move as Move;
    const applications: AppliedMove[] = [
      {
        move,
        cards: applyKnownLegalMove(state, move),
      },
    ];
    advanceFoundationsInPlace(state, undefined, applications);
    currentPath.push({ node, applications });
  }
}

function reconstructMoves(goal: SearchNode, initialState: GameState): Move[] {
  const directMoves: Move[] = [];
  let node: SearchNode | null = goal;

  while (node?.parent) {
    if (node.move) {
      directMoves.push(node.move);
    }
    node = node.parent;
  }

  const replay = initialState.clone();
  const moves: Move[] = [];
  for (let index = directMoves.length - 1; index >= 0; index -= 1) {
    const move = directMoves[index];
    moves.push(move);
    applyKnownLegalMove(replay, move);
    moves.push(...advanceFoundations(replay));
  }
  return moves;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
