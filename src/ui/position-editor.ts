import {
  CARD_COUNT,
  RANK_LABELS,
  SUITS,
  SUIT_NAMES,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";

export type EditorZoneKind = "column" | "freecell" | "foundation";

export interface EditorCardSource {
  kind: EditorZoneKind;
  index: number;
  cardIndex?: number;
}

export interface EditorCardTarget {
  kind: EditorZoneKind;
  index: number;
  insertIndex?: number;
}

export interface EditorPosition {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: Card[][];
  /**
   * Cards whose exact identity or location is uncertain after image import.
   * The cards still exist in the normal position; this metadata only controls
   * the review labels and is cleared as the user moves each card.
   */
  unknownCards?: Card[];
}

export interface EditorValidation {
  valid: boolean;
  message: string;
  snapshot?: PositionSnapshot;
}

const SUIT_SYMBOLS = ["♣", "♦", "♥", "♠"] as const;

export function editorPositionFromSnapshot(
  snapshot: PositionSnapshot,
  unknownCards: readonly Card[] = [],
): EditorPosition {
  return {
    columns: snapshot.columns.map((column) => [...column]),
    freeCells: [...snapshot.freeCells],
    foundations: snapshot.foundations.map((count, suit) =>
      Array.from({ length: count }, (_, rank) => suit * 13 + rank),
    ),
    unknownCards: [...unknownCards],
  };
}

export function cloneEditorPosition(position: EditorPosition): EditorPosition {
  return {
    columns: position.columns.map((column) => [...column]),
    freeCells: [...position.freeCells],
    foundations: position.foundations.map((cards) => [...cards]),
    unknownCards: [...(position.unknownCards ?? [])],
  };
}

export function clearEditorPositionToFoundations(
  position: EditorPosition,
): EditorPosition {
  return {
    columns: position.columns.map(() => []),
    freeCells: position.freeCells.map(() => null),
    foundations: SUITS.map((_, suit) =>
      Array.from({ length: 13 }, (_, rank) => suit * 13 + rank),
    ),
    unknownCards: [],
  };
}

export function moveEditorCard(
  position: EditorPosition,
  source: EditorCardSource,
  target: EditorCardTarget,
): EditorPosition {
  const next = cloneEditorPosition(position);
  const card = removeEditorCard(next, source);
  if (next.unknownCards?.length) {
    next.unknownCards = next.unknownCards.filter((unknown) => unknown !== card);
  }
  const adjustedTarget =
    source.kind === "column" &&
    target.kind === "column" &&
    source.index === target.index &&
    target.insertIndex !== undefined &&
    source.cardIndex !== undefined &&
    source.cardIndex < target.insertIndex
      ? { ...target, insertIndex: target.insertIndex - 1 }
      : target;
  placeEditorCard(next, adjustedTarget, card);
  return next;
}

export function moveEditorCardToColumnTop(
  position: EditorPosition,
  source: EditorCardSource,
  columnIndex: number,
): EditorPosition {
  if (!position.columns[columnIndex]) {
    throw new Error("That tableau column is no longer available.");
  }
  return moveEditorCard(position, source, {
    kind: "column",
    index: columnIndex,
  });
}

export function cardAtEditorSource(
  position: EditorPosition,
  source: EditorCardSource,
): Card {
  if (source.kind === "column") {
    const card = position.columns[source.index]?.[source.cardIndex ?? -1];
    if (card === undefined) {
      throw new Error("That tableau card is no longer available.");
    }
    return card;
  }
  if (source.kind === "freecell") {
    const card = position.freeCells[source.index];
    if (card === null || card === undefined) {
      throw new Error("That free cell is already empty.");
    }
    return card;
  }
  const card = position.foundations[source.index]?.[source.cardIndex ?? -1];
  if (card === undefined) {
    throw new Error("That foundation card is no longer available.");
  }
  return card;
}

export function validateEditorPosition(
  position: EditorPosition,
  hashBits: 64 | 128 = 64,
): EditorValidation {
  if (position.columns.length !== 8) {
    return invalid("A FreeCell position must have exactly 8 tableau columns.");
  }
  if (position.freeCells.length !== 4) {
    return invalid("A FreeCell position must have exactly 4 free cells.");
  }
  if (position.foundations.length !== 4) {
    return invalid("A FreeCell position must have exactly 4 foundations.");
  }

  const seen = new Uint8Array(CARD_COUNT);
  const addCard = (card: Card): string | null => {
    if (!Number.isInteger(card) || card < 0 || card >= CARD_COUNT) {
      return "The position contains an invalid card.";
    }
    if (seen[card] === 1) {
      return `${cardSymbol(card)} appears in more than one place.`;
    }
    seen[card] = 1;
    return null;
  };

  for (const column of position.columns) {
    for (const card of column) {
      const issue = addCard(card);
      if (issue) {
        return invalid(issue);
      }
    }
  }
  for (const card of position.freeCells) {
    if (card !== null) {
      const issue = addCard(card);
      if (issue) {
        return invalid(issue);
      }
    }
  }
  for (const foundation of position.foundations) {
    for (const card of foundation) {
      const issue = addCard(card);
      if (issue) {
        return invalid(issue);
      }
    }
  }

  const total = seen.reduce((sum, present) => sum + present, 0);
  if (total !== CARD_COUNT) {
    return invalid(
      `The position contains ${total} ${total === 1 ? "card" : "cards"}; exactly 52 are required.`,
    );
  }

  for (const [suit, cards] of position.foundations.entries()) {
    if (cards.some((card) => suitOf(card) !== suit)) {
      return invalid(
        `${SUIT_NAMES[suit]} foundation contains a card from another suit.`,
      );
    }
    for (let index = 1; index < cards.length; index += 1) {
      if (rankOf(cards[index]) <= rankOf(cards[index - 1])) {
        return invalid(
          `${SUIT_NAMES[suit]} foundation cards must be in ascending rank order.`,
        );
      }
    }

    const presentRanks = new Set(cards.map(rankOf));
    for (let expectedRank = 0; expectedRank < 13; expectedRank += 1) {
      if (presentRanks.has(expectedRank)) {
        continue;
      }
      const firstHigherRank = [...presentRanks]
        .filter((rank) => rank > expectedRank)
        .sort((left, right) => left - right)[0];
      if (firstHigherRank !== undefined) {
        return invalid(
          `${SUIT_NAMES[suit]} foundation has the ${rankSymbol(suit, firstHigherRank)} but is missing the ${rankSymbol(suit, expectedRank)}.`,
        );
      }
      break;
    }
  }

  const snapshot: PositionSnapshot = {
    columns: position.columns.map((column) => [...column]),
    freeCells: [...position.freeCells],
    foundations: position.foundations.map((cards) => cards.length),
  };

  try {
    GameState.fromSnapshot(snapshot, hashBits);
  } catch (error) {
    return invalid(
      error instanceof Error ? error.message : "This position is not valid.",
    );
  }

  const foundationCount = snapshot.foundations.reduce(
    (sum, count) => sum + count,
    0,
  );
  return {
    valid: true,
    message: `Valid position · ${CARD_COUNT - foundationCount} cards in play · ${foundationCount} in foundations`,
    snapshot,
  };
}

function removeEditorCard(
  position: EditorPosition,
  source: EditorCardSource,
): Card {
  if (source.kind === "column") {
    const column = position.columns[source.index];
    const cardIndex = source.cardIndex;
    if (
      !column ||
      cardIndex === undefined ||
      cardIndex < 0 ||
      cardIndex >= column.length
    ) {
      throw new Error("That tableau card is no longer available.");
    }
    return column.splice(cardIndex, 1)[0];
  }

  if (source.kind === "freecell") {
    const card = position.freeCells[source.index];
    if (card === null || card === undefined) {
      throw new Error("That free cell is already empty.");
    }
    position.freeCells[source.index] = null;
    return card;
  }

  const foundation = position.foundations[source.index];
  const cardIndex = source.cardIndex;
  if (
    !foundation ||
    cardIndex === undefined ||
    cardIndex < 0 ||
    cardIndex >= foundation.length
  ) {
    throw new Error("That foundation card is no longer available.");
  }
  return foundation.splice(cardIndex, 1)[0];
}

function placeEditorCard(
  position: EditorPosition,
  target: EditorCardTarget,
  card: Card,
): void {
  if (target.kind === "column") {
    const column = position.columns[target.index];
    if (!column) {
      throw new Error("That tableau column is no longer available.");
    }
    const requestedIndex = target.insertIndex ?? column.length;
    const insertIndex = Math.max(0, Math.min(column.length, requestedIndex));
    column.splice(insertIndex, 0, card);
    return;
  }

  if (target.kind === "freecell") {
    if (!position.freeCells[target.index]) {
      position.freeCells[target.index] = card;
      return;
    }
    throw new Error(`Free cell ${target.index + 1} is already occupied.`);
  }

  // A drop anywhere on the foundation staging area returns the card to the
  // foundation for its own suit and keeps that row in rank order.
  const destinationSuit = suitOf(card);
  const foundation = position.foundations[destinationSuit];
  if (foundation.includes(card)) {
    throw new Error(`${cardSymbol(card)} is already in its foundation.`);
  }
  foundation.push(card);
  foundation.sort((left, right) => rankOf(left) - rankOf(right));
}

function invalid(message: string): EditorValidation {
  return { valid: false, message };
}

function rankSymbol(suit: number, rank: number): string {
  return `${RANK_LABELS[rank]}${SUIT_SYMBOLS[suit]}`;
}

function cardSymbol(card: Card): string {
  return rankSymbol(suitOf(card), rankOf(card));
}
