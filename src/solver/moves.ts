import {
  isDescendingAlternating,
  rankOf,
  suitOf,
  type Card,
} from "./cards";
import {
  cardCanEnterFoundation,
  type GameState,
} from "./state";
import {
  ZOBRIST,
  ZOBRIST_SECONDARY,
  type MutableHash128,
} from "./zobrist";

export type Move =
  | { type: "tableau-to-tableau"; from: number; to: number; count: number }
  | { type: "tableau-to-freecell"; from: number; to: number }
  | { type: "freecell-to-tableau"; from: number; to: number }
  | { type: "tableau-to-foundation"; from: number }
  | { type: "freecell-to-foundation"; from: number };

export interface MoveGenerationOptions {
  supermoves?: boolean;
}

export interface AppliedMove {
  move: Move;
  cards: Card[];
}

const sourceHashDelta: MutableHash128 = { lo: 0, hi: 0, lo2: 0, hi2: 0 };
const destinationHashDelta: MutableHash128 = { lo: 0, hi: 0, lo2: 0, hi2: 0 };

export function maxMovableCards(state: GameState, destinationEmpty: boolean): number {
  const emptyColumns = Math.max(
    0,
    state.emptyColumnCount - (destinationEmpty ? 1 : 0),
  );
  return (5 - state.occupiedFreeCellCount) * 2 ** emptyColumns;
}

export function isValidTableauStack(column: readonly Card[], start: number): boolean {
  if (start < 0 || start >= column.length) {
    return false;
  }
  for (let index = start + 1; index < column.length; index += 1) {
    if (!isDescendingAlternating(column[index - 1], column[index])) {
      return false;
    }
  }
  return true;
}

export function isLegalMove(state: GameState, move: Move): boolean {
  switch (move.type) {
    case "tableau-to-tableau": {
      if (move.from === move.to || move.from < 0 || move.from >= 8 || move.to < 0 || move.to >= 8) {
        return false;
      }
      const source = state.columns[move.from];
      const destination = state.columns[move.to];
      const start = source.length - move.count;
      if (move.count < 1 || start < 0 || !isValidTableauStack(source, start)) {
        return false;
      }
      if (destination.length > 0) {
        const movingCard = source[start];
        if (!isDescendingAlternating(destination[destination.length - 1], movingCard)) {
          return false;
        }
      } else if (move.count === source.length) {
        // Reordering empty columns is a transposition, not a new game state.
        return false;
      }
      return move.count <= maxMovableCards(state, destination.length === 0);
    }
    case "tableau-to-freecell":
      return (
        move.from >= 0 &&
        move.from < 8 &&
        move.to >= 0 &&
        move.to < 4 &&
        state.columns[move.from].length > 0 &&
        state.freeCells[move.to] === null
      );
    case "freecell-to-tableau": {
      if (
        move.from < 0 ||
        move.from >= 4 ||
        move.to < 0 ||
        move.to >= 8 ||
        state.freeCells[move.from] === null
      ) {
        return false;
      }
      const destination = state.columns[move.to];
      return (
        destination.length === 0 ||
        isDescendingAlternating(
          destination[destination.length - 1],
          state.freeCells[move.from] as Card,
        )
      );
    }
    case "tableau-to-foundation": {
      if (move.from < 0 || move.from >= 8) {
        return false;
      }
      const column = state.columns[move.from];
      return (
        column.length > 0 &&
        cardCanEnterFoundation(column[column.length - 1], state.foundations)
      );
    }
    case "freecell-to-foundation": {
      if (move.from < 0 || move.from >= 4) {
        return false;
      }
      const card = state.freeCells[move.from];
      return card !== null && cardCanEnterFoundation(card, state.foundations);
    }
  }
}

export function applyMove(state: GameState, move: Move): Card[] {
  if (!isLegalMove(state, move)) {
    throw new Error(`Illegal move: ${describeMove(state, move)}`);
  }
  return applyKnownLegalMove(state, move);
}

/**
 * Applies a move that was just produced by the move generator for this state.
 * Callers outside the search should prefer applyMove(), which validates first.
 */
