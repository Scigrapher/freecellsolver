import {
  CARD_COUNT,
  SUITS,
  parseCard,
  suitOf,
  type Card,
} from "../solver/cards";
import {
  GAME_STATE_ORIENTATION,
  validateGameStateDocument,
  type GameStateJsonV1,
} from "./json";

export const TEST_CONTENT_GAME_STATE_SCHEMA_VERSION =
  "freecell-test-content-game-state/v1" as const;

export interface VisibleGameState {
  tableaus: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
}

export interface TestContentGameStateSidecar {
  $schema?: string;
  schemaVersion: typeof TEST_CONTENT_GAME_STATE_SCHEMA_VERSION;
  orientation: typeof GAME_STATE_ORIENTATION;
  image: string;
  imageWidth: number;
  imageHeight: number;
  completeness: "complete" | "partial" | "not-a-position";
  representation:
    | "standard-game-state"
    | "visible-cards"
    | "annotation-only";
  tableauCounts: number[];
  notes: string;
  duplicateExplanation?: string;
  gameState?: GameStateJsonV1 | null;
  visibleState?: VisibleGameState | null;
}

export interface FixtureValidation {
  valid: boolean;
  errors: string[];
}

export interface FixtureCoverageSummary {
  valid: boolean;
  errors: string[];
  images: number;
  sidecars: number;
  complete: number;
  partial: number;
  notAPosition: number;
}

const CARD_TOKEN = /^(10|[A2-9JQK])[CDHS]$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateVisibleState(
  value: unknown,
  image: string,
  errors: string[],
): VisibleGameState | null {
  if (!isRecord(value)) {
    errors.push(`${image}: visibleState must be an object.`);
    return null;
  }
  if (!Array.isArray(value.tableaus) || value.tableaus.length !== 8) {
    errors.push(`${image}: visibleState.tableaus must have exactly 8 piles.`);
    return null;
  }
  if (!Array.isArray(value.freeCells) || value.freeCells.length !== 4) {
    errors.push(`${image}: visibleState.freeCells must have exactly 4 entries.`);
    return null;
  }
  if (!Array.isArray(value.foundations) || value.foundations.length !== 4) {
    errors.push(
      `${image}: visibleState.foundations must have exactly 4 piles in C/D/H/S order.`,
    );
    return null;
  }
  for (const [pileIndex, pile] of value.tableaus.entries()) {
    if (!Array.isArray(pile)) {
      errors.push(
        `${image}: visibleState.tableaus[${pileIndex}] must be an array.`,
      );
      continue;
    }
    pile.forEach((token, cardIndex) => {
      if (typeof token !== "string" || !CARD_TOKEN.test(token)) {
        errors.push(
          `${image}: visibleState.tableaus[${pileIndex}][${cardIndex}] is not an uppercase card token.`,
        );
      }
    });
  }
  value.freeCells.forEach((token, index) => {
    if (token !== null && (typeof token !== "string" || !CARD_TOKEN.test(token))) {
      errors.push(
        `${image}: visibleState.freeCells[${index}] must be a card token or null.`,
      );
    }
  });
  value.foundations.forEach((pile, foundation) => {
    if (!Array.isArray(pile)) {
      errors.push(
        `${image}: visibleState.foundations[${foundation}] must be an array.`,
      );
      return;
    }
    pile.forEach((token, cardIndex) => {
      if (typeof token !== "string" || !CARD_TOKEN.test(token)) {
        errors.push(
          `${image}: visibleState.foundations[${foundation}][${cardIndex}] is not an uppercase card token.`,
        );
        return;
      }
      const card = parseCard(token);
      if (suitOf(card) !== foundation) {
        errors.push(
          `${image}: visibleState.foundations[${foundation}][${cardIndex}] (${token}) is the wrong suit for the ${SUITS[foundation]} foundation.`,
        );
      }
    });
  });
  return value as unknown as VisibleGameState;
}

function visibleCards(state: VisibleGameState): Array<{
  token: string;
  path: string;
}> {
  const cards: Array<{ token: string; path: string }> = [];
  state.tableaus.forEach((pile, column) =>
    pile.forEach((token, index) =>
      cards.push({ token, path: `tableaus[${column}][${index}]` }),
    ),
  );
  state.freeCells.forEach((token, index) => {
    if (token !== null) {
      cards.push({ token, path: `freeCells[${index}]` });
    }
  });
  state.foundations.forEach((pile, suit) =>
    pile.forEach((token, index) =>
      cards.push({ token, path: `foundations[${suit}][${index}]` }),
    ),
  );
  return cards;
}

