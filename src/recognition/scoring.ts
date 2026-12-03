import {
  CARD_COUNT,
  RANK_LABELS,
  SUITS,
  cardCode,
  parseCard,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import {
  positionSnapshotFromCorpusEntry,
  type RecognitionCorpus,
  type RecognitionCorpusEntry,
  type RecognitionCorpusProfileId,
} from "./corpus";
import type { ImageRecognitionResult } from "../ui/image-import";

export interface RecognitionObservation {
  columns: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
  tableauCounts: number[];
  profileId: string;
  confidence: number;
  warnings: string[];
  runtimeMs: number;
  complete: boolean;
  usedOpeningLayout: boolean;
  profileMethod: string;
  profileReason: string;
  error: string | null;
}

export interface CardMismatch {
  zone: "tableau" | "freecell" | "foundation";
  column?: number;
  row?: number;
  slot?: number;
  suit?: string;
  rank?: number;
  expected: string;
  predicted: string | null;
}

export interface RecognitionEntryScore {
  id: string;
  image: string;
  groundTruthStatus: "complete" | "incomplete";
  error: string | null;
  exactBoard: boolean;
  cardAccuracy: number;
  correctlyPlacedCards: number;
  comparedCards: number;
  rankAccuracy: number;
  correctlyRankedCards: number;
  rankComparisons: number;
  suitAccuracy: number;
  correctlySuitedCards: number;
  suitComparisons: number;
  tableauCountsExact: boolean;
  tableauCountMae: number;
  profileCorrect: boolean;
  expectedProfileId: string;
  detectedProfileId: string;
  confidence: number;
  warnings: string[];
  runtimeMs: number;
  completeRecognition: boolean;
  usedOpeningLayout: boolean;
  rankConfusion: number[][];
  suitConfusion: number[][];
  cardMismatches: CardMismatch[];
}

export interface RecognitionBenchmarkAggregate {
  entries: number;
  completeGroundTruthEntries: number;
  exactBoards: number;
  exactBoardRate: number;
  cardAccuracy: number;
  rankAccuracy: number;
  suitAccuracy: number;
  tableauCountsExactRate: number;
  tableauCountMeanAbsoluteError: number;
  profileAccuracy: number;
  completeRecognitionRate: number;
  warningEntries: number;
  warnings: number;
  averageConfidence: number;
  meanRuntimeMs: number;
  medianRuntimeMs: number;
  p95RuntimeMs: number;
  rankConfusion: number[][];
  suitConfusion: number[][];
}

export interface RecognitionBenchmarkReport {
  reportSchemaVersion: "freecell-recognition-baseline/v2";
  corpusSchemaVersion: string;
  generatedAt: string;
  environment: {
    userAgent: string;
    browser: string;
  };
  aggregate: RecognitionBenchmarkAggregate;
  profiles: Array<{
    profileId: RecognitionCorpusProfileId;
    label: string;
    aggregate: RecognitionBenchmarkAggregate;
  }>;
  entries: Array<{
    groundTruth: RecognitionCorpusEntry;
    observation: RecognitionObservation;
    score: RecognitionEntryScore;
  }>;
}

function cardsToFoundationArrays(counts: readonly number[]): Card[][] {
  return SUITS.map((_, suit) =>
    Array.from(
      { length: counts[suit] ?? 0 },
      (_, rank): Card => suit * 13 + rank,
    ),
  );
}

export function observationFromRecognitionResult(
  result: ImageRecognitionResult,
  runtimeMs: number,
): RecognitionObservation {
  const position: {
    columns: Card[][];
    freeCells: Array<Card | null>;
    foundations: Card[][];
  } = result.snapshot
    ? {
        columns: result.snapshot.columns,
        freeCells: result.snapshot.freeCells,
        foundations: cardsToFoundationArrays(result.snapshot.foundations),
      }
    : {
        columns: result.reviewPosition.columns,
        freeCells: result.reviewPosition.freeCells,
        foundations: result.reviewPosition.foundations,
      };
  return {
    columns: position.columns.map((column) => column.map(cardCode)),
    freeCells: position.freeCells.map((card) =>
      card === null ? null : cardCode(card),
    ),
    foundations: position.foundations.map((foundation) =>
      foundation.map(cardCode),
    ),
    tableauCounts: [...result.tableauCounts],
    profileId: result.sourceProfile.profile.id,
    confidence: result.confidence,
    warnings: [...result.warnings],
    runtimeMs,
    complete: !result.isPartial,
    usedOpeningLayout: result.usedOpeningLayout,
    profileMethod: result.sourceProfile.method,
    profileReason: result.sourceProfile.reason,
    error: null,
  };
}

export function failedRecognitionObservation(
  error: string,
  runtimeMs: number,
): RecognitionObservation {
  return {
    columns: Array.from({ length: 8 }, () => []),
    freeCells: [null, null, null, null],
    foundations: [[], [], [], []],
    tableauCounts: Array.from({ length: 8 }, () => 0),
    profileId: "unknown",
    confidence: 0,
    warnings: [error],
    runtimeMs,
    complete: false,
    usedOpeningLayout: false,
    profileMethod: "fallback",
    profileReason: "The image could not be matched to a source profile.",
    error,
  };
}

const PROFILE_LABELS: Record<RecognitionCorpusProfileId, string> = {
  "microsoft-solitaire-desktop": "Microsoft Solitaire desktop",
  "microsoft-solitaire-ios-portrait": "Microsoft Solitaire iOS portrait",
  "microsoft-solitaire-ios-landscape": "Microsoft Solitaire iOS landscape",
  solitaired: "Solitaired",
  "freecell-game": "Freecell.game",
  generic: "Generic / no profile",
};

const PROFILE_ORDER = Object.keys(
  PROFILE_LABELS,
) as RecognitionCorpusProfileId[];

export function aggregateRecognitionByProfile(
  entries: ReadonlyArray<{
    groundTruth: RecognitionCorpusEntry;
    score: RecognitionEntryScore;
  }>,
): RecognitionBenchmarkReport["profiles"] {
  return PROFILE_ORDER.flatMap((profileId) => {
    const matching = entries.filter(
      (entry) => entry.groundTruth.expected.profileId === profileId,
    );
    return matching.length === 0
      ? []
      : [
          {
            profileId,
            label: PROFILE_LABELS[profileId],
            aggregate: aggregateRecognitionScores(
              matching.map((entry) => entry.score),
            ),
          },
        ];
  });
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function emptyMatrix(rows: number, columns: number): number[][] {
  return Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => 0),
  );
}

