import {
  applyMove,
  isLegalMove,
  type Move,
} from "./moves";
import {
  GameState,
  type PositionSnapshot,
} from "./state";

export type SolutionValidationFailureReason =
  | "invalid-start"
  | "illegal-move"
  | "supermove-expansion"
  | "not-solved"
  | "replay-error";

export interface SolutionValidationFailure {
  reason: SolutionValidationFailureReason;
  message: string;
  solutionMoveIndex: number | null;
  singleCardMoveIndex: number | null;
  move: Move | null;
  completedSingleCardMoves: number;
  expandedSupermoveCount: number;
  foundationCount: number;
}

export interface SolutionValidationResult {
  valid: boolean;
  message: string;
  solutionMoveCount: number;
  singleCardMoveCount: number;
  expandedSupermoveCount: number;
  foundationCount: number;
  failure: SolutionValidationFailure | null;
}

/**
 * Plans a legal tableau-to-tableau move as ordinary single-card moves. The
 * returned sequence leaves the source and destination in exactly the position
 * produced by the aggregate move.
 */
export function planSingleCardExpansion(
  state: GameState,
  move: Extract<Move, { type: "tableau-to-tableau" }>,
): Move[] | null {
  return planStackMove(state, move.from, move.to, move.count, 0);
}

/**
 * Replays a complete solution from the original deal. Every tableau-to-tableau
 * move is executed as single-card moves, including moves whose count is greater
 * than one. A successful result means every move was legal and all cards are on
 * the foundations.
 */
export function validateSolution(
  start: PositionSnapshot,
  moves: readonly Move[],
): SolutionValidationResult {
  let state: GameState;
  try {
    state = GameState.fromSnapshot(start);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failureResult(
      "invalid-start",
      `The starting position is invalid: ${message}`,
      moves.length,
      null,
      null,
      null,
      0,
      0,
      0,
    );
  }

  let completedSingleCardMoves = 0;
  let expandedSupermoveCount = 0;

  for (
    let solutionMoveIndex = 0;
    solutionMoveIndex < moves.length;
    solutionMoveIndex += 1
  ) {
    const move = moves[solutionMoveIndex];

    if (!isLegalMove(state, move)) {
      return failureResult(
        "illegal-move",
        solutionMoveError(move, solutionMoveIndex, completedSingleCardMoves),
        moves.length,
        solutionMoveIndex + 1,
        completedSingleCardMoves + 1,
        move,
        completedSingleCardMoves,
        expandedSupermoveCount,
        state.foundationCount,
      );
    }

    if (move.type !== "tableau-to-tableau" || move.count === 1) {
      try {
        applyMove(state, move);
        completedSingleCardMoves += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return failureResult(
          "replay-error",
          `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} failed during replay: ${message}`,
          moves.length,
          solutionMoveIndex + 1,
          completedSingleCardMoves + 1,
          move,
          completedSingleCardMoves,
          expandedSupermoveCount,
          state.foundationCount,
        );
      }
      continue;
    }

    const expectedState = GameState.fromSnapshot(state.toSnapshot());
    applyMove(expectedState, move);
    const expandedMoves = planSingleCardExpansion(state, move);
    if (!expandedMoves) {
      return failureResult(
        "supermove-expansion",
        `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} was legal as an aggregate move but could not be expanded into legal single-card moves.`,
        moves.length,
        solutionMoveIndex + 1,
        completedSingleCardMoves + 1,
        move,
        completedSingleCardMoves,
        expandedSupermoveCount,
        state.foundationCount,
      );
    }

    expandedSupermoveCount += 1;
    for (const expandedMove of expandedMoves) {
      if (!isLegalMove(state, expandedMove)) {
        return failureResult(
          "illegal-move",
          `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} expanded to single-card move ${completedSingleCardMoves + 1}, which is illegal: ${formatMove(expandedMove)}.`,
          moves.length,
          solutionMoveIndex + 1,
          completedSingleCardMoves + 1,
          expandedMove,
          completedSingleCardMoves,
          expandedSupermoveCount,
          state.foundationCount,
        );
      }
      try {
        applyMove(state, expandedMove);
        completedSingleCardMoves += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return failureResult(
          "replay-error",
          `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} expanded to single-card move ${completedSingleCardMoves + 1} ${formatMove(expandedMove)}, which failed during replay: ${message}`,
          moves.length,
          solutionMoveIndex + 1,
          completedSingleCardMoves + 1,
          expandedMove,
          completedSingleCardMoves,
          expandedSupermoveCount,
          state.foundationCount,
        );
      }
    }

    if (!snapshotsEqual(state.toSnapshot(), expectedState.toSnapshot())) {
      return failureResult(
        "supermove-expansion",
        `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} expanded into legal single-card moves, but the resulting layout differs from the aggregate move.`,
        moves.length,
        solutionMoveIndex + 1,
        completedSingleCardMoves,
        move,
        completedSingleCardMoves,
        expandedSupermoveCount,
        state.foundationCount,
      );
    }
  }

  if (!state.isSolved()) {
    return failureResult(
      "not-solved",
      `All ${moves.length} solution moves replayed legally, but the game is not solved: ${state.foundationCount} of 52 cards are on the foundations.`,
      moves.length,
      null,
      null,
      null,
      completedSingleCardMoves,
      expandedSupermoveCount,
      state.foundationCount,
    );
  }

  return {
    valid: true,
    message:
      `Validated ${moves.length} solution move(s) as ${completedSingleCardMoves} legal single-card move(s)` +
      (expandedSupermoveCount > 0
        ? `, including ${expandedSupermoveCount} expanded supermove(s)`
        : "") +
      "; all 52 cards reached the foundations.",
    solutionMoveCount: moves.length,
    singleCardMoveCount: completedSingleCardMoves,
    expandedSupermoveCount,
    foundationCount: state.foundationCount,
    failure: null,
  };
}

