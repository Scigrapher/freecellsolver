import { describe, expect, it } from "vitest";
import {
  buildPartialReviewPosition,
  countRankRowsFromBlocks,
  estimateStackStepFromRankBlockTops,
  formatImageRecognitionError,
  inferTableauColumnGrid,
  IMAGE_WINDOW_IMPORT_GUIDANCE,
  isStackStepConsistentWithProfile,
  normalizeRankText,
  parseRecognizedGameNumber,
  reconcileEmptyTopCounts,
  shouldAllowNeuralSuitOverride,
  solitairedTopCellColumns,
  trustedFoundationRank,
  type ColumnBox,
} from "./image-import";
import { CARD_COUNT, cardCode, parseCard } from "../solver/cards";
import { RANK_TEMPLATES } from "./rank-templates";
import { SUIT_TEMPLATES } from "./suit-templates";

function columnRun(left: number, width: number, score = 10_000): ColumnBox {
  return { left, right: left + width, width, score };
}

describe("image import recognition helpers", () => {
  it("adds game-window guidance to thrown recognition errors without losing context", () => {
    let caught: unknown;
    try {
      throw new Error(
        "The tableau columns could not be aligned to an eight-column grid.",
      );
    } catch (error) {
      caught = error;
    }

    expect(formatImageRecognitionError(caught)).toBe(
      `The tableau columns could not be aligned to an eight-column grid. ${IMAGE_WINDOW_IMPORT_GUIDANCE}`,
    );
  });

  it("uses the fallback while still adding guidance for an opaque failure", () => {
    expect(formatImageRecognitionError({ reason: "not an Error" })).toBe(
      `The screenshot could not be recognized. ${IMAGE_WINDOW_IMPORT_GUIDANCE}`,
    );
  });

  it("does not duplicate game-window guidance", () => {
    expect(
      formatImageRecognitionError(
        new Error(`The game board could not be recognized. ${IMAGE_WINDOW_IMPORT_GUIDANCE}`),
      ),
    ).toBe(
      `The game board could not be recognized. ${IMAGE_WINDOW_IMPORT_GUIDANCE}`,
    );
  });

  it("stages unresolved cards in foundations for partial import review", () => {
    const deck = Array.from({ length: CARD_COUNT }, (_, card) => card);
    const aceOfClubs = parseCard("AC");
    const sevenOfHearts = parseCard("7H");
    const review = buildPartialReviewPosition({
      deck,
      columns: [[aceOfClubs, -1], [sevenOfHearts]],
      freeCells: [null, null, null, null],
      knownFoundations: [2, 0, 0, 0],
      uncertainCards: [sevenOfHearts],
    });

    expect(review.columns.map((column) => column.map(cardCode))).toEqual([
      ["AC"],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
    expect(
      [
        ...review.columns.flat(),
        ...review.freeCells.filter((card): card is number => card !== null),
        ...review.foundations.flat(),
      ],
    ).toHaveLength(CARD_COUNT);
    expect(review.foundations[0].map(cardCode)).toContain("2C");
    expect(review.foundations[2].map(cardCode)).toContain("7H");
    expect(review.unknownCards).not.toContain(parseCard("2C"));
    expect(review.unknownCards).toContain(parseCard("3C"));
    expect(review.unknownCards).toContain(sevenOfHearts);
    expect(review.unknownCards).not.toContain(aceOfClubs);
  });

  it("extracts a Microsoft deal number from noisy header OCR", () => {
    expect(parseRecognizedGameNumber("Game:\n#4885659")).toBe(4_885_659);
    expect(parseRecognizedGameNumber("Game # 617")).toBe(617);
    expect(parseRecognizedGameNumber("Game:\n#48856S9")).toBe(4_885_659);
    expect(parseRecognizedGameNumber("Easy  Game: #8446073  0:47")).toBe(
      8_446_073,
    );
  });

  it("rejects missing or out-of-range deal numbers", () => {
    expect(parseRecognizedGameNumber("Random 0:00")).toBeNull();
    expect(
      parseRecognizedGameNumber(
        "Solitaire & Casual Games\n0 XP\nMenu\nBack\nRandom 0:00",
      ),
    ).toBeNull();
    expect(parseRecognizedGameNumber("Game: #0")).toBeNull();
    expect(parseRecognizedGameNumber("status #18")).toBeNull();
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
    expect(inferred[4].left).toBeCloseTo(516, 0);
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

  it("supports the tighter iOS column pitch", () => {
    const width = 54;
    const pitch = 60;
    const observed = Array.from(
      { length: 8 },
      (_, slot) => columnRun(263 + slot * pitch, width),
    );

    const inferred = inferTableauColumnGrid(observed, 1000);

    expect(inferred.map((column) => Math.round(column.left))).toEqual(
      observed.map((column) => Math.round(column.left)),
    );
  });

  it("fits an eight-column lattice that is not centered in the image", () => {
    const width = 76;
    const pitch = 109;
    const baseLeft = 47.5;
    const grid = Array.from(
      { length: 8 },
      (_, slot) => columnRun(baseLeft + slot * pitch, width),
    );
    const observed = [grid[0], grid[2], grid[5], grid[7]];

    const inferred = inferTableauColumnGrid(observed, 1000);

    expect(inferred.map((column) => Math.round(column.left))).toEqual(
      grid.map((column) => Math.round(column.left)),
    );
    expect(inferred.map((column) => column.score > 0)).toEqual([
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      true,
    ]);
  });

  it("estimates a compact theme's repeating stack step from rank rows", () => {
    const tops: number[] = [];
    const counts = [7, 7, 7, 7, 6, 6, 6, 6];
    counts.forEach((count, column) => {
      for (let row = 0; row < count; row += 1) {
        tops.push(120 + row * 23 + column * 89);
        tops.push(126 + row * 23 + column * 89);
      }
    });

    expect(estimateStackStepFromRankBlockTops(tops, 88, 700)).toBe(23);
  });

  it("counts tableau rows from per-column rank and suit glyph blocks", () => {
    const counts = [7, 7, 7, 7, 6, 6, 6, 6];
    const blocks = counts.flatMap((count, column) =>
      Array.from({ length: count }, (_, row) => [
        { column, top: 120 + row * 23 },
        { column, top: 126 + row * 23 },
      ]).flat(),
    );

    expect(countRankRowsFromBlocks(blocks, 8, 23)).toEqual(counts);
  });

  it("ignores iOS landscape side slots when locating the tableau cluster", () => {
    const width = 54;
    const pitch = 60;
    const tableau = [0, 1, 2, 3, 5, 6, 7].map(
      (slot) => columnRun(263 + slot * pitch, width),
    );
    const sideSlots = [columnRun(80, width), columnRun(855, width)];

    const inferred = inferTableauColumnGrid(
      [...sideSlots, ...tableau],
      1000,
    );

    expect(inferred[0].left).toBeCloseTo(263, 0);
    expect(inferred[4].score).toBe(0);
    expect(inferred[7].left).toBeCloseTo(683, 0);
    expect(inferred.some((column) => column.left === 80 || column.left === 855))
      .toBe(false);
  });

  it("reconciles an over-counted empty-top iOS opening to 52 cards", () => {
    expect(
      reconcileEmptyTopCounts(
        [7, 8, 7, 7, 6, 6, 6, 6],
        [false, false, false, false, false, false, false, false],
      ),
    ).toEqual([7, 7, 7, 7, 6, 6, 6, 6]);
  });

  it("does not infer foundation progress from a low-confidence top card", () => {
    expect(trustedFoundationRank({ rank: 11, confidence: 0.29 })).toBeNull();
    expect(trustedFoundationRank({ rank: 0, confidence: 0.74 })).toBe(0);
    expect(trustedFoundationRank(null)).toBeNull();
  });

  it("rejects stack-step estimates that are inconsistent with width-scaled profile geometry", () => {
    expect(
      isStackStepConsistentWithProfile(32, 75, 0.395),
    ).toBe(true);
    expect(
      isStackStepConsistentWithProfile(33, 76, 0.395),
    ).toBe(false);
    expect(
      isStackStepConsistentWithProfile(40, 79, 0.395),
    ).toBe(false);
  });

  it("uses a confident template suit unless neural rank evidence agrees", () => {
    expect(
      shouldAllowNeuralSuitOverride(true, 1, 9, 6),
    ).toBe(false);
    expect(
      shouldAllowNeuralSuitOverride(true, 1, 9, 9),
    ).toBe(true);
    expect(
      shouldAllowNeuralSuitOverride(false, 0.5, 9, 6),
    ).toBe(true);
  });

  it("builds Solitaired top-cell columns from card-width-relative spacing", () => {
    const columns = solitairedTopCellColumns(100);

    expect(columns).toHaveLength(8);
    expect(columns[0].left).toBeCloseTo(5);
    expect(columns[4].left).toBeCloseTo(473);
    expect(columns[7].left).toBeCloseTo(824);
    expect(columns.every((column) => column.width === 100)).toBe(true);
  });

  it("includes normalized glyph templates for the iOS card theme", () => {
    const iosRanks = Object.entries(RANK_TEMPLATES).filter(([key]) =>
      key.startsWith("ios|"),
    );
    const iosSuits = Object.entries(SUIT_TEMPLATES).filter(([key]) =>
      key.startsWith("ios|"),
    );

    expect(iosRanks).toHaveLength(13);
    expect(iosSuits).toHaveLength(4);
    for (const [, samples] of [...iosRanks, ...iosSuits]) {
      expect(samples.length).toBeGreaterThan(0);
      for (const sample of samples) {
        expect(atob(sample)).toHaveLength(28 * 28);
      }
    }
  });
});