export function applyKnownLegalMove(state: GameState, move: Move): Card[] {
  switch (move.type) {
    case "tableau-to-tableau": {
      const source = state.columns[move.from];
      const destination = state.columns[move.to];
      const destinationWasEmpty = destination.length === 0;
      const sourceWillBeEmpty = source.length === move.count;
      const start = source.length - move.count;
      const movedPreview = source.slice(start);
      const includeSecond = state.hashBits === 128;
      stackRemovalDelta(source, start, sourceHashDelta, includeSecond);
      stackAppendDelta(destination, movedPreview, destinationHashDelta, includeSecond);
      const moved = source.splice(source.length - move.count, move.count);
      destination.push(...moved);
      state.applyColumnHashDelta(
        move.from,
        sourceHashDelta.lo,
        sourceHashDelta.hi,
        sourceHashDelta.lo2,
        sourceHashDelta.hi2,
      );
      state.applyColumnHashDelta(
        move.to,
        destinationHashDelta.lo,
        destinationHashDelta.hi,
        destinationHashDelta.lo2,
        destinationHashDelta.hi2,
      );
      if (sourceWillBeEmpty) {
        state.adjustEmptyColumnCount(1);
      }
      if (destinationWasEmpty) {
        state.adjustEmptyColumnCount(-1);
      }
      return moved;
    }
    case "tableau-to-freecell": {
      const column = state.columns[move.from];
      const columnWillBeEmpty = column.length === 1;
      stackRemovalDelta(
        column,
        column.length - 1,
        sourceHashDelta,
        state.hashBits === 128,
      );
      const card = state.columns[move.from].pop() as Card;
      state.freeCells[move.to] = card;
      state.applyColumnHashDelta(
        move.from,
        sourceHashDelta.lo,
        sourceHashDelta.hi,
        sourceHashDelta.lo2,
        sourceHashDelta.hi2,
      );
      state.toggleFreeCellHash(card);
      if (columnWillBeEmpty) {
        state.adjustEmptyColumnCount(1);
      }
      state.adjustOccupiedFreeCellCount(1);
      return [card];
    }
    case "freecell-to-tableau": {
      const card = state.freeCells[move.from] as Card;
      const destinationWasEmpty = state.columns[move.to].length === 0;
      stackAppendDelta(
        state.columns[move.to],
        [card],
        destinationHashDelta,
        state.hashBits === 128,
      );
      state.freeCells[move.from] = null;
      state.columns[move.to].push(card);
      state.toggleFreeCellHash(card);
      state.applyColumnHashDelta(
        move.to,
        destinationHashDelta.lo,
        destinationHashDelta.hi,
        destinationHashDelta.lo2,
        destinationHashDelta.hi2,
      );
      state.adjustOccupiedFreeCellCount(-1);
      if (destinationWasEmpty) {
        state.adjustEmptyColumnCount(-1);
      }
      return [card];
    }
    case "tableau-to-foundation": {
      const column = state.columns[move.from];
      const columnWillBeEmpty = column.length === 1;
      stackRemovalDelta(
        column,
        column.length - 1,
        sourceHashDelta,
        state.hashBits === 128,
      );
      const card = state.columns[move.from].pop() as Card;
      state.foundations[suitOf(card)] += 1;
      state.applyColumnHashDelta(
        move.from,
        sourceHashDelta.lo,
        sourceHashDelta.hi,
        sourceHashDelta.lo2,
        sourceHashDelta.hi2,
      );
      state.toggleFoundationHash(card);
      if (columnWillBeEmpty) {
        state.adjustEmptyColumnCount(1);
      }
      state.incrementFoundationCount();
      return [card];
    }
    case "freecell-to-foundation": {
      const card = state.freeCells[move.from] as Card;
      state.freeCells[move.from] = null;
      state.foundations[suitOf(card)] += 1;
      state.toggleFreeCellHash(card);
      state.toggleFoundationHash(card);
      state.adjustOccupiedFreeCellCount(-1);
      state.incrementFoundationCount();
      return [card];
    }
  }
}

export function undoAppliedMoves(
  state: GameState,
  applications: readonly AppliedMove[],
): void {
  for (let index = applications.length - 1; index >= 0; index -= 1) {
    undoAppliedMove(state, applications[index]);
  }
}

