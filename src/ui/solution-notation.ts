import type { Move } from "../solver/moves";
import { standardNotationMove } from "../solver/standard-notation";

export interface NotationMoveToken {
  readonly step: number;
  readonly label: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function notationMoveTokens(
  moves: readonly Move[],
): NotationMoveToken[] {
  return moves.map((move, index) => ({
    step: index + 1,
    label: standardNotationMove(move),
  }));
}

/**
 * Builds standard-notation markup with one interactive token per solution
 * move. Tokens retain their row and solution-step mapping when a row wraps.
 */
export function notationMarkup(
  tokens: readonly NotationMoveToken[],
  movesPerLine: number,
): string {
  if (!Number.isInteger(movesPerLine) || movesPerLine < 1) {
    throw new Error("movesPerLine must be a positive integer.");
  }

  const lines: string[] = [];
  for (let index = 0; index < tokens.length; index += movesPerLine) {
    const line = tokens
      .slice(index, index + movesPerLine)
      .map(({ step, label }) => {
        const escapedLabel = escapeHtml(label);
        return (
          `<button class="notation-move" type="button" data-notation-step="${step}" ` +
          `aria-label="Move ${step}: ${escapedLabel}">${escapedLabel}</button>`
        );
      })
      .join(" ");
    lines.push(`<span class="notation-line">${line}</span>`);
  }
  return lines.join("\n");
}
