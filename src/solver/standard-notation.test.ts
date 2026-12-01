import { describe, expect, it } from "vitest";
import {
  formatStandardNotation,
  standardNotationMove,
} from "./standard-notation";
import type { Move } from "./moves";

describe("standard notation", () => {
  it("maps every move type to source and destination tokens", () => {
    expect(
      standardNotationMove({
        type: "tableau-to-tableau",
        from: 1,
        to: 5,
        count: 3,
      }),
    ).toBe("26");
    expect(
      standardNotationMove({
        type: "tableau-to-freecell",
        from: 4,
        to: 0,
      }),
    ).toBe("5a");
    expect(
      standardNotationMove({
        type: "freecell-to-tableau",
        from: 3,
        to: 7,
      }),
    ).toBe("d8");
    expect(
      standardNotationMove({
        type: "tableau-to-foundation",
        from: 3,
      }),
    ).toBe("4h");
    expect(
      standardNotationMove({
        type: "freecell-to-foundation",
        from: 1,
      }),
    ).toBe("bh");
  });

  it("preserves move order and wraps ten moves per line by default", () => {
    const moves: Move[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tableau-to-tableau",
      from: index % 8,
      to: (index + 1) % 8,
      count: 1,
    }));

    expect(formatStandardNotation(moves)).toBe(
      "12 23 34 45 56 67 78 81 12 23\n34 45",
    );
  });

  it("supports a caller-selected line width and an empty solution", () => {
    const moves: Move[] = [
      { type: "tableau-to-freecell", from: 0, to: 2 },
      { type: "freecell-to-foundation", from: 2 },
      { type: "tableau-to-foundation", from: 7 },
    ];

    expect(formatStandardNotation(moves, 2)).toBe("1c ch\n8h");
    expect(formatStandardNotation([])).toBe("");
  });

  it("rejects invalid source and destination indexes", () => {
    expect(() =>
      standardNotationMove({ type: "tableau-to-foundation", from: 8 }),
    ).toThrow("Invalid tableau column index");
    expect(() =>
      standardNotationMove({ type: "freecell-to-tableau", from: -1, to: 0 }),
    ).toThrow("Invalid free-cell index");
    expect(() => formatStandardNotation([], 0)).toThrow(
      "movesPerLine must be a positive integer",
    );
  });
});
