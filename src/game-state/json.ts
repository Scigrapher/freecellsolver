import {
  CARD_COUNT,
  MICROSOFT_FREECELL_MAX_SEED,
  SUITS,
  cardCode,
  parseCard,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";

export const GAME_STATE_SCHEMA_VERSION = "freecell-game-state/v1" as const;
export const GAME_STATE_ORIENTATION = {
  tableau: "top-to-bottom",
  freeCells: "left-to-right",
  foundations: "rank-ascending",
} as const;

export interface GameStateMetadata {
  dealNumber?: number;
  source?: string;
  title?: string;
  notes?: string;
}

/**
 * Version 1 interchange format for a complete FreeCell position.
 *
 * Tableau arrays are ordered top-to-bottom. Foundation arrays are ordered
 * Clubs, Diamonds, Hearts, Spades and every foundation begins with its ace.
 */
export interface GameStateJsonV1 {
  $schema?: string;
  schemaVersion: typeof GAME_STATE_SCHEMA_VERSION;
  orientation: typeof GAME_STATE_ORIENTATION;
  metadata: GameStateMetadata;
  tableaus: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
}

export interface GameStateValidationIssue {
  path: string;
  message: string;
}

export interface GameStateValidationResult {
  valid: boolean;
  errors: GameStateValidationIssue[];
  gameState: GameStateJsonV1 | null;
  snapshot: PositionSnapshot | null;
}

const TABLEAU_COUNT = 8;
const FREE_CELL_COUNT = 4;
const FOUNDATION_COUNT = 4;
const CARD_TOKEN = /^(10|[A2-9JQK])[CDHS]$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issue(
  errors: GameStateValidationIssue[],
  path: string,
  message: string,
): void {
  errors.push({ path, message });
}

function validateMetadata(
  value: unknown,
  errors: GameStateValidationIssue[],
): GameStateMetadata | null {
  if (!isRecord(value)) {
    issue(errors, "metadata", "must be an object, for example {}.");
    return null;
  }
  const allowed = new Set(["dealNumber", "source", "title", "notes"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      issue(errors, `metadata.${key}`, "is not a recognized metadata field.");
    }
  }
  if (value.dealNumber !== undefined) {
    if (
      typeof value.dealNumber !== "number" ||
      !Number.isInteger(value.dealNumber) ||
      value.dealNumber < 1 ||
      value.dealNumber > MICROSOFT_FREECELL_MAX_SEED
    ) {
      issue(
        errors,
        "metadata.dealNumber",
        `must be an integer from 1 through ${MICROSOFT_FREECELL_MAX_SEED}.`,
      );
    }
  }
  for (const key of ["source", "title", "notes"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "string") {
      issue(errors, `metadata.${key}`, "must be a string.");
    }
  }
  return value as GameStateMetadata;
}

function validateOrientation(
  value: unknown,
  errors: GameStateValidationIssue[],
): void {
  if (!isRecord(value)) {
    issue(errors, "orientation", "must be an object.");
    return;
  }
  const allowed = new Set(["tableau", "freeCells", "foundations"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      issue(errors, `orientation.${key}`, "is not a recognized orientation field.");
    }
  }
  for (const [key, expected] of Object.entries(GAME_STATE_ORIENTATION)) {
    if (value[key] !== expected) {
      issue(
        errors,
        `orientation.${key}`,
        `must be "${expected}" for ${GAME_STATE_SCHEMA_VERSION}.`,
      );
    }
  }
}

function validateCardToken(
  token: unknown,
  path: string,
  errors: GameStateValidationIssue[],
): Card | null {
  if (typeof token !== "string") {
    issue(errors, path, "must be a card token string such as AS, 10D, or QH.");
    return null;
  }
  if (!CARD_TOKEN.test(token)) {
    issue(
      errors,
      path,
      `has invalid card token ${JSON.stringify(token)}; use uppercase rank-first tokens such as AS, 10D, or QH.`,
    );
    return null;
  }
  return parseCard(token);
}

function validateTableaus(
  value: unknown,
  errors: GameStateValidationIssue[],
): Card[][] | null {
  if (!Array.isArray(value)) {
    issue(errors, "tableaus", "must be an array of exactly 8 piles.");
    return null;
  }
  if (value.length !== TABLEAU_COUNT) {
    issue(
      errors,
      "tableaus",
      `must contain exactly ${TABLEAU_COUNT} piles (received ${value.length}).`,
    );
  }
  const tableaus: Card[][] = [];
  for (let column = 0; column < value.length; column += 1) {
    const pile = value[column];
    if (!Array.isArray(pile)) {
      issue(errors, `tableaus[${column}]`, "must be an array of card tokens.");
      tableaus.push([]);
      continue;
    }
    const cards: Card[] = [];
    for (let index = 0; index < pile.length; index += 1) {
      const card = validateCardToken(
        pile[index],
        `tableaus[${column}][${index}]`,
        errors,
      );
      if (card !== null) {
        cards.push(card);
      }
    }
    tableaus.push(cards);
  }
  return tableaus;
}

function validateFreeCells(
  value: unknown,
  errors: GameStateValidationIssue[],
): Array<Card | null> | null {
  if (!Array.isArray(value)) {
    issue(errors, "freeCells", "must be an array of exactly 4 entries.");
    return null;
  }
  if (value.length !== FREE_CELL_COUNT) {
    issue(
      errors,
      "freeCells",
      `must contain exactly ${FREE_CELL_COUNT} entries (received ${value.length}).`,
    );
  }
  return value.map((token, index) => {
    if (token === null) {
      return null;
    }
    return validateCardToken(token, `freeCells[${index}]`, errors);
  });
}

function validateFoundations(
  value: unknown,
  errors: GameStateValidationIssue[],
): Card[][] | null {
  if (!Array.isArray(value)) {
    issue(errors, "foundations", "must be an array of exactly 4 piles.");
    return null;
  }
  if (value.length !== FOUNDATION_COUNT) {
    issue(
      errors,
      "foundations",
      `must contain exactly ${FOUNDATION_COUNT} piles in Clubs, Diamonds, Hearts, Spades order (received ${value.length}).`,
    );
  }
  const foundations: Card[][] = [];
  for (let suit = 0; suit < value.length; suit += 1) {
    const pile = value[suit];
    if (!Array.isArray(pile)) {
      issue(errors, `foundations[${suit}]`, "must be an array of card tokens.");
      foundations.push([]);
      continue;
    }
    const cards: Card[] = [];
    for (let index = 0; index < pile.length; index += 1) {
      const card = validateCardToken(
        pile[index],
        `foundations[${suit}][${index}]`,
        errors,
      );
      if (card === null) {
        continue;
      }
      cards.push(card);
      if (suitOf(card) !== suit) {
        issue(
          errors,
          `foundations[${suit}][${index}]`,
          `must belong to the ${SUITS[suit]} foundation, but ${cardCode(card)} has suit ${SUITS[suitOf(card)]}.`,
        );
      }
      if (rankOf(card) !== index) {
        const expected = cardCode(Math.min(51, suit * 13 + index));
        issue(
          errors,
          `foundations[${suit}][${index}]`,
          `must be ${expected} in a rank-ascending foundation that starts with its ace; received ${cardCode(card)}.`,
        );
      }
    }
    foundations.push(cards);
  }
  return foundations;
}

function validateDuplicateCards(
  tableaus: readonly Card[][],
  freeCells: ReadonlyArray<Card | null>,
  foundations: readonly Card[][],
  errors: GameStateValidationIssue[],
): void {
  const seen = new Map<Card, string>();
  const add = (card: Card, path: string) => {
    const previous = seen.get(card);
    if (previous) {
      issue(
        errors,
        path,
        `duplicates ${cardCode(card)}, which already appears at ${previous}.`,
      );
      return;
    }
    seen.set(card, path);
  };

  tableaus.forEach((pile, column) =>
    pile.forEach((card, index) => add(card, `tableaus[${column}][${index}]`)),
  );
  freeCells.forEach((card, index) => {
    if (card !== null) {
      add(card, `freeCells[${index}]`);
    }
  });
  foundations.forEach((pile, suit) =>
    pile.forEach((card, index) => add(card, `foundations[${suit}][${index}]`)),
  );

  if (seen.size !== CARD_COUNT) {
    issue(
      errors,
      "",
      `must describe all ${CARD_COUNT} distinct cards; found ${seen.size}. A complete board cannot omit cards.`,
    );
  }
}

export function validateGameStateDocument(
  value: unknown,
): GameStateValidationResult {
  const errors: GameStateValidationIssue[] = [];
  if (!isRecord(value)) {
    issue(errors, "", "must be a JSON object containing a FreeCell game state.");
    return { valid: false, errors, gameState: null, snapshot: null };
  }

  const allowed = new Set([
    "$schema",
    "schemaVersion",
    "orientation",
    "metadata",
    "tableaus",
    "freeCells",
    "foundations",
  ]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      issue(errors, key, "is not a recognized top-level field.");
    }
  }
  if (value.$schema !== undefined && typeof value.$schema !== "string") {
    issue(errors, "$schema", "must be a string when present.");
  }
  if (value.schemaVersion !== GAME_STATE_SCHEMA_VERSION) {
    issue(
      errors,
      "schemaVersion",
      `must be "${GAME_STATE_SCHEMA_VERSION}" (received ${JSON.stringify(value.schemaVersion)}).`,
    );
  }
  validateOrientation(value.orientation, errors);
  const metadata = validateMetadata(value.metadata, errors);
  const tableaus = validateTableaus(value.tableaus, errors);
  const freeCells = validateFreeCells(value.freeCells, errors);
  const foundations = validateFoundations(value.foundations, errors);

  if (tableaus && freeCells && foundations) {
    validateDuplicateCards(tableaus, freeCells, foundations, errors);
  }

  if (errors.length > 0 || !metadata || !tableaus || !freeCells || !foundations) {
    return { valid: false, errors, gameState: null, snapshot: null };
  }

  const snapshot: PositionSnapshot = {
    columns: tableaus,
    freeCells,
    foundations: foundations.map((pile) => pile.length),
  };
  try {
    GameState.fromSnapshot(snapshot);
  } catch (error) {
    issue(
      errors,
      "",
      error instanceof Error ? error.message : "The position is not playable.",
    );
    return { valid: false, errors, gameState: null, snapshot: null };
  }

  return {
    valid: true,
    errors: [],
    gameState: value as unknown as GameStateJsonV1,
    snapshot,
  };
}

