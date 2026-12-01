import type { Move } from "./moves";

const FREE_CELL_LABELS = ["a", "b", "c", "d"] as const;
const DEFAULT_MOVES_PER_LINE = 10;

function columnLabel(column: number): string {
  if (!Number.isInteger(column) || column < 0 || column >= 8) {
    throw new Error(`Invalid tableau column index: ${column}.`);
  }
  return String(column + 1);
}

function freeCellLabel(freeCell: number): string {
  if (!Number.isInteger(freeCell) || freeCell < 0 || freeCell >= 4) {
    throw new Error(`Invalid free-cell index: ${freeCell}.`);
  }
  return FREE_CELL_LABELS[freeCell];
}

/**
 * Converts one solver move to the two-character notation used by
 * FreecellGameSolutions.com: 1-8 are columns, a-d are free cells, and h is a
 * foundation. Multi-card moves use the same source/destination form as single
 * card column moves.
 */
export function standardNotationMove(move: Move): string {
  switch (move.type) {
    case "tableau-to-tableau":
      return `${columnLabel(move.from)}${columnLabel(move.to)}`;
    case "tableau-to-freecell":
      return `${columnLabel(move.from)}${freeCellLabel(move.to)}`;
    case "freecell-to-tableau":
      return `${freeCellLabel(move.from)}${columnLabel(move.to)}`;
    case "tableau-to-foundation":
      return `${columnLabel(move.from)}h`;
    case "freecell-to-foundation":
      return `${freeCellLabel(move.from)}h`;
  }
}

/**
 * Formats a complete solution using the standard FreeCell notation. Moves are
 * emitted in solution order, with ten space-separated moves per line by
 * default. The returned string has no trailing newline.
 */
export function formatStandardNotation(
  moves: readonly Move[],
  movesPerLine = DEFAULT_MOVES_PER_LINE,
): string {
  if (!Number.isInteger(movesPerLine) || movesPerLine < 1) {
    throw new Error("movesPerLine must be a positive integer.");
  }

  const tokens = moves.map(standardNotationMove);
  const lines: string[] = [];
  for (let index = 0; index < tokens.length; index += movesPerLine) {
    lines.push(tokens.slice(index, index + movesPerLine).join(" "));
  }
  return lines.join("\n");
}