function undoAppliedMove(state: GameState, application: AppliedMove): void {
  const { move, cards } = application;
  const includeSecond = state.hashBits === 128;

  switch (move.type) {
    case "tableau-to-tableau": {
      const source = state.columns[move.from];
      const destination = state.columns[move.to];
      const destinationStart = destination.length - cards.length;
      const sourceWasEmpty = source.length === 0;
      const destinationWillBeEmpty = destinationStart === 0;

      stackRemovalDelta(
        destination,
        destinationStart,
        sourceHashDelta,
        includeSecond,
      );
      stackAppendDelta(
        source,
        cards,
        destinationHashDelta,
        includeSecond,
      );
      destination.splice(destinationStart, cards.length);
      source.push(...cards);
      state.applyColumnHashDelta(
        move.to,
        sourceHashDelta.lo,
        sourceHashDelta.hi,
        sourceHashDelta.lo2,
        sourceHashDelta.hi2,
      );
      state.applyColumnHashDelta(
        move.from,
        destinationHashDelta.lo,
        destinationHashDelta.hi,
        destinationHashDelta.lo2,
        destinationHashDelta.hi2,
      );
      if (destinationWillBeEmpty) {
        state.adjustEmptyColumnCount(1);
      }
      if (sourceWasEmpty) {
        state.adjustEmptyColumnCount(-1);
      }
      return;
    }
    case "tableau-to-freecell": {
      const card = cards[0];
      const source = state.columns[move.from];
      const sourceWasEmpty = source.length === 0;
      stackAppendDelta(source, [card], destinationHashDelta, includeSecond);
      source.push(card);
      state.freeCells[move.to] = null;
      state.applyColumnHashDelta(
        move.from,
        destinationHashDelta.lo,
        destinationHashDelta.hi,
        destinationHashDelta.lo2,
        destinationHashDelta.hi2,
      );
      state.toggleFreeCellHash(card);
      if (sourceWasEmpty) {
        state.adjustEmptyColumnCount(-1);
      }
      state.adjustOccupiedFreeCellCount(-1);
      return;
    }
    case "freecell-to-tableau": {
      const destination = state.columns[move.to];
      const card = cards[0];
      const destinationWillBeEmpty = destination.length === 1;
      stackRemovalDelta(
        destination,
        destination.length - 1,
        sourceHashDelta,
        includeSecond,
      );
      destination.pop();
      state.freeCells[move.from] = card;
      state.applyColumnHashDelta(
        move.to,
        sourceHashDelta.lo,
        sourceHashDelta.hi,
        sourceHashDelta.lo2,
        sourceHashDelta.hi2,
      );
      state.toggleFreeCellHash(card);
      state.adjustOccupiedFreeCellCount(1);
      if (destinationWillBeEmpty) {
        state.adjustEmptyColumnCount(1);
      }
      return;
    }
    case "tableau-to-foundation": {
      const card = cards[0];
      const column = state.columns[move.from];
      const columnWasEmpty = column.length === 0;
      state.foundations[suitOf(card)] -= 1;
      stackAppendDelta(column, [card], destinationHashDelta, includeSecond);
      column.push(card);
      state.applyColumnHashDelta(
        move.from,
        destinationHashDelta.lo,
        destinationHashDelta.hi,
        destinationHashDelta.lo2,
        destinationHashDelta.hi2,
      );
      state.toggleFoundationHash(card);
      state.adjustFoundationCount(-1);
      if (columnWasEmpty) {
        state.adjustEmptyColumnCount(-1);
      }
      return;
    }
    case "freecell-to-foundation": {
      const card = cards[0];
      state.foundations[suitOf(card)] -= 1;
      state.freeCells[move.from] = card;
      state.toggleFreeCellHash(card);
      state.toggleFoundationHash(card);
      state.adjustOccupiedFreeCellCount(1);
      state.adjustFoundationCount(-1);
      return;
    }
  }
}

function stackRemovalDelta(
  column: readonly Card[],
  start: number,
  target: MutableHash128,
  includeSecond: boolean,
): void {
  let lo = 0;
  let hi = 0;
  let lo2 = 0;
  let hi2 = 0;
  for (let index = start; index < column.length; index += 1) {
    const below = index > 0 ? column[index - 1] : null;
    lo = (lo ^ ZOBRIST.pairLoAt(column[index], below)) >>> 0;
    hi = (hi ^ ZOBRIST.pairHiAt(column[index], below)) >>> 0;
    if (includeSecond) {
      lo2 = (lo2 ^ ZOBRIST_SECONDARY.pairLoAt(column[index], below)) >>> 0;
      hi2 = (hi2 ^ ZOBRIST_SECONDARY.pairHiAt(column[index], below)) >>> 0;
    }
  }
  target.lo = lo;
  target.hi = hi;
  target.lo2 = lo2;
  target.hi2 = hi2;
}

