import { describe, expect, it } from "vitest";
import {
  adjustTableauCountsForDeck,
  type BoardGeometry,
  type CardBlob,
} from "./board-geometry";

function blob(x: number, height: number): CardBlob {
  return {
    x,
    y: 573,
    width: 225,
    height,
    aspect: 225 / height,
    pixels: 100_000,
  };
}

function geometry(): BoardGeometry {
  const counts = [10, 3, 6, 7, 8, 0, 8, 2];
  const heights = [1089, 474, 732, 819, 906, 0, 906, 387];
  const observedColumns = counts.flatMap((count, column) =>
    count === 0
      ? []
      : [{ column, blob: blob(231 + column * 312, heights[column]) }],
  );
  const cardHeight = 299;
  return {
    cardWidth: 225,
    cardHeight,
    tableauTop: 573,
    topRowTop: 216,
    tableauPitch: 312,
    stackStep: 86.7,
    columnSteps: counts.map((count, column) =>
      count <= 1
        ? 86.7
        : (heights[column] - cardHeight) / (count - 1),
    ),
    columns: Array.from({ length: 8 }, (_, column) => ({
      x: 231 + column * 312,
      y: 573,
      width: 225,
      height: cardHeight,
    })),
    topSlots: [],
    topCards: [],
    tableauCounts: counts,
    observedColumns,
    confidence: 0.9,
    warnings: [],
  };
}

describe("adaptive tableau stack geometry", () => {
  it("places missing cards in the compressed tall column", () => {
    const adjusted = adjustTableauCountsForDeck(geometry(), 46);

    expect(adjusted.tableauCounts).toEqual([12, 3, 6, 7, 8, 0, 8, 2]);
    expect(adjusted.tableauCounts.reduce((sum, count) => sum + count, 0)).toBe(
      46,
    );
    expect(adjusted.columnSteps[0]).toBeCloseTo(71.8, 1);
  });
});
