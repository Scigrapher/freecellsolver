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
import { ZOBRIST, type Hash64 } from "./zobrist";

export type Move =
  | { type: "tableau-to-tableau"; from: number; to: number; count: number }
  | { type: "tableau-to-freecell"; from: number; to: number }
  | { type: "freecell-to-tableau"; from: number; to: number }
  | { type: "tableau-to-foundation"; from: number }
  | { type: "freecell-to-foundation"; from: number };

export interface MoveGenerationOptions {
  supermoves?: boolean;
}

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

  switch (move.type) {
    case "tableau-to-tableau": {
      const source = state.columns[move.from];
      const destination = state.columns[move.to];
      const start = source.length - move.count;
      const movedPreview = source.slice(start);
      const sourceDelta = stackRemovalDelta(source, start);
      const destinationDelta = stackAppendDelta(destination, movedPreview);
      const moved = source.splice(source.length - move.count, move.count);
      destination.push(...moved);
      state.applyColumnHashDelta(move.from, sourceDelta.lo, sourceDelta.hi);
      state.applyColumnHashDelta(move.to, destinationDelta.lo, destinationDelta.hi);
      return moved;
    }
    case "tableau-to-freecell": {
      const column = state.columns[move.from];
      const sourceDelta = stackRemovalDelta(column, column.length - 1);
      const card = state.columns[move.from].pop() as Card;
      state.freeCells[move.to] = card;
      state.applyColumnHashDelta(move.from, sourceDelta.lo, sourceDelta.hi);
      state.toggleFreeCellHash(card);
      return [card];
    }
    case "freecell-to-tableau": {
      const card = state.freeCells[move.from] as Card;
      const destinationDelta = stackAppendDelta(state.columns[move.to], [card]);
      state.freeCells[move.from] = null;
      state.columns[move.to].push(card);
      state.toggleFreeCellHash(card);
      state.applyColumnHashDelta(move.to, destinationDelta.lo, destinationDelta.hi);
      return [card];
    }
    case "tableau-to-foundation": {
      const column = state.columns[move.from];
      const sourceDelta = stackRemovalDelta(column, column.length - 1);
      const card = state.columns[move.from].pop() as Card;
      state.foundations[suitOf(card)] += 1;
      state.applyColumnHashDelta(move.from, sourceDelta.lo, sourceDelta.hi);
      state.toggleFoundationHash(card);
      return [card];
    }
    case "freecell-to-foundation": {
      const card = state.freeCells[move.from] as Card;
      state.freeCells[move.from] = null;
      state.foundations[suitOf(card)] += 1;
      state.toggleFreeCellHash(card);
      state.toggleFoundationHash(card);
      return [card];
    }
  }
}

function stackRemovalDelta(column: readonly Card[], start: number): Hash64 {
  let lo = 0;
  let hi = 0;
  for (let index = start; index < column.length; index += 1) {
    const below = index > 0 ? column[index - 1] : null;
    const key = ZOBRIST.pair(column[index], below);
    lo = (lo ^ key.lo) >>> 0;
    hi = (hi ^ key.hi) >>> 0;
  }
  return { lo, hi };
}

function stackAppendDelta(column: readonly Card[], cards: readonly Card[]): Hash64 {
  let lo = 0;
  let hi = 0;
  let below = column.length > 0 ? column[column.length - 1] : null;
  for (const card of cards) {
    const key = ZOBRIST.pair(card, below);
    lo = (lo ^ key.lo) >>> 0;
    hi = (hi ^ key.hi) >>> 0;
    below = card;
  }
  return { lo, hi };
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

  const emptyColumns = state.columns
    .map((column, index) => (column.length === 0 ? index : -1))
    .filter((index) => index >= 0);
  const occupiedColumns = state.columns
    .map((column, index) => (column.length > 0 ? index : -1))
    .filter((index) => index >= 0);

  for (const from of occupiedColumns) {
    const source = state.columns[from];

    for (const to of occupiedColumns) {
      if (from === to) {
        continue;
      }
      const destination = state.columns[to];
      const destinationTop = destination[destination.length - 1];

      let runStart = source.length - 1;
      if (supermoves) {
        while (runStart > 0 && isDescendingAlternating(source[runStart - 1], source[runStart])) {
          runStart -= 1;
        }
      }
      const maxCount = supermoves ? maxMovableCards(state, false) : 1;
      for (let start = runStart; start < source.length; start += 1) {
        const count = source.length - start;
        if (
          count <= maxCount &&
          (destination.length === 0 ||
            isDescendingAlternating(destinationTop, source[start]))
        ) {
          moves.push({ type: "tableau-to-tableau", from, to, count });
        }
      }
    }

    if (emptyColumns.length > 0) {
      const to = emptyColumns[0];
      let runStart = source.length - 1;
      if (supermoves) {
        while (runStart > 0 && isDescendingAlternating(source[runStart - 1], source[runStart])) {
          runStart -= 1;
        }
      }
      const maxCount = supermoves ? maxMovableCards(state, true) : 1;
      for (let start = runStart; start < source.length; start += 1) {
        const count = source.length - start;
        if (count <= maxCount && count < source.length) {
          moves.push({ type: "tableau-to-tableau", from, to, count });
        }
      }
    }

    const freeCell = state.freeCells.indexOf(null);
    if (freeCell >= 0) {
      moves.push({ type: "tableau-to-freecell", from, to: freeCell });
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
    if (emptyColumns.length > 0) {
      moves.push({ type: "freecell-to-tableau", from, to: emptyColumns[0] });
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
  let progressed = true;

  while (progressed) {
    progressed = false;

    for (let column = 0; column < 8; column += 1) {
      const cards = state.columns[column];
      if (
        cards.length > 0 &&
        cardCanEnterFoundation(cards[cards.length - 1], state.foundations)
      ) {
        const move: Move = { type: "tableau-to-foundation", from: column };
        applyMove(state, move);
        moves.push(move);
        progressed = true;
      }
    }

    for (let freeCell = 0; freeCell < 4; freeCell += 1) {
      const card = state.freeCells[freeCell];
      if (card !== null && cardCanEnterFoundation(card, state.foundations)) {
        const move: Move = { type: "freecell-to-foundation", from: freeCell };
        applyMove(state, move);
        moves.push(move);
        progressed = true;
      }
    }
  }

  return moves;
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