function expectedPositionCards(entry: RecognitionCorpusEntry): {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: Card[][];
} {
  const snapshot = positionSnapshotFromCorpusEntry(entry);
  return {
    columns: snapshot.columns,
    freeCells: snapshot.freeCells,
    foundations: entry.expected.position.foundations.map((foundation) =>
      foundation.map(parseCard),
    ),
  };
}

function parsePredicted(token: string | null): Card | null {
  if (token === null) {
    return null;
  }
  try {
    return parseCard(token);
  } catch {
    return null;
  }
}

export function scoreRecognitionEntry(
  entry: RecognitionCorpusEntry,
  observation: RecognitionObservation,
): RecognitionEntryScore {
  const expected = expectedPositionCards(entry);
  const rankConfusion = emptyMatrix(RANK_LABELS.length, RANK_LABELS.length);
  const suitConfusion = emptyMatrix(SUITS.length, SUITS.length);
  let comparedCards = 0;
  let correctlyPlacedCards = 0;
  let rankComparisons = 0;
  let correctlyRankedCards = 0;
  let suitComparisons = 0;
  let correctlySuitedCards = 0;
  const cardMismatches: CardMismatch[] = [];

  const compare = (
    expectedCard: Card,
    predictedToken: string | null,
    location: Omit<CardMismatch, "expected" | "predicted">,
  ): void => {
    comparedCards += 1;
    const predictedCard = parsePredicted(predictedToken);
    if (predictedCard === expectedCard) {
      correctlyPlacedCards += 1;
    } else if (cardMismatches.length < 30) {
      cardMismatches.push({
        ...location,
        expected: cardCode(expectedCard),
        predicted: predictedToken,
      });
    }
    if (predictedCard === null) {
      return;
    }
    rankComparisons += 1;
    suitComparisons += 1;
    if (rankOf(predictedCard) === rankOf(expectedCard)) {
      correctlyRankedCards += 1;
    }
    if (suitOf(predictedCard) === suitOf(expectedCard)) {
      correctlySuitedCards += 1;
    }
    rankConfusion[rankOf(expectedCard)][rankOf(predictedCard)] += 1;
    suitConfusion[suitOf(expectedCard)][suitOf(predictedCard)] += 1;
  };

  expected.columns.forEach((column, columnIndex) => {
    column.forEach((card, rowIndex) => {
      compare(
        card,
        observation.columns[columnIndex]?.[rowIndex] ?? null,
        { zone: "tableau", column: columnIndex, row: rowIndex },
      );
    });
  });
  expected.freeCells.forEach((card, slotIndex) => {
    if (card !== null) {
      compare(card, observation.freeCells[slotIndex] ?? null, {
        zone: "freecell",
        slot: slotIndex,
      });
    }
  });
  expected.foundations.forEach((foundation, suit) => {
    foundation.forEach((card, rank) => {
      compare(card, observation.foundations[suit]?.[rank] ?? null, {
        zone: "foundation",
        suit: SUITS[suit],
        rank,
      });
    });
  });

  const expectedCounts = entry.expected.tableauCounts;
  const predictedCounts = observation.tableauCounts;
  const countDifferences = expectedCounts.map((count, index) =>
    Math.abs(count - (predictedCounts[index] ?? 0)),
  );
  const exactBoard =
    entry.completeness === "complete" &&
    comparedCards === CARD_COUNT &&
    correctlyPlacedCards === CARD_COUNT;

  return {
    id: entry.id,
    image: entry.image,
    groundTruthStatus: entry.completeness,
    error: observation.error,
    exactBoard,
    cardAccuracy: ratio(correctlyPlacedCards, comparedCards),
    correctlyPlacedCards,
    comparedCards,
    rankAccuracy: ratio(correctlyRankedCards, rankComparisons),
    correctlyRankedCards,
    rankComparisons,
    suitAccuracy: ratio(correctlySuitedCards, suitComparisons),
    correctlySuitedCards,
    suitComparisons,
    tableauCountsExact: expectedCounts.every(
      (count, index) => count === (predictedCounts[index] ?? 0),
    ),
    tableauCountMae: ratio(
      countDifferences.reduce((sum, difference) => sum + difference, 0),
      expectedCounts.length,
    ),
    profileCorrect:
      observation.profileId === entry.expected.profileId,
    expectedProfileId: entry.expected.profileId,
    detectedProfileId: observation.profileId,
    confidence: observation.confidence,
    warnings: [...observation.warnings],
    runtimeMs: observation.runtimeMs,
    completeRecognition: observation.complete,
    usedOpeningLayout: observation.usedOpeningLayout,
    rankConfusion,
    suitConfusion,
    cardMismatches,
  };
}

