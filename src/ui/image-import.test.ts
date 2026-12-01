import { describe, expect, it } from "vitest";
import {
  inferTableauColumnGrid,
  normalizeRankText,
  parseRecognizedGameNumber,
  type ColumnBox,
} from "./image-import";

function columnRun(left: number, width: number, score = 10_000): ColumnBox {
  return { left, right: left + width, width, score };
}

describe("image import recognition helpers", () => {
  it("extracts a Microsoft deal number from noisy header OCR", () => {
    expect(parseRecognizedGameNumber("Game:\n#4885659")).toBe(4_885_659);
    expect(parseRecognizedGameNumber("Game # 617")).toBe(617);
    expect(parseRecognizedGameNumber("Game:\n#48856S9")).toBe(4_885_659);
  });

  it("rejects missing or out-of-range deal numbers", () => {
    expect(parseRecognizedGameNumber("Random 0:00")).toBeNull();
    expect(
      parseRecognizedGameNumber(
        "Solitaire & Casual Games\n0 XP\nMenu\nBack\nRandom 0:00",
      ),
    ).toBeNull();
    expect(parseRecognizedGameNumber("Game: #0")).toBeNull();
    expect(parseRecognizedGameNumber("Game: #2147483648")).toBeNull();
  });

  it("normalizes common rank OCR and template labels", () => {
    expect(normalizeRankText("10")).toBe("10");
    expect(normalizeRankText("1O")).toBe("10");
    expect(normalizeRankText("0")).toBe("10");
    expect(normalizeRankText("K")).toBe("K");
    expect(normalizeRankText("J7")).toBe("J");
    expect(normalizeRankText("")).toBeNull();
  });

  it("infers an empty middle tableau column from the visible card grid", () => {
    const observed = [
      columnRun(81, 76, 10_658),
      columnRun(190, 76, 11_277),
      columnRun(298, 77, 10_703),
      columnRun(407, 76, 10_644),
      columnRun(625, 76, 9_323),
      columnRun(733, 77, 11_798),
      columnRun(842, 76, 7_070),
    ];

    const inferred = inferTableauColumnGrid(observed, 1000);

    expect(inferred).toHaveLength(8);
    expect(inferred[4].score).toBe(0);
    expect(inferred[4].left).toBeCloseTo(516.5, 0);
    expect(inferred[4].width).toBeCloseTo(76, 0);
    expect(inferred.filter((column) => column.score > 0).map((column) => column.left))
      .toEqual(observed.map((column) => column.left));
  });

  it("fits the eight-column lattice with any number of unoccupied slots", () => {
    const width = 76;
    const pitch = 109;
    const grid = Array.from(
      { length: 8 },
      (_, slot) => columnRun(80.5 + slot * pitch, width),
    );
    const observed = [grid[0], grid[2], grid[4], grid[7]];

    const inferred = inferTableauColumnGrid(observed, 1000);

    expect(inferred.map((column) => Math.round(column.left))).toEqual(
      grid.map((column) => Math.round(column.left)),
    );
    expect(inferred.map((column) => column.score > 0)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
      false,
      true,
    ]);
  });

  it("uses the known card geometry when only one tableau column is occupied", () => {
    const width = 76;
    const pitch = 109;
    const occupied = columnRun(80.5 + 4 * pitch, width);

    const inferred = inferTableauColumnGrid([occupied], 1000);

    expect(inferred).toHaveLength(8);
    expect(inferred[4].left).toBeCloseTo(occupied.left, 0);
    expect(inferred.map((column) => column.score > 0)).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  it("preserves all eight detected columns when none are empty", () => {
    const observed = Array.from(
      { length: 8 },
      (_, slot) => columnRun(80.5 + slot * 109.07, 76 + (slot % 2)),
    );

    const inferred = inferTableauColumnGrid(observed, 1000);

    expect(inferred).toHaveLength(8);
    expect(inferred.map((column) => column.left)).toEqual(
      observed.map((column) => column.left),
    );
    expect(inferred.every((column) => column.score > 0)).toBe(true);
  });
});
