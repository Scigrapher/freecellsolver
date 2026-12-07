import { readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import type { RgbaImage } from "../src/recognition/board-geometry";
import {
  recognizeScreenshot,
  type ScreenshotRecognition,
} from "../src/recognition/recognize-screenshot";
import { parseCard } from "../src/solver/cards";

interface MobileBoardSample {
  image: string;
  orientation: "portrait" | "landscape";
  profileId: string;
  tableauCounts: number[];
}

interface Sidecar {
  imageWidth: number;
  imageHeight: number;
  tableauCounts: number[];
  gameState: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  };
}

const directory = join("test-content", "Microsoft Solitaire iOS");

const samples: MobileBoardSample[] = [
  {
    image: "image001.jpg",
    orientation: "portrait",
    profileId: "ms-uwp-small-classic",
    tableauCounts: [7, 7, 7, 7, 6, 6, 6, 6],
  },
  {
    image: "image002.jpg",
    orientation: "landscape",
    profileId: "ms-uwp-small-classic",
    tableauCounts: [7, 7, 7, 7, 6, 6, 6, 6],
  },
  {
    image: "image003.jpg",
    orientation: "portrait",
    profileId: "ms-uwp-small-classic",
    tableauCounts: [5, 8, 7, 7, 0, 6, 10, 2],
  },
  {
    image: "image004.jpg",
    orientation: "landscape",
    profileId: "ms-uwp-small-classic",
    tableauCounts: [5, 8, 7, 7, 0, 6, 10, 2],
  },
  {
    image: join("non-basic", "image005.jpg"),
    orientation: "portrait",
    profileId: "ms-uwp-small-dark",
    tableauCounts: [5, 8, 7, 7, 0, 6, 10, 2],
  },
  {
    image: join("non-basic", "image006.jpg"),
    orientation: "landscape",
    profileId: "ms-uwp-small-dark",
    tableauCounts: [5, 8, 7, 7, 0, 6, 10, 2],
  },
];

function decodeImage(path: string): RgbaImage {
  const image = jpeg.decode(readFileSync(path), { useTArray: true });
  return {
    width: image.width,
    height: image.height,
    data: new Uint8ClampedArray(
      image.data.buffer,
      image.data.byteOffset,
      image.data.byteLength,
    ),
  };
}

function sidecarFor(name: string): Sidecar {
  return JSON.parse(
    readFileSync(join(directory, `${name}.json`), "utf8"),
  ) as Sidecar;
}

function expectedTopCardSlots(sidecar: Sidecar): number[] {
  const freeCells = sidecar.gameState.freeCells.flatMap((card, slot) =>
    card === null ? [] : [slot],
  );
  const foundations = sidecar.gameState.foundations.flatMap(
    (cards, foundation) =>
      cards.length > 0 ? [4 + foundation] : [],
  );
  return [...freeCells, ...foundations].sort((left, right) => left - right);
}

function expectSnapshotToMatch(
  result: ScreenshotRecognition,
  sidecar: Sidecar,
): void {
  expect(result.snapshot?.columns).toEqual(
    sidecar.gameState.tableaus.map((column) => column.map(parseCard)),
  );
  expect(result.snapshot?.freeCells).toEqual(
    sidecar.gameState.freeCells.map((card) =>
      card === null ? null : parseCard(card),
    ),
  );
  expect(result.snapshot?.foundations).toEqual(
    sidecar.gameState.foundations.map((foundation) => foundation.length),
  );
}

describe("Microsoft Solitaire mobile board recognition", () => {
  it.each(samples)(
    "recognizes the $orientation board in $image",
    (
      {
        image: name,
        orientation,
        profileId,
        tableauCounts,
      },
    ) => {
      const sidecar = sidecarFor(name);
      const result = recognizeScreenshot(
        decodeImage(join(directory, name)),
      );

      expect(sidecar.tableauCounts).toEqual(tableauCounts);
      expect(result.boardProfile).toEqual({
        id: "microsoft-solitaire-mobile",
        orientation,
      });
      expect(result.cardFaceProfile.id).toBe(profileId);
      expect(result.tableauCounts).toEqual(sidecar.tableauCounts);
      expect(result.geometry.cardWidth).toBeGreaterThan(0);
      expect(result.geometry.cardHeight).toBeGreaterThan(
        result.geometry.cardWidth,
      );
      expect(result.geometry.columns).toHaveLength(8);
      expect(result.geometry.topSlots).toHaveLength(8);
      expect(
        result.geometry.topCards
          .map((card) => card.slot)
          .sort((left, right) => left - right),
      ).toEqual(expectedTopCardSlots(sidecar));
      expect(result.recognizedCards).toBe(52);
      expect(result.unknownCards).toEqual([]);
      expectSnapshotToMatch(result, sidecar);
    },
    120_000,
  );
});
