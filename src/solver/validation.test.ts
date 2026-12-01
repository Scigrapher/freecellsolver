import { describe, expect, it } from "vitest";
import { solveRandomGame } from "./benchmark";
import { cardsFromText } from "./cards";
import {
  applyMove,
  type Move,
} from "./moves";
import { GameState, type PositionSnapshot } from "./state";
import {
  planSingleCardExpansion,
  validateSolution,
} from "./validation";

describe("solution validation", () => {
  it("replays a complete solution through legal single-card moves", () => {
    const result = validateSolution(endgameSnapshot(), solvedMoves());

    expect(result.valid).toBe(true);
    expect(result.failure).toBeNull();
    expect(result.solutionMoveCount).toBe(10);
    expect(result.singleCardMoveCount).toBe(12);
    expect(result.expandedSupermoveCount).toBe(1);
    expect(result.foundationCount).toBe(52);
    expect(result.message).toContain("all 52 cards reached the foundations");
  });

  it("expands a supermove into singles that match the aggregate result", () => {
    const start = GameState.fromSnapshot(endgameSnapshot());
    const expansionState = start.clone();
    const expectedState = start.clone();
    const supermove: Move = {
      type: "tableau-to-tableau",
      from: 0,
      to: 7,
      count: 2,
    };

    applyMove(expectedState, supermove);
    const expandedMoves = planSingleCardExpansion(start, supermove);

    expect(expandedMoves).not.toBeNull();
    expect(expandedMoves).toHaveLength(3);
    expect(expandedMoves?.[0]).toEqual({
      type: "tableau-to-freecell",
      from: 0,
      to: 0,
    });
    expect(expandedMoves?.[1]).toEqual({
      type: "tableau-to-tableau",
      from: 0,
      to: 7,
      count: 1,
    });
    expect(expandedMoves?.[2]).toEqual({
      type: "freecell-to-tableau",
      from: 0,
      to: 7,
    });

    for (const move of expandedMoves ?? []) {
      applyMove(expansionState, move);
    }
    expect(expansionState.toSnapshot()).toEqual(expectedState.toSnapshot());
  });

  it("reports illegal moves with solution and single-card indexes", () => {
    const moves: Move[] = [
      {
        type: "tableau-to-tableau",
        from: 0,
        to: 7,
        count: 2,
      },
      {
        type: "tableau-to-foundation",
        from: 2,
      },
    ];

    const result = validateSolution(endgameSnapshot(), moves);

    expect(result.valid).toBe(false);
    expect(result.failure).toMatchObject({
      reason: "illegal-move",
      solutionMoveIndex: 2,
      singleCardMoveIndex: 4,
      completedSingleCardMoves: 3,
      expandedSupermoveCount: 1,
    });
    expect(result.failure?.message).toContain(
      "Solution move 2 (tableau-to-foundation column 3) is illegal after 3",
    );
  });

  it("reports solutions that replay legally but do not solve the game", () => {
    const moves = solvedMoves().slice(0, -1);

    const result = validateSolution(endgameSnapshot(), moves);

    expect(result.valid).toBe(false);
    expect(result.failure).toMatchObject({
      reason: "not-solved",
      solutionMoveIndex: null,
      singleCardMoveIndex: null,
      foundationCount: 51,
    });
    expect(result.failure?.message).toContain(
      "the game is not solved: 51 of 52 cards",
    );
  });

  it("integrates validation into benchmark results", () => {
    const result = solveRandomGame(1, {
      dealSource: "microsoft",
      moveMode: "supermoves",
      validateSolutions: true,
      maxExpanded: 500_000,
      deadline: Date.now() + 10_000,
    });

    expect(result.withSupermoves?.searchStatus).toBe("solved");
    expect(result.withSupermoves?.solutionValidation?.valid).toBe(true);
    expect(result.withoutSupermoves).toBeNull();
  });
});

function endgameSnapshot(): PositionSnapshot {
  return {
    columns: [
      cardsFromText("JC KH QS"),
      cardsFromText("QD"),
      cardsFromText("QC"),
      cardsFromText("QH"),
      cardsFromText("KD"),
      cardsFromText("KC"),
      cardsFromText("KS"),
      [],
    ],
    freeCells: [null, null, null, null],
    foundations: [10, 11, 11, 11],
  };
}

function solvedMoves(): Move[] {
  return [
    { type: "tableau-to-tableau", from: 0, to: 7, count: 2 },
    { type: "tableau-to-foundation", from: 7 },
    { type: "tableau-to-foundation", from: 3 },
    { type: "tableau-to-foundation", from: 1 },
    { type: "tableau-to-foundation", from: 0 },
    { type: "tableau-to-foundation", from: 2 },
    { type: "tableau-to-foundation", from: 7 },
    { type: "tableau-to-foundation", from: 4 },
    { type: "tableau-to-foundation", from: 5 },
    { type: "tableau-to-foundation", from: 6 },
  ];
}
