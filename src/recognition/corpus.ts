import {
  CARD_COUNT,
  SUITS,
  parseCard,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";

export const RECOGNITION_CORPUS_SCHEMA_VERSION =
  "freecell-recognition-corpus/v1" as const;

export type RecognitionCorpusProfileId =
  | "microsoft-solitaire-desktop"
  | "microsoft-solitaire-ios-portrait"
  | "microsoft-solitaire-ios-landscape"
  | "solitaired"
  | "freecell-game"
  | "generic";

export interface RecognitionCorpusOrientation {
  tableau: "bottom-to-top";
  foundations: "rank-ascending";
  freeCells: "left-to-right";
}

export interface RecognitionCorpusPosition {
  columns: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
}

export interface RecognitionCorpusEntry {
  id: string;
  image: string;
  imageWidth: number;
  imageHeight: number;
  completeness: "complete" | "incomplete";
  labelSource: "known-seed" | "manual-transcription" | "mixed";
  notes?: string;
  tags?: string[];
  expected: {
    profileId: RecognitionCorpusProfileId;
    gameNumber: number | null;
    tableauCounts: number[];
    position: RecognitionCorpusPosition;
  };
}

export interface RecognitionCorpus {
  $schema?: string;
  schemaVersion: typeof RECOGNITION_CORPUS_SCHEMA_VERSION;
  orientation: RecognitionCorpusOrientation;
  entries: RecognitionCorpusEntry[];
}

export interface CorpusValidationResult {
  valid: boolean;
  errors: string[];
  corpus: RecognitionCorpus | null;
}

const PROFILE_IDS = new Set<RecognitionCorpusProfileId>([
  "microsoft-solitaire-desktop",
  "microsoft-solitaire-ios-portrait",
  "microsoft-solitaire-ios-landscape",
  "solitaired",
  "freecell-game",
  "generic",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown, minimum = 0): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum
  );
}