function stackAppendDelta(
  column: readonly Card[],
  cards: readonly Card[],
  target: MutableHash128,
  includeSecond: boolean,
): void {
  let lo = 0;
  let hi = 0;
  let lo2 = 0;
  let hi2 = 0;
  let below = column.length > 0 ? column[column.length - 1] : null;
  for (const card of cards) {
    lo = (lo ^ ZOBRIST.pairLoAt(card, below)) >>> 0;
    hi = (hi ^ ZOBRIST.pairHiAt(card, below)) >>> 0;
    if (includeSecond) {
      lo2 = (lo2 ^ ZOBRIST_SECONDARY.pairLoAt(card, below)) >>> 0;
      hi2 = (hi2 ^ ZOBRIST_SECONDARY.pairHiAt(card, below)) >>> 0;
    }
    below = card;
  }
  target.lo = lo;
  target.hi = hi;
  target.lo2 = lo2;
  target.hi2 = hi2;
}

export function generateLegalMoves(
  state: GameState,
  options: MoveGenerationOptions = {},
): Move[] {
  const moves: Move[] = [];
  const supermoves = options.supermoves ?? true;

  for (let column = 0; column < 8; column += 1) {
    const cards = state.columns[column];
    if (cards.length === 0) {
      continue;
    }
    if (cardCanEnterFoundation(cards[cards.length - 1], state.foundations)) {
      moves.push({ type: "tableau-to-foundation", from: column });
    }
  }

  for (let freeCell = 0; freeCell < 4; freeCell += 1) {
    const card = state.freeCells[freeCell];
    if (card !== null && cardCanEnterFoundation(card, state.foundations)) {
      moves.push({ type: "freecell-to-foundation", from: freeCell });
    }
  }

  const occupiedColumns: number[] = [];
  let firstEmptyColumn = -1;
  for (let column = 0; column < 8; column += 1) {
    if (state.columns[column].length === 0) {
      if (firstEmptyColumn < 0) {
        firstEmptyColumn = column;
      }
    } else {
      occupiedColumns.push(column);
    }
  }
  const occupiedDestMax = supermoves
    ? maxMovableCards(state, false)
    : 1;
  const emptyDestMax = supermoves
    ? maxMovableCards(state, true)
    : 1;
  const firstEmptyFreeCell = state.freeCells.indexOf(null);

  for (const from of occupiedColumns) {
    const source = state.columns[from];
    let runStart = source.length - 1;
    if (supermoves) {
      while (
        runStart > 0 &&
        isDescendingAlternating(source[runStart - 1], source[runStart])
      ) {
        runStart -= 1;
      }
    }

    for (const to of occupiedColumns) {
      if (from === to) {
        continue;
      }
      const destination = state.columns[to];
      const destinationTop = destination[destination.length - 1];

      for (let start = runStart; start < source.length; start += 1) {
        const count = source.length - start;
        if (
          count <= occupiedDestMax &&
          isDescendingAlternating(destinationTop, source[start])
        ) {
          moves.push({ type: "tableau-to-tableau", from, to, count });
        }
      }
    }

    if (firstEmptyColumn >= 0) {
      const to = firstEmptyColumn;
      for (let start = runStart; start < source.length; start += 1) {
        const count = source.length - start;
        if (count <= emptyDestMax && count < source.length) {
          moves.push({ type: "tableau-to-tableau", from, to, count });
        }
      }
    }

    if (firstEmptyFreeCell >= 0) {
      moves.push({
        type: "tableau-to-freecell",
        from,
        to: firstEmptyFreeCell,
      });
    }
  }

  for (let from = 0; from < 4; from += 1) {
    const card = state.freeCells[from];
    if (card === null) {
      continue;
    }
    for (const to of occupiedColumns) {
      const destination = state.columns[to];
      if (isDescendingAlternating(destination[destination.length - 1], card)) {
        moves.push({ type: "freecell-to-tableau", from, to });
      }
    }
    if (firstEmptyColumn >= 0) {
      moves.push({
        type: "freecell-to-tableau",
        from,
        to: firstEmptyColumn,
      });
    }
  }

  // Longer stack moves go first and are treated as one step by the solver.
  return moves.sort((a, b) => movePriority(b) - movePriority(a));
}