function validateDuplicateCards(
  entry: TestContentGameStateSidecar,
  state: VisibleGameState,
  errors: string[],
): void {
  const seen = new Map<Card, string>();
  const duplicates: string[] = [];
  for (const card of visibleCards(state)) {
    const parsed = parseCard(card.token);
    const previous = seen.get(parsed);
    if (previous) {
      duplicates.push(`${card.token} at ${card.path} (also ${previous})`);
    } else {
      seen.set(parsed, card.path);
    }
  }
  if (duplicates.length > 0 && !entry.duplicateExplanation) {
    errors.push(
      `${entry.image}: duplicate visible cards require duplicateExplanation: ${duplicates.join(", ")}.`,
    );
  }
  if (
    entry.completeness === "complete" &&
    seen.size !== CARD_COUNT &&
    entry.representation === "visible-cards"
  ) {
    errors.push(
      `${entry.image}: a complete visible-cards entry must contain all 52 distinct cards; found ${seen.size}.`,
    );
  }
}

export function validateTestContentGameStateSidecar(
  value: unknown,
  expected?: {
    image?: string;
    imageWidth?: number;
    imageHeight?: number;
  },
): FixtureValidation {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return {
      valid: false,
      errors: ["sidecar must be a JSON object."],
    };
  }
  if (value.schemaVersion !== TEST_CONTENT_GAME_STATE_SCHEMA_VERSION) {
    errors.push(
      `schemaVersion must be ${TEST_CONTENT_GAME_STATE_SCHEMA_VERSION}.`,
    );
  }
  const orientation = value.orientation;
  if (
    !isRecord(orientation) ||
    orientation.tableau !== GAME_STATE_ORIENTATION.tableau ||
    orientation.freeCells !== GAME_STATE_ORIENTATION.freeCells ||
    orientation.foundations !== GAME_STATE_ORIENTATION.foundations
  ) {
    errors.push(
      "orientation must declare top-to-bottom tableaus, left-to-right free cells, and rank-ascending foundations.",
    );
  }
  if (typeof value.image !== "string" || value.image.length === 0) {
    errors.push("image must be the sidecar's source image path.");
  } else if (expected?.image !== undefined && value.image !== expected.image) {
    errors.push(
      `image must be ${JSON.stringify(expected.image)}; received ${JSON.stringify(value.image)}.`,
    );
  }
  if (
    !Number.isInteger(value.imageWidth) ||
    (value.imageWidth as number) < 1 ||
    !Number.isInteger(value.imageHeight) ||
    (value.imageHeight as number) < 1
  ) {
    errors.push("image dimensions must be positive integers.");
  } else if (
    (expected?.imageWidth !== undefined &&
      value.imageWidth !== expected.imageWidth) ||
    (expected?.imageHeight !== undefined &&
      value.imageHeight !== expected.imageHeight)
  ) {
    errors.push(
      `image dimensions must be ${expected?.imageWidth} x ${expected?.imageHeight}; received ${value.imageWidth} x ${value.imageHeight}.`,
    );
  }
  if (typeof value.notes !== "string" || value.notes.trim().length === 0) {
    errors.push("notes must explain the annotation.");
  }

  const entry = value as unknown as TestContentGameStateSidecar;
  let state: VisibleGameState | null = null;
  if (entry.representation === "standard-game-state") {
    const parsed = validateGameStateDocument(entry.gameState);
    if (!parsed.valid || !parsed.gameState) {
      errors.push(
        `standard gameState is invalid: ${parsed.errors
          .map((issue) => `${issue.path || "root"}: ${issue.message}`)
          .join("; ")}`,
      );
    } else {
      state = {
        tableaus: parsed.gameState.tableaus,
        freeCells: parsed.gameState.freeCells,
        foundations: parsed.gameState.foundations,
      };
    }
    if (entry.completeness !== "complete") {
      errors.push("standard gameState entries must be marked complete.");
    }
  } else if (entry.representation === "visible-cards") {
    state = validateVisibleState(entry.visibleState, entry.image, errors);
  } else if (entry.representation === "annotation-only") {
    if (entry.visibleState || entry.gameState) {
      errors.push("annotation-only entries must not include state data.");
    }
  } else {
    errors.push(`invalid representation ${JSON.stringify(entry.representation)}.`);
  }
  if (
    entry.completeness !== "complete" &&
    entry.completeness !== "partial" &&
    entry.completeness !== "not-a-position"
  ) {
    errors.push(`invalid completeness ${JSON.stringify(entry.completeness)}.`);
  }

  const counts =
    state?.tableaus.map((pile) => pile.length) ??
    (Array.isArray(entry.tableauCounts) ? entry.tableauCounts : []);
  if (
    !Array.isArray(entry.tableauCounts) ||
    entry.tableauCounts.length !== 8 ||
    entry.tableauCounts.some((count, index) => count !== counts[index])
  ) {
    errors.push("tableauCounts must match all eight state piles.");
  }
  if (state) {
    validateDuplicateCards(entry, state, errors);
  }

  return { valid: errors.length === 0, errors };
}
