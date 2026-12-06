import { readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  detectBoardGeometry,
  type RgbaImage,
} from "../src/recognition/board-geometry";
import { resolveCardFaceProfiles } from "../src/recognition/card-face-profiles";
import { recognizeScreenshot } from "../src/recognition/recognize-screenshot";
import { cardCode } from "../src/solver/cards";

interface BackgroundSample {
  image: string;
  tableauCounts: number[];
  freeCells: Array<string | null>;
  foundations: number[];
}

const directory = join(
  "test-content",
  "Microsoft Solitaire and Casual Games",
  "non-basic",
  "backgrounds",
);

const samples: BackgroundSample[] = [
  {
    image: "Screenshot 2026-12-05 022240.jpg",
    tableauCounts: [5, 10, 7, 4, 7, 1, 5, 6],
    freeCells: [null, "4S", null, null],
    foundations: [2, 1, 2, 1],
  },
  {
    image: "Screenshot 2026-12-05 120924.jpg",
    tableauCounts: [7, 4, 6, 3, 2, 5, 4, 9],
    freeCells: [null, "5C", null, null],
    foundations: [2, 1, 4, 4],
  },
  {
    image: "Screenshot 2026-12-05 121333.jpg",
    tableauCounts: [9, 7, 8, 4, 2, 3, 3, 8],
    freeCells: [null, null, "9D", null],
    foundations: [2, 1, 3, 1],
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

describe("background-independent Microsoft Solitaire recognition", () => {
  it.each(samples)(
    "recognizes $image without treating the scenery as card geometry",
    ({ image: name, tableauCounts, freeCells, foundations }) => {
      const image = decodeImage(join(directory, name));
      const geometry = detectBoardGeometry(image);
      expect(geometry).not.toBeNull();
      expect(geometry!.observedColumns.length).toBeGreaterThanOrEqual(4);
      expect(geometry!.cardWidth).toBeGreaterThanOrEqual(215);
      expect(geometry!.cardWidth).toBeLessThanOrEqual(235);

      const result = recognizeScreenshot(image, resolveCardFaceProfiles());
      expect(result.snapshot).not.toBeNull();
      expect(result.unknownCards).toEqual([]);
      expect(result.tableauCounts).toEqual(tableauCounts);
      expect(
        result.snapshot!.freeCells.map((card) =>
          card === null ? null : cardCode(card),
        ),
      ).toEqual(freeCells);
      expect(result.snapshot!.foundations).toEqual(foundations);

      const visibleCardCount =
        result.tableauCounts.reduce((total, count) => total + count, 0) +
        result.snapshot!.freeCells.filter((card) => card !== null).length +
        result.snapshot!.foundations.reduce(
          (total, count) => total + count,
          0,
        );
      expect(visibleCardCount).toBe(52);
    },
    120_000,
  );
});
