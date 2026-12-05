import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import {
  CARD_COUNT,
  cardCode,
  parseCard,
  sortedDeck,
  type Card,
} from "../src/solver/cards";
import {
  recognizeScreenshot,
  type ScreenshotRecognition,
} from "../src/recognition/recognize-screenshot";
import type { ReferenceCard } from "../src/recognition/card-matcher";
import type { RgbaImage } from "../src/recognition/board-geometry";

interface Sidecar {
  imageWidth: number;
  imageHeight: number;
  completeness: "complete" | "incomplete";
  tableauCounts: number[];
  gameState: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
    metadata: {
      dealNumber?: number | null;
    };
  };
}

interface EntryResult {
  image: string;
  detected: boolean;
  error: string | null;
  confidence: number;
  gameConfidence: number;
  tableauCounts: number[];
  expectedTableauCounts: number[] | null;
  tableauCountsExact: boolean | null;
  correctlyPlacedCards: number | null;
  comparedCards: number | null;
  cardAccuracy: number | null;
  unknownCards: string[];
  runtimeMs: number;
  warnings: string[];
  mismatches: string[];
}

function decodeImage(path: string): RgbaImage {
  const bytes = readFileSync(path);
  if (extname(path).toLowerCase() === ".png") {
    const png = PNG.sync.read(bytes);
    return {
      data: new Uint8ClampedArray(
        png.data.buffer,
        png.data.byteOffset,
        png.data.byteLength,
      ),
      width: png.width,
      height: png.height,
    };
  }
  const image = jpeg.decode(bytes, { useTArray: true });
  return {
    data: new Uint8ClampedArray(
      image.data.buffer,
      image.data.byteOffset,
      image.data.byteLength,
    ),
    width: image.width,
    height: image.height,
  };
}

function loadReferences(directory: string): ReferenceCard[] {
  return sortedDeck().map((card) => {
    const token = cardCode(card);
    const image = decodeImage(join(directory, `${token}.png`));
    return {
      card,
      data: image.data,
      width: image.width,
      height: image.height,
    };
  });
}

function expectedPosition(sidecar: Sidecar): {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: Card[][];
} {
  return {
    columns: sidecar.gameState.tableaus.map((column) => column.map(parseCard)),
    freeCells: sidecar.gameState.freeCells.map((token) =>
      token === null ? null : parseCard(token),
    ),
    foundations: sidecar.gameState.foundations.map((foundation) =>
      foundation.map(parseCard),
    ),
  };
}

