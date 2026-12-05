import { readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { cardCode, sortedDeck } from "../src/solver/cards";
import type { ReferenceCard } from "../src/recognition/card-matcher";
import type { RgbaImage } from "../src/recognition/board-geometry";
import { recognizeScreenshot } from "../src/recognition/recognize-screenshot";

function decodeImage(path: string): RgbaImage {
  const bytes = readFileSync(path);
  if (path.endsWith(".png")) {
    const image = PNG.sync.read(bytes);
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

describe("screenshot review regression", () => {
  it(
    "keeps a compressed 12-card column in the review layout",
    () => {
      const references: ReferenceCard[] = sortedDeck().map((card) => {
        const token = cardCode(card);
        const image = decodeImage(
          join("test-content", "MS Solitaire classic cards", `${token}.png`),
        );
        return { card, ...image };
      });
      const image = decodeImage(
        join(
          "test-content",
          "Microsoft Solitaire and Casual Games",
          "Screenshot 2026-12-03 223823.jpg",
        ),
      );

      const result = recognizeScreenshot(image, references);

      expect(result.tableauCounts).toEqual([12, 3, 6, 7, 8, 0, 8, 2]);
      expect(result.snapshot).not.toBeNull();
      expect(
        result.reviewPosition.columns.map((column) => column.length),
      ).toEqual([12, 3, 6, 7, 8, 0, 8, 2]);
      expect(
        result.reviewPosition.columns.flat().length +
          result.reviewPosition.freeCells.filter(
            (card) => card !== null,
          ).length,
      ).toBe(48);
      expect(
        result.reviewPosition.foundations.flat().length,
      ).toBe(4);
    },
    30_000,
  );
});