function movePriority(move: Move): number {
  switch (move.type) {
    case "tableau-to-foundation":
    case "freecell-to-foundation":
      return 100;
    case "tableau-to-tableau":
      return 50 + move.count * 2;
    case "freecell-to-tableau":
      return 25;
    case "tableau-to-freecell":
      return 10;
  }
}

export function advanceFoundations(state: GameState): Move[] {
  const moves: Move[] = [];
  advanceFoundationsInPlace(state, moves);
  return moves;
}

export function advanceSafeFoundations(state: GameState): Move[] {
  const moves: Move[] = [];
  advanceSafeFoundationsInPlace(state, moves);
  return moves;
}

export function advanceSafeFoundationsInPlace(
  state: GameState,
  moves?: Move[],
  applications?: AppliedMove[],
): number {
  return advanceFoundationsInPlace(state, moves, applications, true);
}

export function advanceFoundationsInPlace(
  state: GameState,
  moves?: Move[],
  applications?: AppliedMove[],
  safeOnly = false,
): number {
  let count = 0;
  let progressed = true;

  while (progressed) {
    progressed = false;

    for (let column = 0; column < 8; column += 1) {
      const cards = state.columns[column];
      if (
        cards.length > 0 &&
        cardCanEnterFoundation(cards[cards.length - 1], state.foundations) &&
        (!safeOnly ||
          isSafeFoundationCard(cards[cards.length - 1], state.foundations))
      ) {
        const move: Move = { type: "tableau-to-foundation", from: column };
        const cards = applyKnownLegalMove(state, move);
        moves?.push(move);
        applications?.push({ move, cards });
        count += 1;
        progressed = true;
      }
    }

    for (let freeCell = 0; freeCell < 4; freeCell += 1) {
      const card = state.freeCells[freeCell];
      if (
        card !== null &&
        cardCanEnterFoundation(card, state.foundations) &&
        (!safeOnly || isSafeFoundationCard(card, state.foundations))
      ) {
        const move: Move = { type: "freecell-to-foundation", from: freeCell };
        const cards = applyKnownLegalMove(state, move);
        moves?.push(move);
        applications?.push({ move, cards });
        count += 1;
        progressed = true;
      }
    }
  }

  return count;
}

/**
 * A foundation card is safe to move automatically when every lower card of
 * both opposite colors is already home. Otherwise that card might still be
 * needed as a tableau destination.
 */
export function isSafeFoundationCard(
  card: Card,
  foundations: readonly number[],
): boolean {
  const rank = rankOf(card);
  if (rank === 12) {
    return true;
  }

  const suit = suitOf(card);
  const oppositeColors =
    suit === 1 || suit === 2
      ? [0, 3]
      : [1, 2];
  const requiredOppositeFoundationCount = rank + 2;
  return oppositeColors.every(
    (oppositeSuit) =>
      foundations[oppositeSuit] >= requiredOppositeFoundationCount,
  );
}

export function describeMove(state: GameState, move: Move): string {
  switch (move.type) {
    case "tableau-to-tableau": {
      const source = state.columns[move.from];
      const card = source[source.length - move.count];
      return move.count > 1
        ? `Move the ${move.count}-card stack starting with ${cardLabel(card)} from column ${move.from + 1} to column ${move.to + 1}.`
        : `Move ${cardLabel(card)} from column ${move.from + 1} to column ${move.to + 1}.`;
    }
    case "tableau-to-freecell": {
      const card = state.columns[move.from][state.columns[move.from].length - 1];
      return `Move ${cardLabel(card)} from column ${move.from + 1} to free cell ${move.to + 1}.`;
    }
    case "freecell-to-tableau": {
      const card = state.freeCells[move.from] as Card;
      return `Move ${cardLabel(card)} from free cell ${move.from + 1} to column ${move.to + 1}.`;
    }
    case "tableau-to-foundation": {
      const card = state.columns[move.from][state.columns[move.from].length - 1];
      return `Send ${cardLabel(card)} from column ${move.from + 1} to the foundation.`;
    }
    case "freecell-to-foundation": {
      const card = state.freeCells[move.from] as Card;
      return `Send ${cardLabel(card)} from free cell ${move.from + 1} to the foundation.`;
    }
  }
}

function cardLabel(card: Card): string {
  const rank = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"][rankOf(card)];
  const suit = ["♣", "♦", "♥", "♠"][suitOf(card)];
  return `${rank}${suit}`;
}
