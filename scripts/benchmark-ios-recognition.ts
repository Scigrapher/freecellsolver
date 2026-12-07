import { readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import {
  CARD_COUNT,
  cardCode,
  parseCard,
  type Card,
} from "../src/solver/cards";
import type { RgbaImage } from "../src/recognition/board-geometry";
import {
  recognizeScreenshot,
  type ScreenshotRecognition,
} from "../src/recognition/recognize-screenshot";

interface Sidecar {
  tableauCounts: number[];
  gameState: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  };
}

interface BenchmarkSample {
  image: string;
  expectedProfileId: string;
  orientation: "portrait" | "landscape";
}

interface EntryResult {
  image: string;
  detected: boolean;
  error: string | null;
  boardProfile: string | null;
  profileId: string | null;
  profileExpected: boolean;
  tableauCounts: number[];
  expectedTableauCounts: number[];
  tableauCountsExact: boolean;
  correctlyPlacedCards: number;
  comparedCards: number;
  cardAccuracy: number;
  topCardSlots: number[];
  runtimeMs: number;
}

const directory = join("test-content", "Microsoft Solitaire iOS");
const samples: BenchmarkSample[] = [
  {
    image: "image001.jpg",
    expectedProfileId: "ms-uwp-small-classic",
    orientation: "portrait",
  },
  {
    image: "image002.jpg",
    expectedProfileId: "ms-uwp-small-classic",
    orientation: "landscape",
  },
  {
    image: "image003.jpg",
    expectedProfileId: "ms-uwp-small-classic",
    orientation: "portrait",
  },
  {
    image: "image004.jpg",
    expectedProfileId: "ms-uwp-small-classic",
    orientation: "landscape",
  },
  {
    image: join("non-basic", "image005.jpg"),
    expectedProfileId: "ms-uwp-small-dark",
    orientation: "portrait",
  },
  {
    image: join("non-basic", "image006.jpg"),
    expectedProfileId: "ms-uwp-small-dark",
    orientation: "landscape",
  },
];

function decodeImage(path: string): RgbaImage {
  const image = jpeg.decode(readFileSync(path), { useTArray: true });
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

function sidecarFor(name: string): Sidecar {
  return JSON.parse(
    readFileSync(join(directory, `${name}.json`), "utf8"),
  ) as Sidecar;
}

function scoreRecognition(
  result: ScreenshotRecognition,
  sidecar: Sidecar,
): {
  correctlyPlacedCards: number;
  comparedCards: number;
  cardAccuracy: number;
} {
  let correctlyPlacedCards = 0;
  let comparedCards = 0;
  const compare = (expected: Card, actual: Card | null | undefined) => {
    comparedCards += 1;
    if (actual === expected) {
      correctlyPlacedCards += 1;
    }
  };
  sidecar.gameState.tableaus.forEach((column, columnIndex) => {
    column.forEach((token, rowIndex) =>
      compare(
        parseCard(token),
        result.snapshot?.columns[columnIndex]?.[rowIndex],
      ),
    );
  });
  sidecar.gameState.freeCells.forEach((token, slot) => {
    if (token !== null) {
      compare(parseCard(token), result.snapshot?.freeCells[slot]);
    }
  });
  sidecar.gameState.foundations.forEach((foundation, suit) => {
    const count = result.snapshot?.foundations[suit] ?? 0;
    foundation.forEach((token, rank) =>
      compare(
        parseCard(token),
        rank < count ? suit * 13 + rank : undefined,
      ),
    );
  });
  return {
    correctlyPlacedCards,
    comparedCards,
    cardAccuracy:
      comparedCards === 0 ? 0 : correctlyPlacedCards / comparedCards,
  };
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

const entries: EntryResult[] = [];
for (const sample of samples) {
  const path = join(directory, sample.image);
  const sidecar = sidecarFor(sample.image);
  const started = performance.now();
  try {
    const result = recognizeScreenshot(decodeImage(path));
    const score = scoreRecognition(result, sidecar);
    const tableauCountsExact = result.tableauCounts.every(
      (count, index) => count === sidecar.tableauCounts[index],
    );
    const topCardSlots = result.geometry.topCards
      .map((card) => card.slot)
      .sort((left, right) => left - right);
    entries.push({
      image: sample.image.replaceAll("\\", "/"),
      detected: true,
      error: null,
      boardProfile:
        `${result.boardProfile.id}:${result.boardProfile.orientation}`,
      profileId: result.cardFaceProfile.id,
      profileExpected:
        result.cardFaceProfile.id === sample.expectedProfileId,
      tableauCounts: [...result.tableauCounts],
      expectedTableauCounts: [...sidecar.tableauCounts],
      tableauCountsExact,
      correctlyPlacedCards: score.correctlyPlacedCards,
      comparedCards: score.comparedCards,
      cardAccuracy: score.cardAccuracy,
      topCardSlots,
      runtimeMs: performance.now() - started,
    });
    process.stdout.write(
      `${sample.image.replaceAll("\\", "/")}: ${result.boardProfile.orientation}, ${result.cardFaceProfile.id}, counts ${result.tableauCounts.join(",")}${tableauCountsExact ? " exact" : ` (expected ${sidecar.tableauCounts.join(",")})`}, top slots [${topCardSlots.join(",")}], cards ${score.correctlyPlacedCards}/${score.comparedCards} (${percent(score.cardAccuracy)})\n`,
    );
  } catch (error) {
    entries.push({
      image: sample.image.replaceAll("\\", "/"),
      detected: false,
      error: error instanceof Error ? error.message : String(error),
      boardProfile: null,
      profileId: null,
      profileExpected: false,
      tableauCounts: [],
      expectedTableauCounts: [...sidecar.tableauCounts],
      tableauCountsExact: false,
      correctlyPlacedCards: 0,
      comparedCards: 0,
      cardAccuracy: 0,
      topCardSlots: [],
      runtimeMs: performance.now() - started,
    });
    process.stdout.write(
      `${sample.image.replaceAll("\\", "/")}: not detected: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
}

const detected = entries.filter((entry) => entry.detected);
const exactBoards = detected.filter(
  (entry) =>
    entry.tableauCountsExact &&
    entry.profileExpected &&
    entry.correctlyPlacedCards === CARD_COUNT &&
    entry.comparedCards === CARD_COUNT,
);
const comparedCards = detected.reduce(
  (total, entry) => total + entry.comparedCards,
  0,
);
const correctlyPlacedCards = detected.reduce(
  (total, entry) => total + entry.correctlyPlacedCards,
  0,
);
process.stdout.write(
  `\niOS detection ${percent(detected.length / entries.length)}, exact boards ${percent(exactBoards.length / entries.length)}, card accuracy ${percent(correctlyPlacedCards / Math.max(1, comparedCards))}.\n`,
);
if (exactBoards.length !== entries.length) {
  process.exitCode = 1;
}
