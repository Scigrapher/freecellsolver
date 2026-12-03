import { describe, expect, it } from "vitest";
import { CARD_COUNT, cardCode, parseCard, type Card } from "../solver/cards";
import {
  decodeCardsGlobally,
  maximumWeightAssignment,
  optimalCardAssignment,
  type CardDecoderNode,
  type FoundationDecoderObservation,
} from "./card-decoder";
import { buildPartialReviewPosition } from "../ui/image-import";

function scores(length: number, entries: Array<[number, number]>): number[] {
  const result = Array<number>(length).fill(0);
  entries.forEach(([index, score]) => {
    result[index] = score;
  });
  return result;
}

function node(
  id: string,
  card: string,
  options: Partial<CardDecoderNode> = {},
): CardDecoderNode {
  const parsed = parseCard(card);
  return {
    id,
    kind: "tableau",
    observedRank: parsed % 13,
    observedSuit: Math.floor(parsed / 13),
    rankScores: scores(13, [[parsed % 13, 0.95]]),
    suitScores: scores(4, [[Math.floor(parsed / 13), 0.96]]),
    confidence: 0.9,
    ...options,
  };
}

describe("global constrained card decoder", () => {
  it("solves a maximum-weight one-to-one assignment", () => {
    const assignment = maximumWeightAssignment([
      [1, 5, 2],
      [4, 1, 2],
      [2, 3, 5],
    ]);

    expect(assignment).toEqual([1, 0, 2]);
    expect(
      optimalCardAssignment(
        [node("a", "AC"), node("b", "AS")],
        [parseCard("AS"), parseCard("AC")],
      ),
    ).toEqual([parseCard("AC"), parseCard("AS")]);
  });

  it("assigns every deck card exactly once", () => {
    const deck = [parseCard("AS"), parseCard("2H"), parseCard("3C")];
    const result = decodeCardsGlobally({
      deck,
      nodes: [node("a", "AS"), node("b", "2H"), node("c", "3C")],
      foundationNodes: [],
    });

    expect(result.complete).toBe(true);
    expect(result.placements.map((decision) => decision.selectedCard)).toEqual(
      deck,
    );
    expect(new Set(result.placements.map((decision) => decision.selectedCard)).size)
      .toBe(deck.length);
  });

  it("keeps unique observations fixed while repairing a duplicate card", () => {
    const deck = [parseCard("AC"), parseCard("AS"), parseCard("2C")];
    const result = decodeCardsGlobally({
      deck,
      nodes: [
        node("duplicate-a", "AC"),
        node("duplicate-b", "AC"),
        node("unique", "2C"),
      ],
      foundationNodes: [],
      ambiguityThreshold: 0,
      ambiguityMargin: 0,
    });

    expect(result.complete).toBe(true);
    expect(
      result.placements.find((decision) => decision.id === "unique")
        ?.selectedCard,
    ).toBe(parseCard("2C"));
    expect(
      result.placements
        .slice(0, 2)
        .map((decision) => decision.selectedCard)
        .sort((left, right) => (left ?? 0) - (right ?? 0)),
    ).toEqual([parseCard("AC"), parseCard("AS")]);
  });

  it("materializes contiguous foundation prefixes without reusing their cards", () => {
    const deck = [
      parseCard("AC"),
      parseCard("AH"),
      parseCard("2H"),
      parseCard("3H"),
    ];
    const foundation: FoundationDecoderObservation = {
      id: "foundation-hearts",
      slot: 0,
      suit: 2,
      observedRank: 2,
      observedSuit: 2,
      rankScores: scores(13, [[2, 0.94], [1, 0.03]]),
      suitScores: [],
      confidence: 0.9,
    };
    const result = decodeCardsGlobally({
      deck,
      nodes: [node("a", "AC")],
      foundationNodes: [foundation],
    });

    expect(result.foundationCounts[2]).toBe(3);
    expect(result.foundations[0].cards.map(cardCode)).toEqual([
      "AH",
      "2H",
      "3H",
    ]);
    expect(result.placements[0].selectedCard).toBe(parseCard("AC"));
  });

  it("keeps free-cell roles to one card per detected top slot", () => {
    const deck = [parseCard("7S"), parseCard("KC"), parseCard("9H")];
    const result = decodeCardsGlobally({
      deck,
      nodes: [
        node("free-1", "7S", { kind: "freecell", slot: 0 }),
        node("free-3", "KC", { kind: "freecell", slot: 2 }),
        node("tableau", "9H"),
      ],
      foundationNodes: [],
    });

    expect(result.complete).toBe(true);
    expect(result.placements.filter((decision) => decision.kind === "freecell"))
      .toHaveLength(2);
    expect(result.placements.find((decision) => decision.id === "free-1")?.selectedCard)
      .toBe(parseCard("7S"));
    expect(result.placements.find((decision) => decision.id === "free-3")?.selectedCard)
      .toBe(parseCard("KC"));
  });

  it("marks tied candidates unknown rather than forcing a confident label", () => {
    const deck = [parseCard("AC"), parseCard("AS")];
    const tied = (id: string): CardDecoderNode => ({
      id,
      kind: "tableau",
      observedRank: null,
      observedSuit: null,
      rankScores: scores(13, [[0, 0.5]]),
      suitScores: scores(4, [[0, 0.5], [3, 0.5]]),
      confidence: 0.2,
    });
    const result = decodeCardsGlobally({
      deck,
      nodes: [tied("a"), tied("b")],
      foundationNodes: [],
    });

    expect(result.complete).toBe(false);
    expect(result.placements.every((decision) => decision.status === "ambiguous"))
      .toBe(true);
    expect(result.unknownCards).toEqual(expect.arrayContaining(deck));
    expect(result.warnings.join(" ")).toMatch(/ambiguous/i);
  });

  it("reports accepted and rejected alternatives for review diagnostics", () => {
    const deck = [parseCard("QC"), parseCard("QD")];
    const result = decodeCardsGlobally({
      deck,
      nodes: [
        {
          id: "queen-column",
          kind: "tableau",
          column: 0,
          row: 0,
          observedRank: 11,
          observedSuit: 0,
          rankScores: scores(13, [[11, 0.92]]),
          suitScores: scores(4, [[0, 0.7], [1, 0.25]]),
          confidence: 0.9,
        },
        {
          id: "queen-free-cell",
          kind: "freecell",
          slot: 0,
          observedRank: 11,
          observedSuit: 1,
          rankScores: scores(13, [[11, 0.94]]),
          suitScores: scores(4, [[1, 0.88], [0, 0.1]]),
          confidence: 0.9,
        },
      ],
      foundationNodes: [],
    });

    expect(result.complete).toBe(true);
    const decision = result.placements.find(
      (placement) => placement.id === "queen-column",
    );
    expect(decision?.alternatives[0].status).toBe("accepted");
    expect(decision?.alternatives.some((candidate) => candidate.status === "rejected"))
      .toBe(true);
    expect(decision?.alternatives.find((candidate) => candidate.status === "rejected")?.reason)
      .toMatch(/selected|foundation|lower-ranked/);
  });

  it("preserves ambiguous cards in the partial-review output", () => {
    const deck = [parseCard("AC"), parseCard("AS")];
    const tied = (id: string): CardDecoderNode => ({
      id,
      kind: "tableau",
      observedRank: 0,
      observedSuit: null,
      rankScores: scores(13, [[0, 0.5]]),
      suitScores: scores(4, [[0, 0.5], [3, 0.5]]),
      confidence: 0.2,
    });
    const decoded = decodeCardsGlobally({
      deck,
      nodes: [tied("a"), tied("b")],
      foundationNodes: [],
    });
    const review = buildPartialReviewPosition({
      deck,
      columns: [
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
      ],
      freeCells: [null, null, null, null],
      knownFoundations: [0, 0, 0, 0],
      uncertainCards: decoded.unknownCards,
    });

    expect(decoded.complete).toBe(false);
    expect(review.foundations.flat()).toEqual(
      expect.arrayContaining(deck),
    );
    expect(review.unknownCards).toEqual(expect.arrayContaining(deck));
  });

  it("supports a complete 52-card synthetic assignment", () => {
    const deck = Array.from({ length: CARD_COUNT }, (_, card) => card as Card);
    const nodes = deck.map((card) => node(`card-${card}`, cardCode(card)));
    const result = decodeCardsGlobally({
      deck,
      nodes,
      foundationNodes: [],
      beamWidth: 96,
    });

    expect(result.complete).toBe(true);
    expect(result.placements.filter((decision) => decision.status === "accepted"))
      .toHaveLength(CARD_COUNT);
    expect(new Set(result.placements.map((decision) => decision.selectedCard)).size)
      .toBe(CARD_COUNT);
  });
});