function planStackMove(
  state: GameState,
  from: number,
  to: number,
  count: number,
  depth: number,
): Move[] | null {
  if (count < 1 || depth > 32) {
    return null;
  }

  const directMove: Move = { type: "tableau-to-tableau", from, to, count: 1 };
  if (count === 1) {
    return isLegalMove(state, directMove) ? [directMove] : null;
  }

  const trial = state.clone();
  const freeCellIndexes = trial.freeCells
    .map((card, index) => (card === null ? index : -1))
    .filter((index) => index >= 0);

  if (freeCellIndexes.length >= count - 1) {
    const moves: Move[] = [];
    const usedFreeCells = freeCellIndexes.slice(0, count - 1);
    for (const freeCell of usedFreeCells) {
      const move: Move = { type: "tableau-to-freecell", from, to: freeCell };
      if (!applyPlannedMove(trial, move)) {
        break;
      }
      moves.push(move);
    }
    if (moves.length === count - 1) {
      const bottomMove: Move = {
        type: "tableau-to-tableau",
        from,
        to,
        count: 1,
      };
      if (applyPlannedMove(trial, bottomMove)) {
        moves.push(bottomMove);
        let restored = true;
        for (let index = usedFreeCells.length - 1; index >= 0; index -= 1) {
          const restoreMove: Move = {
            type: "freecell-to-tableau",
            from: usedFreeCells[index],
            to,
          };
          if (!applyPlannedMove(trial, restoreMove)) {
            restored = false;
            break;
          }
          moves.push(restoreMove);
        }
        if (restored) {
          return moves;
        }
      }
    }
  }

  const emptyColumns = state.columns
    .map((column, index) => (column.length === 0 ? index : -1))
    .filter((index) => index >= 0 && index !== from && index !== to);

  for (const temporaryColumn of emptyColumns) {
    for (let upperCount = count - 1; upperCount >= 1; upperCount -= 1) {
      const branchState = state.clone();
      const first = planStackMove(
        branchState,
        from,
        temporaryColumn,
        upperCount,
        depth + 1,
      );
      if (!first || !applyPlannedMoves(branchState, first)) {
        continue;
      }

      const lowerCount = count - upperCount;
      const second = planStackMove(
        branchState,
        from,
        to,
        lowerCount,
        depth + 1,
      );
      if (!second || !applyPlannedMoves(branchState, second)) {
        continue;
      }

      const third = planStackMove(
        branchState,
        temporaryColumn,
        to,
        upperCount,
        depth + 1,
      );
      if (!third || !applyPlannedMoves(branchState, third)) {
        continue;
      }

      return [...first, ...second, ...third];
    }
  }

  return null;
}

function applyPlannedMove(state: GameState, move: Move): boolean {
  if (!isLegalMove(state, move)) {
    return false;
  }
  applyMove(state, move);
  return true;
}

function applyPlannedMoves(state: GameState, moves: readonly Move[]): boolean {
  for (const move of moves) {
    if (!applyPlannedMove(state, move)) {
      return false;
    }
  }
  return true;
}

function snapshotsEqual(a: PositionSnapshot, b: PositionSnapshot): boolean {
  if (a.columns.length !== b.columns.length) {
    return false;
  }
  for (let column = 0; column < a.columns.length; column += 1) {
    const aColumn = a.columns[column];
    const bColumn = b.columns[column];
    if (aColumn.length !== bColumn.length) {
      return false;
    }
    for (let index = 0; index < aColumn.length; index += 1) {
      if (aColumn[index] !== bColumn[index]) {
        return false;
      }
    }
  }
  for (let index = 0; index < a.freeCells.length; index += 1) {
    if (a.freeCells[index] !== b.freeCells[index]) {
      return false;
    }
  }
  for (let suit = 0; suit < a.foundations.length; suit += 1) {
    if (a.foundations[suit] !== b.foundations[suit]) {
      return false;
    }
  }
  return true;
}

function failureResult(
  reason: SolutionValidationFailureReason,
  message: string,
  solutionMoveCount: number,
  solutionMoveIndex: number | null,
  singleCardMoveIndex: number | null,
  move: Move | null,
  completedSingleCardMoves: number,
  expandedSupermoveCount: number,
  foundationCount: number,
): SolutionValidationResult {
  return {
    valid: false,
    message,
    solutionMoveCount,
    singleCardMoveCount: completedSingleCardMoves,
    expandedSupermoveCount,
    foundationCount,
    failure: {
      reason,
      message,
      solutionMoveIndex,
      singleCardMoveIndex,
      move,
      completedSingleCardMoves,
      expandedSupermoveCount,
      foundationCount,
    },
  };
}

function solutionMoveError(
  move: Move,
  solutionMoveIndex: number,
  completedSingleCardMoves: number,
): string {
  return `Solution move ${solutionMoveIndex + 1} ${formatMove(move)} is illegal after ${completedSingleCardMoves} single-card move(s).`;
}

function formatMove(move: Move): string {
  switch (move.type) {
    case "tableau-to-tableau":
      return `(tableau-to-tableau column ${move.from + 1} to column ${move.to + 1}, ${move.count} card${move.count === 1 ? "" : "s"})`;
    case "tableau-to-freecell":
      return `(tableau-to-freecell column ${move.from + 1} to free cell ${move.to + 1})`;
    case "freecell-to-tableau":
      return `(freecell-to-tableau free cell ${move.from + 1} to column ${move.to + 1})`;
    case "tableau-to-foundation":
      return `(tableau-to-foundation column ${move.from + 1})`;
    case "freecell-to-foundation":
      return `(freecell-to-foundation free cell ${move.from + 1})`;
  }
}

