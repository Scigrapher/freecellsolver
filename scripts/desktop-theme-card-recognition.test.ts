import {
  existsSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import type { RgbaImage } from "../src/recognition/board-geometry";
import { recognizeScreenshot } from "../src/recognition/recognize-screenshot";
import { parseCard } from "../src/solver/cards";

interface Sidecar {
  tableauCounts: number[];
  gameState: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  };
}

const desktopDirectory = join(
  "test-content",
  "Microsoft Solitaire and Casual Games",
);
const negativeDirectory = join("test-content", "misc");

function imageFiles(directory: string): string[] {
  return (
    readdirSync(directory, {
      recursive: true,
      withFileTypes: true,
    }) as Array<{
      name: string;
      parentPath: string;
      isFile: () => boolean;
    }>
  )
    .filter((entry) => entry.isFile() && /\.(jpe?g|png)$/i.test(entry.name))
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(directory.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();
}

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

function sidecarFor(imagePath: string): Sidecar {
  return JSON.parse(
    readFileSync(`${imagePath}.json`, "utf8"),
  ) as Sidecar;
}

const labeledDesktopImages = imageFiles(desktopDirectory).filter((name) =>
  existsSync(join(desktopDirectory, `${name}.json`)),
);
const negativeImages = imageFiles(negativeDirectory);

describe("desktop Microsoft Solitaire card-face regression", () => {
  it.each(labeledDesktopImages)(
    "keeps every labeled card placement exact in %s",
    (name) => {
      const imagePath = join(desktopDirectory, name);
      const sidecar = sidecarFor(imagePath);
      const result = recognizeScreenshot(decodeImage(imagePath));

      expect(result.boardProfile.id).toBe(
        "microsoft-solitaire-desktop",
      );
      expect(result.tableauCounts).toEqual(sidecar.tableauCounts);
      expect(result.recognizedCards).toBe(52);
      expect(result.snapshot?.columns).toEqual(
        sidecar.gameState.tableaus.map((column) =>
          column.map(parseCard),
        ),
      );
      expect(result.snapshot?.freeCells).toEqual(
        sidecar.gameState.freeCells.map((card) =>
          card === null ? null : parseCard(card),
        ),
      );
      expect(result.snapshot?.foundations).toEqual(
        sidecar.gameState.foundations.map(
          (foundation) => foundation.length,
        ),
      );
    },
    120_000,
  );

  it.each(negativeImages)(
    "keeps the non-Microsoft negative %s rejected",
    (name) => {
      expect(() =>
        recognizeScreenshot(
          decodeImage(join(negativeDirectory, name)),
        ),
      ).toThrow();
    },
    120_000,
  );
});