function average(values: readonly number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: readonly number[], percentileValue: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(percentileValue * sorted.length) - 1),
  );
  return sorted[index];
}

function addMatrix(target: number[][], source: number[][]): void {
  source.forEach((row, rowIndex) => {
    row.forEach((value, columnIndex) => {
      target[rowIndex][columnIndex] += value;
    });
  });
}

export function aggregateRecognitionScores(
  scores: readonly RecognitionEntryScore[],
): RecognitionBenchmarkAggregate {
  const completeScores = scores.filter(
    (score) => score.groundTruthStatus === "complete",
  );
  const scored = completeScores.length > 0 ? completeScores : [...scores];
  const rankConfusion = emptyMatrix(RANK_LABELS.length, RANK_LABELS.length);
  const suitConfusion = emptyMatrix(SUITS.length, SUITS.length);
  scored.forEach((score) => {
    addMatrix(rankConfusion, score.rankConfusion);
    addMatrix(suitConfusion, score.suitConfusion);
  });
  const runtimes = scored.map((score) => score.runtimeMs);
  return {
    entries: scores.length,
    completeGroundTruthEntries: completeScores.length,
    exactBoards: scored.filter((score) => score.exactBoard).length,
    exactBoardRate: ratio(
      scored.filter((score) => score.exactBoard).length,
      scored.length,
    ),
    cardAccuracy: average(scored.map((score) => score.cardAccuracy)),
    rankAccuracy: average(scored.map((score) => score.rankAccuracy)),
    suitAccuracy: average(scored.map((score) => score.suitAccuracy)),
    tableauCountsExactRate: ratio(
      scored.filter((score) => score.tableauCountsExact).length,
      scored.length,
    ),
    tableauCountMeanAbsoluteError: average(
      scored.map((score) => score.tableauCountMae),
    ),
    profileAccuracy: ratio(
      scored.filter((score) => score.profileCorrect).length,
      scored.length,
    ),
    completeRecognitionRate: ratio(
      scored.filter((score) => score.completeRecognition).length,
      scored.length,
    ),
    warningEntries: scored.filter((score) => score.warnings.length > 0).length,
    warnings: scored.reduce(
      (sum, score) => sum + score.warnings.length,
      0,
    ),
    averageConfidence: average(scored.map((score) => score.confidence)),
    meanRuntimeMs: average(runtimes),
    medianRuntimeMs: percentile(runtimes, 0.5),
    p95RuntimeMs: percentile(runtimes, 0.95),
    rankConfusion,
    suitConfusion,
  };
}

export function buildRecognitionBenchmarkReport(
  corpus: RecognitionCorpus,
  results: ReadonlyArray<{
    groundTruth: RecognitionCorpusEntry;
    observation: RecognitionObservation;
  }>,
  environment: RecognitionBenchmarkReport["environment"],
  generatedAt = new Date().toISOString(),
): RecognitionBenchmarkReport {
  const entries = results.map(({ groundTruth, observation }) => ({
    groundTruth,
    observation,
    score: scoreRecognitionEntry(groundTruth, observation),
  }));
  return {
    reportSchemaVersion: "freecell-recognition-baseline/v2",
    corpusSchemaVersion: corpus.schemaVersion,
    generatedAt,
    environment,
    aggregate: aggregateRecognitionScores(entries.map((entry) => entry.score)),
    profiles: aggregateRecognitionByProfile(entries),
    entries,
  };
}
