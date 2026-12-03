import { describe, expect, it } from "vitest";
import {
  classifyOcrTopCells,
  countOcrTableauRows,
  estimateOcrPairStackStep,
  groupOcrPairsIntoColumns,
  inferOcrTableauColumnLattice,
  type OcrCardPairMarker,
} from "./generic-ocr-layout";

function pair(
  x: number,
  y: number,
  rank: number,
  suit: number | null,
  confidence = 0.9,
): OcrCardPairMarker {
  return {
    x,
    y,
    width: 16,
    height: 20,
    rank,
    suit,
    rankConfidence: confidence,
    suitConfidence: suit === null ? 0 : confidence,
  };
}

describe("generic OCR board layout", () => {
  it("estimates the shortest repeated stack spacing from aligned pairs", () => {
    const pairs = [
      ...[100, 220, 340, 460].flatMap((x) =>
        [120, 143, 166, 189].map((y, index) =>
          pair(x, y, index + 1, index % 4),
        ),
      ),
      pair(80, 70, 5, 1),
      pair(700, 75, 8, 3),
    ];

    expect(estimateOcrPairStackStep(pairs, 76, 800)).toBe(23);
  });

  it("combines adjacent jittered buckets when a sparse OCR field has one row", () => {
    const pairs = [
      pair(100, 100, 4, 1),
      pair(100, 123, 5, 1),
      pair(100, 148, 6, 1),
    ];

    expect(estimateOcrPairStackStep(pairs, 76, 800)).toBe(25);
  });

  it("groups only x-aligned pairs at repeating vertical intervals", () => {
    const pairs = [
      ...[100, 220, 340].flatMap((x, column) =>
        [120, 145, 170].map((y, row) =>
          pair(x + (row % 2), y, row + column, column),
        ),
      ),
      pair(500, 75, 6, 0),
      pair(600, 75, 9, 2),
    ];

    const columns = groupOcrPairsIntoColumns(pairs, 25);

    expect(columns).toHaveLength(5);
    expect(columns.slice(0, 3).map((column) => column.pairs.length)).toEqual([
      3, 3, 3,
    ]);
    expect(columns[3].pairs.map((marker) => marker.rank)).toEqual([6]);
    expect(columns[4].pairs.map((marker) => marker.rank)).toEqual([9]);
  });

  it("keeps the left rank glyph when a suit glyph is also detected in the same row", () => {
    const rankPairs = [120, 145, 170].map((y, row) =>
      pair(100, y, row + 2, 1),
    );
    const suitFalsePositives = [120, 145, 170].map((y, row) =>
      pair(130, y, row + 2, 1),
    );

    const columns = groupOcrPairsIntoColumns(
      [...rankPairs, ...suitFalsePositives],
      25,
      40,
    );

    expect(columns).toHaveLength(1);
    expect(columns[0].pairs.map((marker) => marker.x)).toEqual([100, 100, 100]);
  });

  it("recovers empty tableau slots from the shared horizontal pitch", () => {
    const pitch = 109;
    const baseX = 100;
    const observedSlots = [0, 2, 4, 7];
    const observations = observedSlots.map((slot) => ({
      x: baseX + slot * pitch,
      pairWidth: 18,
    }));

    const lattice = inferOcrTableauColumnLattice(observations, 1000);

    expect(lattice).not.toBeNull();
    expect(lattice?.pitch).toBeCloseTo(pitch, 0);
    expect(lattice?.columns.map((column) => Math.round(column.x))).toEqual(
      Array.from({ length: 8 }, (_, slot) => Math.round(baseX + slot * pitch)),
    );
    expect(lattice?.columns.map((column) => column.observed)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
    ]);
    expect(lattice?.cardWidth).toBeGreaterThanOrEqual(pitch * 0.55);
  });

  it("centers a single observed tableau column as a sparse generic fallback", () => {
    const lattice = inferOcrTableauColumnLattice(
      [{ x: 500, pairWidth: 18 }],
      1000,
    );

    expect(lattice).not.toBeNull();
    expect(lattice?.columns.filter((column) => column.observed)).toHaveLength(
      1,
    );
    expect(
      lattice?.columns.find((column) => column.observed)?.x,
    ).toBeCloseTo(500, 0);
  });

  it("classifies aligned foundation and free-cell cards from suit evidence", () => {
    const foundationCard = pair(120, 90, 4, 2);
    const freeCellCard = pair(250, 90, 9, 3);
    const lowerFreeCellSuit = pair(350, 180, 2, 3);
    const tableauPairs = [
      ...[
        [120, 140],
        [180, 165],
        [240, 190],
      ].map(([x, y], index) => pair(x!, y!, index, 0)),
      ...[
        [350, 205],
        [350, 230],
      ].map(([x, y], index) => pair(x!, y!, index + 3, 1)),
    ];
    const pairs = [
      foundationCard,
      freeCellCard,
      lowerFreeCellSuit,
      ...tableauPairs,
    ];
    const columns = groupOcrPairsIntoColumns(pairs, 25);

    const result = classifyOcrTopCells(pairs, columns, {
      cardWidth: 76,
      stackStep: 25,
      tableauTop: 140,
    });

    expect(result.foundations.map((cell) => cell.pair)).toContain(
      foundationCard,
    );
    expect(result.freeCells.map((cell) => cell.pair)).toContain(freeCellCard);
    expect(result.tableau).toContain(lowerFreeCellSuit);
    expect(result.tableau).not.toContain(foundationCard);
    expect(result.tableau).not.toContain(freeCellCard);
  });

  it("keeps multi-card tableau pairs out of the top-cell sets", () => {
    const pairs = [100, 220, 340].flatMap((x, column) =>
      [120, 145, 170, 195].map((y, row) =>
        pair(x, y, row + column, column),
      ),
    );
    const columns = groupOcrPairsIntoColumns(pairs, 25);

    const result = classifyOcrTopCells(pairs, columns, {
      cardWidth: 76,
      stackStep: 25,
      tableauTop: 120,
    });

    expect(result.foundations).toEqual([]);
    expect(result.freeCells).toEqual([]);
    expect(result.tableau).toHaveLength(12);
  });

  it("reconstructs opening column counts from a complete OCR pair field", () => {
    const openingCounts = [7, 7, 7, 7, 6, 6, 6, 6];
    const baseX = 100;
    const pitch = 109;
    const tableauTop = 120;
    const stackStep = 25;
    const pairs = openingCounts.flatMap((count, column) =>
      Array.from({ length: count }, (_, row) =>
        pair(
          baseX + column * pitch + (row % 2),
          tableauTop + row * stackStep,
          (row + column) % 13,
          column % 4,
        ),
      ),
    );
    const estimatedStep = estimateOcrPairStackStep(pairs, 67, 800);
    expect(estimatedStep).toBe(stackStep);
    const columns = groupOcrPairsIntoColumns(pairs, estimatedStep!);
    const classification = classifyOcrTopCells(pairs, columns, {
      cardWidth: 67,
      stackStep: estimatedStep!,
      tableauTop,
    });
    const lattice = inferOcrTableauColumnLattice(
      columns.map((column) => ({
        x: column.x,
        pairWidth: column.width,
      })),
      1000,
    );

    expect(classification.foundations).toEqual([]);
    expect(classification.freeCells).toEqual([]);
    expect(lattice).not.toBeNull();
    expect(
      countOcrTableauRows(
        classification.tableau,
        lattice!,
        tableauTop,
        estimatedStep!,
      ),
    ).toEqual(openingCounts);
  });
});
