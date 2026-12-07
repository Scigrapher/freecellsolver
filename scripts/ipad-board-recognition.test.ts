import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import type { RgbaImage } from "../src/recognition/board-geometry";
import { CARD_FACE_PROFILE_SUMMARIES } from "../src/recognition/card-face-profiles";
import { recognizeScreenshot } from "../src/recognition/recognize-screenshot";

interface IpadBoardSample {
  image: string;
  orientation: "portrait" | "landscape";
  profileId?: string;
}

const directory = join("test-content", "Microsoft Solitaire iPad");

const samples: IpadBoardSample[] = [
  { image: "IMG_0008.PNG", orientation: "portrait" },
  { image: "IMG_0009.PNG", orientation: "landscape" },
  { image: "IMG_0010.PNG", orientation: "portrait" },
  { image: "IMG_0011.PNG", orientation: "landscape" },
  { image: "IMG_0012.PNG", orientation: "portrait" },
  {
    image: "IMG_0013.PNG",
    orientation: "portrait",
    profileId: "ms-daily-challenge",
  },
  {
    image: "IMG_0014.PNG",
    orientation: "landscape",
    profileId: "ms-daily-challenge",
  },
  {
    image: "IMG_0015.PNG",
    orientation: "landscape",
    profileId: "ms-daily-challenge",
  },
  {
    image: "IMG_0016.PNG",
    orientation: "portrait",
    profileId: "ms-dark",
  },
  {
    image: "IMG_0017.PNG",
    orientation: "landscape",
    profileId: "ms-fable",
  },
  {
    image: "IMG_0018.PNG",
    orientation: "portrait",
    profileId: "ms-sea-of-thieves",
  },
  {
    image: "IMG_0019.PNG",
    orientation: "portrait",
    profileId: "ms-autumn",
  },
  {
    image: "IMG_0020.PNG",
    orientation: "landscape",
    profileId: "ms-autumn",
  },
];

function decodePng(path: string): RgbaImage {
  const image = PNG.sync.read(readFileSync(path));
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

describe("Microsoft Solitaire iPad board recognition", () => {
  it.each(samples)(
    "recognizes the $orientation $image board",
    ({ image, orientation, profileId }) => {
      const result = recognizeScreenshot(decodePng(join(directory, image)));

      expect(result.boardProfile).toEqual({
        id: "microsoft-solitaire-mobile",
        orientation,
      });
      expect(result.cardFaceProfile.id).toMatch(/^ms-/);
      const selectedProfile = CARD_FACE_PROFILE_SUMMARIES.find(
        ({ id }) => id === result.cardFaceProfile.id,
      );
      expect(selectedProfile).toBeDefined();
      expect(selectedProfile!.size ?? "large").toBe("large");
      if (profileId) {
        expect(result.cardFaceProfile.id).toBe(profileId);
      }

      expect(result.snapshot).not.toBeNull();
      expect(result.snapshot!.columns).toHaveLength(8);
      expect(result.snapshot!.freeCells).toHaveLength(4);
      expect(result.snapshot!.foundations).toHaveLength(4);
      const recognizedCardCount =
        result.snapshot!.columns.reduce(
          (total, column) => total + column.length,
          0,
        ) +
        result.snapshot!.freeCells.filter((card) => card !== null).length +
        result.snapshot!.foundations.reduce(
          (total, count) => total + count,
          0,
        );
      const cards = [
        ...result.snapshot!.columns.flat(),
        ...result.snapshot!.freeCells.filter(
          (card): card is number => card !== null,
        ),
      ];
      const foundationCards = result.snapshot!.foundations.flatMap(
        (count, suit) =>
          Array.from({ length: count }, (_, rank) => suit * 13 + rank),
      );
      expect(recognizedCardCount).toBe(52);
      expect(new Set([...cards, ...foundationCards]).size).toBe(52);
      expect(result.recognizedCards).toBe(52);
      expect(result.unknownCards).toEqual([]);
    },
    240_000,
  );
});
