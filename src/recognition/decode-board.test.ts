import { describe, expect, it } from "vitest";
import { CARD_COUNT, cardCode, parseCard, sortedDeck } from "../solver/cards";
import {
  buildPartialReviewPosition,
  maximumWeightAssignment,
} from "./decode-board";

describe("recognition deck assignment", () => {
  it("finds the maximum-weight one-to-one assignment", () => {
    expect(
      maximumWeightAssignment([
        [1, 0, 4],
        [3, 2, 0],
        [0, 5, 1],
      ]),
    ).toEqual([2, 0, 1]);
  });

  it("stages unresolved cards in foundations for editor review", () => {
    const deck = sortedDeck();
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
        ...review.freeCells.filter(
          (card): card is number => card !== null,
        ),
        ...review.foundations.flat(),
      ],
    ).toHaveLength(CARD_COUNT);
    expect(review.foundations[2].map(cardCode)).toContain("7H");
    expect(review.unknownCards).toContain(sevenOfHearts);
    expect(review.unknownCards).toContain(parseCard("3C"));
  });
});