export function parseGameStateJson(text: string): GameStateValidationResult {
  if (typeof text !== "string" || text.trim().length === 0) {
    return {
      valid: false,
      errors: [{ path: "", message: "Paste a non-empty FreeCell game-state JSON object." }],
      gameState: null,
      snapshot: null,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      valid: false,
      errors: [
        {
          path: "",
          message: `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      gameState: null,
      snapshot: null,
    };
  }
  return validateGameStateDocument(parsed);
}

export function isPotentialGameStateJson(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith("{") && trimmed.endsWith("}");
}

export function looksLikeGameStateJson(text: string): boolean {
  if (!isPotentialGameStateJson(text)) {
    return false;
  }
  try {
    const value = JSON.parse(text);
    return (
      isRecord(value) &&
      (value.schemaVersion === GAME_STATE_SCHEMA_VERSION ||
        ("tableaus" in value && "freeCells" in value && "foundations" in value))
    );
  } catch {
    return false;
  }
}

export function gameStateSummary(gameState: GameStateJsonV1): string {
  const tableauCards = gameState.tableaus.reduce(
    (total, pile) => total + pile.length,
    0,
  );
  const freeCellCards = gameState.freeCells.filter(
    (card) => card !== null,
  ).length;
  const foundationCards = gameState.foundations.reduce(
    (total, pile) => total + pile.length,
    0,
  );
  const deal =
    gameState.metadata.dealNumber === undefined
      ? "Custom position"
      : `Microsoft deal #${gameState.metadata.dealNumber}`;
  return `${deal} · ${tableauCards} tableau · ${freeCellCards} free cell · ${foundationCards} foundation`;
}
