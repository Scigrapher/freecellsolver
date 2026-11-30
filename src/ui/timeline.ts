import { cardCode, type Card } from "../solver/cards";
import { applyMove, describeMove, type Move } from "../solver/moves";
import type { GameState, PositionSnapshot } from "../solver/state";

export interface TimelineStep {
  number: number;
  move: Move;
  description: string;
  shortLabel: string;
  cards: string[];
  before: PositionSnapshot;
  after: PositionSnapshot;
}

export function buildTimeline(initialState: GameState, moves: readonly Move[]): TimelineStep[] {
  const cursor = initialState.clone();
  const steps: TimelineStep[] = [];

  moves.forEach((move, index) => {
    const before = cursor.toSnapshot();
    const movedCards = captureMovedCards(cursor, move);
    const description = describeMove(cursor, move);
    applyMove(cursor, move);
    steps.push({
      number: index + 1,
      move,
      description,
      shortLabel: shortMoveLabel(move),
      cards: movedCards.map(cardCode),
      before,
      after: cursor.toSnapshot(),
    });
  });

  return steps;
}

function captureMovedCards(state: GameState, move: Move): Card[] {
  switch (move.type) {
    case "tableau-to-tableau": {
      const source = state.columns[move.from];
      return source.slice(source.length - move.count);
    }
    case "tableau-to-freecell":
    case "tableau-to-foundation":
      return [state.columns[move.from][state.columns[move.from].length - 1]];
    case "freecell-to-tableau":
    case "freecell-to-foundation":
      return [state.freeCells[move.from] as Card];
  }
}

function shortMoveLabel(move: Move): string {
  switch (move.type) {
    case "tableau-to-tableau":
      return `Column ${move.from + 1} → ${move.to + 1}${move.count > 1 ? ` · ×${move.count}` : ""}`;
    case "tableau-to-freecell":
      return `Column ${move.from + 1} → Cell ${move.to + 1}`;
    case "freecell-to-tableau":
      return `Cell ${move.from + 1} → Column ${move.to + 1}`;
    case "tableau-to-foundation":
      return `Column ${move.from + 1} → Foundation`;
    case "freecell-to-foundation":
      return `Cell ${move.from + 1} → Foundation`;
  }
}