function validateEntry(
  value: unknown,
  index: number,
  seenIds: Set<string>,
  errors: string[],
): RecognitionCorpusEntry | null {
  const prefix = `entries[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${prefix} must be an object.`);
    return null;
  }
  const id = value.id;
  if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) {
    errors.push(`${prefix}.id must be a lowercase slug.`);
  } else if (seenIds.has(id)) {
    errors.push(`${prefix}.id "${id}" is duplicated.`);
  } else {
    seenIds.add(id);
  }
  if (typeof value.image !== "string" || value.image.length === 0) {
    errors.push(`${prefix}.image must be a non-empty relative path.`);
  }
  if (!isInteger(value.imageWidth, 1) || !isInteger(value.imageHeight, 1)) {
    errors.push(`${prefix} must include positive image dimensions.`);
  }
  if (value.completeness !== "complete" && value.completeness !== "incomplete") {
    errors.push(`${prefix}.completeness must be complete or incomplete.`);
  }
  if (
    value.labelSource !== "known-seed" &&
    value.labelSource !== "manual-transcription" &&
    value.labelSource !== "mixed"
  ) {
    errors.push(`${prefix}.labelSource is invalid.`);
  }
  const expected = value.expected;
  if (!isRecord(expected)) {
    errors.push(`${prefix}.expected must be an object.`);
    return null;
  }
  if (
    typeof expected.profileId !== "string" ||
    !PROFILE_IDS.has(expected.profileId as RecognitionCorpusProfileId)
  ) {
    errors.push(`${prefix}.expected.profileId is unknown.`);
  }
  if (
    expected.gameNumber !== null &&
    (!isInteger(expected.gameNumber, 1) ||
      expected.gameNumber > 0x7fffffff)
  ) {
    errors.push(`${prefix}.expected.gameNumber must be null or a Microsoft deal number.`);
  }
  const tableauCounts = expected.tableauCounts;
  if (
    !Array.isArray(tableauCounts) ||
    tableauCounts.length !== 8 ||
    !tableauCounts.every((count) => isInteger(count))
  ) {
    errors.push(`${prefix}.expected.tableauCounts must contain eight integers.`);
  }
  const position = expected.position;
  if (!isRecord(position)) {
    errors.push(`${prefix}.expected.position must be an object.`);
    return null;
  }
  if (!Array.isArray(position.columns) || position.columns.length !== 8) {
    errors.push(`${prefix}.expected.position.columns must contain eight arrays.`);
    return null;
  }
  const columns = position.columns.map((column, columnIndex) => {
    if (!Array.isArray(column)) {
      errors.push(`${prefix}.expected.position.columns[${columnIndex}] must be an array.`);
      return [] as Card[];
    }
    return column.flatMap((token, cardIndex): Card[] => {
      if (typeof token !== "string") {
        errors.push(
          `${prefix}.expected.position.columns[${columnIndex}][${cardIndex}] must be a card code.`,
        );
        return [];
      }
      try {
        return [parseCard(token)];
      } catch {
        errors.push(
          `${prefix}.expected.position.columns[${columnIndex}][${cardIndex}] has invalid card "${token}".`,
        );
        return [];
      }
    });
  });
  if (
    Array.isArray(tableauCounts) &&
    tableauCounts.length === 8 &&
    columns.some((column, columnIndex) => column.length !== tableauCounts[columnIndex])
  ) {
    errors.push(`${prefix}.expected.tableauCounts must match the column card counts.`);
  }

  if (!Array.isArray(position.freeCells) || position.freeCells.length !== 4) {
    errors.push(`${prefix}.expected.position.freeCells must contain four entries.`);
    return null;
  }
  const freeCells = position.freeCells.map((token, cellIndex): Card | null => {
    if (token === null) {
      return null;
    }
    if (typeof token !== "string") {
      errors.push(`${prefix}.expected.position.freeCells[${cellIndex}] is invalid.`);
      return null;
    }
    try {
      return parseCard(token);
    } catch {
      errors.push(
        `${prefix}.expected.position.freeCells[${cellIndex}] has invalid card "${token}".`,
      );
      return null;
    }
  });

  if (!Array.isArray(position.foundations) || position.foundations.length !== 4) {
    errors.push(`${prefix}.expected.position.foundations must contain four arrays.`);
    return null;
  }
  const foundations = position.foundations.map((foundation, suit) => {
    if (!Array.isArray(foundation)) {
      errors.push(`${prefix}.expected.position.foundations[${suit}] must be an array.`);
      return [] as Card[];
    }
    const cards = foundation.flatMap((token, rankIndex): Card[] => {
      if (typeof token !== "string") {
        errors.push(
          `${prefix}.expected.position.foundations[${suit}][${rankIndex}] must be a card code.`,
        );
        return [];
      }
      try {
        return [parseCard(token)];
      } catch {
        errors.push(
          `${prefix}.expected.position.foundations[${suit}][${rankIndex}] has invalid card "${token}".`,
        );
        return [];
      }
    });
    cards.forEach((card, rankIndex) => {
      if (suitOf(card) !== suit || rankOf(card) !== rankIndex) {
        errors.push(
          `${prefix}.expected.position.foundations[${suit}] must be rank-ascending ${SUITS[suit]} cards.`,
        );
      }
    });
    return cards;
  });

  const allCards = [
    ...columns.flat(),
    ...freeCells.filter((card): card is Card => card !== null),
    ...foundations.flat(),
  ];
  const seenCards = new Set<Card>();
  for (const card of allCards) {
    if (seenCards.has(card)) {
      errors.push(`${prefix} repeats card ${card}.`);
    }
    seenCards.add(card);
  }
  if (value.completeness === "complete" && allCards.length !== CARD_COUNT) {
    errors.push(`${prefix} is marked complete but contains ${allCards.length} cards instead of 52.`);
  }

  if (
    value.completeness === "complete" &&
    allCards.length === CARD_COUNT &&
    seenCards.size === CARD_COUNT
  ) {
    const snapshot: PositionSnapshot = {
      columns,
      freeCells,
      foundations: foundations.map((cards) => cards.length),
    };
    try {
      GameState.fromSnapshot(snapshot);
    } catch (error) {
      errors.push(
        `${prefix} is not a legal FreeCell position: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  return errors.some((error) => error.startsWith(prefix))
    ? null
    : (value as unknown as RecognitionCorpusEntry);
}

export function validateRecognitionCorpus(
  value: unknown,
): CorpusValidationResult {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return {
      valid: false,
      errors: ["The corpus root must be an object."],
      corpus: null,
    };
  }
  if (value.schemaVersion !== RECOGNITION_CORPUS_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion; expected ${RECOGNITION_CORPUS_SCHEMA_VERSION}.`);
  }
  if (!isRecord(value.orientation)) {
    errors.push("orientation must be an object.");
  } else {
    if (value.orientation.tableau !== "bottom-to-top") {
      errors.push("orientation.tableau must be bottom-to-top.");
    }
    if (value.orientation.foundations !== "rank-ascending") {
      errors.push("orientation.foundations must be rank-ascending.");
    }
    if (value.orientation.freeCells !== "left-to-right") {
      errors.push("orientation.freeCells must be left-to-right.");
    }
  }
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    errors.push("entries must be a non-empty array.");
  } else {
    const seenIds = new Set<string>();
    value.entries.forEach((entry, index) =>
      validateEntry(entry, index, seenIds, errors),
    );
  }
  return {
    valid: errors.length === 0,
    errors,
    corpus: errors.length === 0 ? (value as unknown as RecognitionCorpus) : null,
  };
}

export function positionSnapshotFromCorpusEntry(
  entry: RecognitionCorpusEntry,
): PositionSnapshot {
  return {
    columns: entry.expected.position.columns.map((column) =>
      column.map(parseCard),
    ),
    freeCells: entry.expected.position.freeCells.map((card) =>
      card === null ? null : parseCard(card),
    ),
    foundations: entry.expected.position.foundations.map((cards) => cards.length),
  };
}