function scoreRecognition(
  result: ScreenshotRecognition,
  sidecar: Sidecar,
): {
  correctlyPlacedCards: number;
  comparedCards: number;
  cardAccuracy: number;
  mismatches: string[];
} {
  const expected = expectedPosition(sidecar);
  let correctlyPlacedCards = 0;
  let comparedCards = 0;
  const mismatches: string[] = [];
  const compare = (expectedCard: Card, actual: Card | null | undefined) => {
    comparedCards += 1;
    if (actual === expectedCard) {
      correctlyPlacedCards += 1;
    } else if (mismatches.length < 20) {
      mismatches.push(
        `${cardCode(expectedCard)} -> ${
          actual === null || actual === undefined ? "missing" : cardCode(actual)
        }`,
      );
    }
  };
  expected.columns.forEach((column, columnIndex) => {
    column.forEach((card, rowIndex) => {
      compare(card, result.snapshot?.columns[columnIndex]?.[rowIndex]);
    });
  });
  expected.freeCells.forEach((card, slot) => {
    if (card !== null) {
      compare(card, result.snapshot?.freeCells[slot]);
    }
  });
  expected.foundations.forEach((foundation, suit) => {
    const count = result.snapshot?.foundations[suit] ?? 0;
    foundation.forEach((card, rank) => {
      compare(card, rank < count ? suit * 13 + rank : undefined);
    });
  });
  return {
    correctlyPlacedCards,
    comparedCards,
    cardAccuracy:
      comparedCards === 0 ? 0 : correctlyPlacedCards / comparedCards,
    mismatches,
  };
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

const imageDirectory =
  "test-content/Microsoft Solitaire and Casual Games";
const cardDirectory = "test-content/MS Solitaire classic cards";
const references = loadReferences(cardDirectory);
const images = readdirSync(imageDirectory)
  .filter((name) => /\.(jpe?g|png)$/i.test(name))
  .sort();
const entries: EntryResult[] = [];

for (const imageName of images) {
  const imagePath = join(imageDirectory, imageName);
  const sidecarPath = `${imagePath}.json`;
  let sidecar: Sidecar | null = null;
  try {
    sidecar = JSON.parse(readFileSync(sidecarPath, "utf8")) as Sidecar;
  } catch {
    sidecar = null;
  }
  const image = decodeImage(imagePath);
  const started = performance.now();
  try {
    const result = recognizeScreenshot(image, references);
    const grading = sidecar ? scoreRecognition(result, sidecar) : null;
    entries.push({
      image: imageName,
      detected: true,
      error: null,
      confidence: result.confidence,
      gameConfidence: result.gameConfidence,
      tableauCounts: [...result.tableauCounts],
      expectedTableauCounts: sidecar
        ? [...sidecar.tableauCounts]
        : null,
      tableauCountsExact: sidecar
        ? result.tableauCounts.every(
            (count, index) => count === sidecar!.tableauCounts[index],
          )
        : null,
      correctlyPlacedCards: grading?.correctlyPlacedCards ?? null,
      comparedCards: grading?.comparedCards ?? null,
      cardAccuracy: grading?.cardAccuracy ?? null,
      unknownCards: result.unknownCards.map(cardCode),
      runtimeMs: performance.now() - started,
      warnings: result.warnings,
      mismatches: grading?.mismatches ?? [],
    });
    process.stdout.write(
      `${imageName}: detected, game ${percent(result.gameConfidence)} (strip ${percent(
        result.metrics.meanStripScore,
      )}, strong ${percent(result.metrics.strongCardFraction)}), confidence ${percent(
        result.confidence,
      )}, counts ${result.tableauCounts.join(
        ",",
      )}, cards ${
        grading
          ? `${grading.correctlyPlacedCards}/${grading.comparedCards} (${percent(
              grading.cardAccuracy,
            )})`
          : "unlabeled"
      }\n`,
    );
    if (grading?.mismatches.length) {
      process.stdout.write(`  mismatches: ${grading.mismatches.join(", ")}\n`);
    }
  } catch (error) {
    entries.push({
      image: imageName,
      detected: false,
      error: error instanceof Error ? error.message : String(error),
      confidence: 0,
      gameConfidence: 0,
      tableauCounts: [],
      expectedTableauCounts: sidecar
        ? [...sidecar.tableauCounts]
        : null,
      tableauCountsExact: false,
      correctlyPlacedCards: null,
      comparedCards: null,
      cardAccuracy: null,
      unknownCards: [],
      runtimeMs: performance.now() - started,
      warnings: [],
      mismatches: [],
    });
    process.stdout.write(
      `${imageName}: not detected: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
}

const negativeDirectory = "test-content/misc";
const negativeEntries = readdirSync(negativeDirectory)
  .filter((name) => /\.(jpe?g|png)$/i.test(name))
  .sort()
  .map((imageName) => {
    const image = decodeImage(join(negativeDirectory, imageName));
    const started = performance.now();
    try {
      const result = recognizeScreenshot(image, references);
      process.stdout.write(
        `${imageName}: false positive (game ${percent(
          result.gameConfidence,
        )}, strip ${percent(result.metrics.meanStripScore)}, strong ${percent(
          result.metrics.strongCardFraction,
        )}, confidence ${percent(result.confidence)}).\n`,
      );
      return {
        image: imageName,
        detected: true,
        confidence: result.confidence,
        runtimeMs: performance.now() - started,
      };
    } catch (error) {
      process.stdout.write(
        `${imageName}: rejected (${error instanceof Error ? error.message : String(error)}).\n`,
      );
      return {
        image: imageName,
        detected: false,
        confidence: 0,
        runtimeMs: performance.now() - started,
      };
    }
  });

const labeled = entries.filter((entry) => entry.comparedCards !== null);
const exactBoards = labeled.filter(
  (entry) =>
    entry.tableauCountsExact &&
    entry.correctlyPlacedCards === CARD_COUNT &&
    entry.comparedCards === CARD_COUNT,
);
const placed = labeled.reduce(
  (total, entry) => total + (entry.correctlyPlacedCards ?? 0),
  0,
);
const compared = labeled.reduce(
  (total, entry) => total + (entry.comparedCards ?? 0),
  0,
);
const summary = {
  screenshotDetectionRate: entries.filter((entry) => entry.detected).length /
    entries.length,
  labeledExactBoardRate: exactBoards.length / Math.max(1, labeled.length),
  labeledCardAccuracy: placed / Math.max(1, compared),
  labeledEveryCardCorrect: exactBoards.length === labeled.length,
  nonMicrosoftFalsePositiveRate:
    negativeEntries.filter((entry) => entry.detected).length /
    Math.max(1, negativeEntries.length),
  negativeEntries,
  entries,
};
process.stdout.write(
  `\nDetection ${percent(summary.screenshotDetectionRate)}, exact boards ${percent(
    summary.labeledExactBoardRate,
  )}, card accuracy ${percent(summary.labeledCardAccuracy)}, non-Microsoft false positives ${percent(
    summary.nonMicrosoftFalsePositiveRate,
  )}.\n`,
);
mkdirSync("coverage", { recursive: true });
writeFileSync(
  "coverage/recognition-v2.json",
  `${JSON.stringify(summary, null, 2)}\n`,
);
