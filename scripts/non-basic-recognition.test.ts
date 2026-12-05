import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  detectBoardGeometry,
  type RgbaImage,
} from "../src/recognition/board-geometry";
import {
  resolveCardFaceProfiles,
} from "../src/recognition/card-face-profiles";
import {
  recognizeScreenshot,
  type ScreenshotRecognition,
} from "../src/recognition/recognize-screenshot";
import { parseCard } from "../src/solver/cards";

interface Sidecar {
  tableauCounts: number[];
  gameState: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  };
}

const directory = join(
  "test-content",
  "Microsoft Solitaire and Casual Games",
  "non-basic",
);
const windows50Images = [
  join("Card faces", "Screenshot 2026-11-30 205520.jpg"),
  join("Card faces", "Screenshot 2026-11-30 223408.jpg"),
] as const;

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

const images = (readdirSync(directory, { recursive: true }) as string[])
  .filter((name) => /\.(jpe?g|png)$/i.test(name))
  .filter((name) => existsSync(join(directory, `${name}.json`)))
  .sort();

describe("non-basic Microsoft Solitaire recognition", () => {
  it.each(images)("detects the tableau geometry in %s", (name) => {
    const image = decodeImage(join(directory, name));
    const geometry = detectBoardGeometry(image);
    expect(geometry).not.toBeNull();
    expect(geometry!.tableauCounts).toEqual(
      sidecarFor(name).tableauCounts,
    );
  });

  it(
    "recognizes the dark jumbodark screenshot without a phantom top-row card",
    () => {
      const name = join("Card faces", "image006.jpg");
      const sidecar = sidecarFor(name);
      const result = recognizeScreenshot(
        decodeImage(join(directory, name)),
        resolveCardFaceProfiles(),
      );
      expect(result.cardFaceProfile.id).toBe("ms-jumbo-dark");
      expect(result.tableauCounts).toEqual(sidecar.tableauCounts);
      expectSnapshotToMatch(result, sidecar);
    },
    60_000,
  );

  it.each(windows50Images)(
    "recognizes the Windows 50 card faces in %s without a theme override",
    (name) => {
      const sidecar = sidecarFor(name);
      const result = recognizeScreenshot(
        decodeImage(join(directory, name)),
        resolveCardFaceProfiles(),
      );
      expect(result.cardFaceProfile.id).toBe("ms-windows-50");
      expect(result.tableauCounts).toEqual(sidecar.tableauCounts);
      expectSnapshotToMatch(result, sidecar);
    },
    60_000,
  );
});