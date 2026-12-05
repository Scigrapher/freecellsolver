import {
  CARD_COUNT,
  SUITS,
  cardCode,
  rankOf,
  sortedDeck,
  suitOf,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";
import type { EditorPosition } from "../ui/position-editor";
import type { BoardGeometry, Rect } from "./board-geometry";
import type { CardMatch } from "./card-matcher";

export interface RecognitionNode {
  kind: "tableau" | "freecell" | "foundation";
  column?: number;
  row?: number;
  slot?: number;
  rect: Rect;
  match: CardMatch;
}

export interface DecodedBoard {
  snapshot: PositionSnapshot | null;
  reviewPosition: EditorPosition;
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: Card[][];
  recognizedCards: number;
  unknownCards: Card[];
  confidence: number;
  warnings: string[];
  assignments: Array<{
    node: RecognitionNode;
    card: Card;
    score: number;
  }>;
}

const FOUNDATION_DISPLAY_SUITS = [2, 0, 1, 3] as const;
const FREE_CELL_COUNT = 4;
const TABLEAU_COUNT = 8;
const UNCERTAIN_SCORE = 0.34;
const UNCERTAIN_MARGIN = 0.006;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function cardScore(match: CardMatch, card: Card): number {
  return match.candidates.find((candidate) => candidate.card === card)?.score ??
    Number.NEGATIVE_INFINITY;
}

/**
 * Minimum-cost rectangular Hungarian assignment. The matrix size is always at
 * most 52 x 52, so the cubic algorithm is negligible beside image matching.
 */
export function maximumWeightAssignment(
  weights: readonly (readonly number[])[],
): number[] {
  const size = weights.length;
  if (size === 0) {
    return [];
  }
  if (weights.some((row) => row.length !== size)) {
    throw new Error("The assignment matrix must be square.");
  }
  const maximum = Math.max(...weights.flat());
  const costs = weights.map((row) =>
    Array.from(row, (weight) => maximum - weight),
  );
  const u = new Float64Array(size + 1);
  const v = new Float64Array(size + 1);
  const p = new Int32Array(size + 1);
  const way = new Int32Array(size + 1);

  for (let row = 1; row <= size; row += 1) {
    p[0] = row;
    let column0 = 0;
    const minimum = new Float64Array(size + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Uint8Array(size + 1);
    do {
      used[column0] = 1;
      const row0 = p[column0];
      let delta = Number.POSITIVE_INFINITY;
      let column1 = 0;
      for (let column = 1; column <= size; column += 1) {
        if (used[column] !== 0) {
          continue;
        }
        const current = costs[row0 - 1][column - 1] - u[row0] - v[column];
        if (current < minimum[column]) {
          minimum[column] = current;
          way[column] = column0;
        }
        if (minimum[column] < delta) {
          delta = minimum[column];
          column1 = column;
        }
      }
      for (let column = 0; column <= size; column += 1) {
        if (used[column] !== 0) {
          u[p[column]] += delta;
          v[column] -= delta;
        } else {
          minimum[column] -= delta;
        }
      }
      column0 = column1;
    } while (p[column0] !== 0);
    do {
      const column1 = way[column0];
      p[column0] = p[column1];
      column0 = column1;
    } while (column0 !== 0);
  }

  const assignment = new Int32Array(size).fill(-1);
  for (let column = 1; column <= size; column += 1) {
    if (p[column] > 0) {
      assignment[p[column] - 1] = column - 1;
    }
  }
  return [...assignment];
}

export function analyzeFoundationCards(
  topNodes: readonly RecognitionNode[],
): {
  counts: number[];
  reserved: Set<Card>;
  warnings: string[];
  confidence: number;
} {
  const counts = [0, 0, 0, 0];
  const reserved = new Set<Card>();
  const warnings: string[] = [];
  let confidence = 1;
  for (let displayIndex = 0; displayIndex < 4; displayIndex += 1) {
    const slot = displayIndex + FREE_CELL_COUNT;
    const node = topNodes.find((candidate) => candidate.slot === slot);
    if (!node) {
      continue;
    }
    const suit = FOUNDATION_DISPLAY_SUITS[displayIndex];
    const best = node.match.candidates.find(
      (candidate) => suitOf(candidate.card) === suit,
    );
    if (!best) {
      warnings.push(
        `Foundation ${SUITS[suit]} could not be identified; its cards were staged for review.`,
      );
      confidence = Math.min(confidence, 0.35);
      continue;
    }
    const rank = rankOf(best.card);
    counts[suit] = rank + 1;
    for (let lowerRank = 0; lowerRank <= rank; lowerRank += 1) {
      reserved.add(suit * 13 + lowerRank);
    }
    confidence = Math.min(confidence, clamp((best.score + 0.2) / 1.2, 0, 1));
    if (best.score < UNCERTAIN_SCORE) {
      warnings.push(
        `The ${SUITS[suit]} foundation card ${cardCode(best.card)} is low confidence.`,
      );
    }
  }
  return { counts, reserved, warnings, confidence };
}

export function buildPartialReviewPosition(input: {
  deck: readonly Card[];
  columns: readonly (readonly Card[])[];
  freeCells: readonly (Card | null)[];
  knownFoundations: readonly number[];
  uncertainCards: readonly Card[];
}): EditorPosition {
  const deck = [...new Set(input.deck)].filter(
    (card): card is Card =>
      Number.isInteger(card) && card >= 0 && card < CARD_COUNT,
  );
  const deckSet = new Set(deck);
  const uncertain = new Set(
    input.uncertainCards.filter((card) => deckSet.has(card)),
  );
  const placed = new Set<Card>();
  const takePlacement = (card: Card): Card | null => {
    if (
      !Number.isInteger(card) ||
      card < 0 ||
      card >= CARD_COUNT ||
      !deckSet.has(card) ||
      placed.has(card) ||
      uncertain.has(card)
    ) {
      return null;
    }
    placed.add(card);
    return card;
  };
  const columns = Array.from({ length: TABLEAU_COUNT }, (_, column) =>
    (input.columns[column] ?? [])
      .map(takePlacement)
      .filter((card): card is Card => card !== null),
  );
  const freeCells = Array.from({ length: FREE_CELL_COUNT }, (_, slot) => {
    const card = input.freeCells[slot];
    return card === null || card === undefined ? null : takePlacement(card);
  });
  const staged = deck
    .filter((card) => !placed.has(card))
    .sort((left, right) => left - right);
  const foundations = SUITS.map((_, suit) =>
    staged.filter((card) => suitOf(card) === suit),
  );
  const unknown = new Set<Card>();
  for (const card of uncertain) {
    unknown.add(card);
  }
  for (const card of staged) {
    if (rankOf(card) >= (input.knownFoundations[suitOf(card)] ?? 0)) {
      unknown.add(card);
    }
  }
  return {
    columns,
    freeCells,
    foundations,
    unknownCards: [...unknown].sort((left, right) => left - right),
  };
}

export function decodeBoard(
  geometry: BoardGeometry,
  tableauNodes: readonly RecognitionNode[],
  topNodes: readonly RecognitionNode[],
): DecodedBoard {
  const warnings = [...geometry.warnings];
  const foundation = analyzeFoundationCards(topNodes);
  warnings.push(...foundation.warnings);
  const remainingDeck = sortedDeck().filter(
    (card) => !foundation.reserved.has(card),
  );
  const freeCellNodes = topNodes.filter(
    (node) => node.kind === "freecell",
  );
  const nodes = [
    ...tableauNodes,
    ...freeCellNodes,
  ].sort((left, right) => {
    if (left.kind !== right.kind) {
      return left.kind === "tableau" ? -1 : 1;
    }
    return (left.column ?? left.slot ?? 0) - (right.column ?? right.slot ?? 0) ||
      (left.row ?? 0) - (right.row ?? 0);
  });

  const columns: Card[][] = Array.from({ length: TABLEAU_COUNT }, () => []);
  const freeCells: Array<Card | null> = Array.from(
    { length: FREE_CELL_COUNT },
    () => null,
  );
  const assignments: DecodedBoard["assignments"] = [];
  const unknownCards: Card[] = [];
  let assignmentConfidence = 0.4;
  if (nodes.length === remainingDeck.length && nodes.length > 0) {
    const weights = nodes.map((node) =>
      remainingDeck.map((card) => cardScore(node.match, card)),
    );
    let assignment: number[];
    try {
      assignment = maximumWeightAssignment(weights);
    } catch (error) {
      warnings.push(
        error instanceof Error
          ? `The card assignment failed: ${error.message}`
          : "The card assignment failed.",
      );
      assignment = [];
    }
    let scoreTotal = 0;
    nodes.forEach((node, index) => {
      const cardIndex = assignment[index] ?? -1;
      const card = remainingDeck[cardIndex];
      if (card === undefined) {
        return;
      }
      const score = weights[index][cardIndex];
      scoreTotal += score;
      assignments.push({ node, card, score });
      if (node.kind === "tableau" && node.column !== undefined) {
        columns[node.column].push(card);
      } else if (node.kind === "freecell" && node.slot !== undefined) {
        freeCells[node.slot] = card;
      }
      const candidate = node.match.candidates.find(
        (entry) => entry.card === card,
      );
      const margin = candidate
        ? candidate.score -
          (node.match.candidates.find((entry) => entry.card !== card)?.score ??
            candidate.score)
        : 0;
      if (
        !candidate ||
        candidate.score < UNCERTAIN_SCORE ||
        (margin < UNCERTAIN_MARGIN && node.match.colorConfidence < 0.2)
      ) {
        unknownCards.push(card);
      }
    });
    assignmentConfidence =
      nodes.length === 0
        ? 0
        : clamp((scoreTotal / nodes.length + 0.2) / 1.2, 0, 1);
  } else {
    warnings.push(
      `Detected ${nodes.length} visible tableau/free-cell cards, but the unassigned deck contains ${remainingDeck.length}. Unresolved cards were staged for review.`,
    );
    for (const node of nodes) {
      const best =
        node.match.candidates.find((candidate) =>
          remainingDeck.includes(candidate.card),
        ) ?? node.match.candidates[0];
      if (!best) {
        continue;
      }
      assignments.push({ node, card: best.card, score: best.score });
      if (node.kind === "tableau" && node.column !== undefined) {
        columns[node.column].push(best.card);
      } else if (node.kind === "freecell" && node.slot !== undefined) {
        freeCells[node.slot] = best.card;
      }
      if (
        best.score < UNCERTAIN_SCORE ||
        node.match.confidence < 0.38 ||
        node.match.color === "unknown"
      ) {
        unknownCards.push(best.card);
      }
    }
  }

  const foundations = SUITS.map((_, suit) =>
    Array.from(
      { length: foundation.counts[suit] },
      (_, rank) => suit * 13 + rank,
    ),
  );
  let snapshot: PositionSnapshot | null = null;
  const completedCards = [
    ...columns.flat(),
    ...freeCells.filter((card): card is Card => card !== null),
    ...foundations.flat(),
  ];
  if (completedCards.length === CARD_COUNT) {
    try {
      snapshot = GameState.fromSnapshot({
        columns,
        freeCells,
        foundations: foundation.counts,
      }).toSnapshot();
    } catch (error) {
      warnings.push(
        error instanceof Error
          ? `The recognized position is not legal: ${error.message}`
          : "The recognized position is not legal.",
      );
    }
  }
  const uniqueUnknown = [...new Set(unknownCards)];
  if (uniqueUnknown.length > 0) {
    warnings.push(
      `${uniqueUnknown.length} ambiguous card${uniqueUnknown.length === 1 ? " is" : "s are"} marked unknown for review.`,
    );
  }
  const reviewPosition = buildPartialReviewPosition({
    deck: sortedDeck(),
    columns,
    freeCells,
    knownFoundations: foundation.counts,
    uncertainCards: uniqueUnknown,
  });
  const recognizedCards =
    foundation.counts.reduce((total, count) => total + count, 0) +
    columns.flat().length +
    freeCells.filter((card): card is Card => card !== null).length;
  const confidence = clamp(
    geometry.confidence * 0.34 +
      assignmentConfidence * 0.46 +
      foundation.confidence * 0.2,
    0,
    1,
  );
  return {
    snapshot,
    reviewPosition,
    columns,
    freeCells,
    foundations,
    recognizedCards,
    unknownCards: uniqueUnknown,
    confidence,
    warnings,
    assignments,
  };
}
