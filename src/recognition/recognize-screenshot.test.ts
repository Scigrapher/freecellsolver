import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardFaceProfile } from "./card-face-profile";
import type { BoardGeometry } from "./board-geometry";

const mocks = vi.hoisted(() => ({
  detectBoardGeometry: vi.fn(),
  matchVisibleCardStrip: vi.fn(),
}));

vi.mock("./board-geometry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./board-geometry")>();
  return {
    ...actual,
    detectBoardGeometry: mocks.detectBoardGeometry,
  };
});

vi.mock("./card-matcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./card-matcher")>();
  return {
    ...actual,
    matchVisibleCardStrip: mocks.matchVisibleCardStrip,
  };
});

import {
  CARD_FACE_NOT_RECOGNIZED_MESSAGE,
  recognizeScreenshot,
} from "./recognize-screenshot";

const image = {
  data: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
};
const profile = {} as CardFaceProfile;

function detectedGeometry(): BoardGeometry {
  const rect = { x: 0, y: 0, width: 100, height: 140 };
  return {
    cardWidth: rect.width,
    cardHeight: rect.height,
    tableauTop: 180,
    topRowTop: 20,
    tableauPitch: 120,
    stackStep: 50,
    columnSteps: Array.from({ length: 8 }, () => 50),
    columns: Array.from({ length: 8 }, (_, column) => ({
      ...rect,
      x: column * 120,
      y: 180,
    })),
    topSlots: Array.from({ length: 8 }, (_, slot) => ({
      ...rect,
      x: slot * 120,
      y: 20,
    })),
    topCards: Array.from({ length: 6 }, (_, slot) => ({
      ...rect,
      x: slot * 120,
      y: 20,
      aspect: rect.width / rect.height,
      pixels: rect.width * rect.height,
      slot,
    })),
    tableauCounts: Array.from({ length: 8 }, () => 0),
    observedColumns: [],
    confidence: 1,
    warnings: [],
  };
}

describe("screenshot recognition failure guidance", () => {
  beforeEach(() => {
    mocks.detectBoardGeometry.mockReset();
    mocks.matchVisibleCardStrip.mockReset();
  });

  it("asks for a supported card theme when the board matches but card art does not", () => {
    mocks.detectBoardGeometry.mockReturnValue(detectedGeometry());
    mocks.matchVisibleCardStrip.mockReturnValue({
      candidates: [
        {
          card: 0,
          score: 0,
          rankScore: 0,
          suitScore: 0,
          stripScore: 0,
        },
      ],
      color: "black",
      colorConfidence: 0,
      confidence: 0,
      margin: 0,
    });

    expect(() => recognizeScreenshot(image, profile)).toThrow(
      CARD_FACE_NOT_RECOGNIZED_MESSAGE,
    );
    expect(CARD_FACE_NOT_RECOGNIZED_MESSAGE).toContain("included card themes");
    expect(CARD_FACE_NOT_RECOGNIZED_MESSAGE).toContain("try again");
  });

  it("keeps unsupported-game failures generic", () => {
    mocks.detectBoardGeometry.mockReturnValue(null);

    let error: unknown;
    try {
      recognizeScreenshot(image, profile);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "The screenshot does not contain a recognizable FreeCell board.",
    );
    expect((error as Error).message).not.toContain("included card themes");
  });
});
