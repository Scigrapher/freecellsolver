import { describe, expect, it } from "vitest";
import { cardsFromText, parseCard, shuffledDeck } from "./cards";
import {
  advanceFoundations,
  applyMove,
  generateLegalMoves,
  isLegalMove,
} from "./moves";
import { solveFromState } from "./search";
import { GameState, type PositionSnapshot } from "./state";

function snapshot(
  columns: number[][],
  freeCells: Array<number | null> = [null, null, null, null],
  foundations: number[] = [0, 0, 0, 0],
): PositionSnapshot {
  return {
    columns: [
      ...columns,
      ...Array.from({ length: 8 - columns.length }, () => [] as number[]),
    ],
    freeCells,
    foundations,
  };
}

describe("card notation", () => {
  it("parses rank-first, suit-first, and 10 notation", () => {
    expect(parseCard("AH")).toBe(26);
    expect(parseCard("SA")).toBe(39);
    expect(parseCard("10D")).toBe(22);
    expect(cardsFromText("KC 3H\n10S")).toEqual([12, 28, 48]);
  });
});

describe("Zobrist position identity", () => {
  it("ignores tableau column transpositions", () => {
    const deck = shuffledDeck(42);
    const first = snapshot([
      deck.slice(0, 7),
      deck.slice(7, 14),
      deck.slice(14, 21),
      deck.slice(21, 28),
      deck.slice(28, 35),
      deck.slice(35, 42),
      deck.slice(42, 49),
      deck.slice(49),
    ]);
    const swapped: PositionSnapshot = {
      ...first,
      columns: first.columns.map((column) => [...column]),
    };
    [swapped.columns[1], swapped.columns[6]] = [swapped.columns[6], swapped.columns[1]];

    expect(GameState.fromSnapshot(first).hash).toBe(GameState.fromSnapshot(swapped).hash);
  });

  it("updates incrementally to the same value as a fresh rebuild", () => {
    const state = GameState.fromDeal(8128);
    const move = {
      type: "tableau-to-freecell" as const,
      from: 3,
      to: 0,
    };
    expect(isLegalMove(state, move)).toBe(true);
    applyMove(state, move);

    const rebuilt = GameState.fromSnapshot(state.toSnapshot());
    expect(state.hash).toBe(rebuilt.hash);
  });

  it("ignores free-cell slot transpositions", () => {
    const state = GameState.fromDeal(187);
    for (let index = 0; index < 4; index += 1) {
      const move = generateLegalMoves(state).find(
        (candidate) => candidate.type === "tableau-to-freecell",
      );
      expect(move).toBeDefined();
      applyMove(state, move!);
    }

    const swapped: PositionSnapshot = state.toSnapshot();
    [swapped.freeCells[0], swapped.freeCells[3]] = [
      swapped.freeCells[3],
      swapped.freeCells[0],
    ];
    expect(GameState.fromSnapshot(swapped).hash).toBe(state.hash);
  });

  it("stays synchronized through a sequence of moves", () => {
    const state = GameState.fromDeal(2026);
    advanceFoundations(state);
    expect(state.hash, "after initial foundations").toBe(
      GameState.fromSnapshot(state.toSnapshot()).hash,
    );

    for (let index = 0; index < 18; index += 1) {
      const moves = generateLegalMoves(state);
      if (moves.length === 0 || state.isSolved()) {
        break;
      }
      applyMove(state, moves[0]);
      expect(state.hash, `after ${JSON.stringify(moves[0])}`).toBe(
        GameState.fromSnapshot(state.toSnapshot()).hash,
      );
      advanceFoundations(state);
      expect(state.hash, `foundations after ${JSON.stringify(moves[0])}`).toBe(
        GameState.fromSnapshot(state.toSnapshot()).hash,
      );
    }
  });
});

describe("FreeCell move rules", () => {
  it("prioritizes and applies a legal multi-card stack move", () => {
    const state = GameState.fromSnapshot(
      snapshot(
        [
          cardsFromText("QS JH 10C"),
          cardsFromText("KH"),
          cardsFromText("KC QD"),
          cardsFromText("KD QC"),
          cardsFromText("KS QH"),
          cardsFromText("JC 10D"),
          cardsFromText("JD 10H"),
          cardsFromText("JS 10S"),
        ],
        [null, null, null, null],
        [9, 9, 9, 9],
      ),
    );

    const moves = generateLegalMoves(state);
    const stackMove = moves.find(
      (move) =>
        move.type === "tableau-to-tableau" &&
        move.from === 0 &&
        move.to === 1 &&
        move.count === 3,
    );

    expect(stackMove).toBeDefined();
    const firstTableauMove = moves.find((move) => move.type === "tableau-to-tableau");
    expect(firstTableauMove?.type === "tableau-to-tableau" && firstTableauMove.count).toBe(3);
    expect(isLegalMove(state, stackMove!)).toBe(true);
    applyMove(state, stackMove!);
    expect(state.columns[1].slice(-3)).toEqual(cardsFromText("QS JH 10C"));
  });

  it("only generates moves accepted by the legality validator", () => {
    for (const seed of [2, 11, 42]) {
      const state = GameState.fromDeal(seed);
      advanceFoundations(state);
      for (const move of generateLegalMoves(state)) {
        expect(isLegalMove(state, move), JSON.stringify(move)).toBe(true);
      }
    }
  });

  it("auto-moves exposed foundation cards", () => {
    const state = GameState.fromSnapshot(
      snapshot(
        [
          [cardsFromText("KC")[0]],
          [cardsFromText("KD")[0]],
          [cardsFromText("KH")[0]],
          [cardsFromText("KS")[0]],
        ],
        [null, null, null, null],
        [12, 12, 12, 12],
      ),
    );

    const moves = advanceFoundations(state);
    expect(moves).toHaveLength(4);
    expect(state.isSolved()).toBe(true);
  });
});

describe("search", () => {
  it("solves a complete generated deal and returns a legal replay", () => {
    const state = GameState.fromDeal(1);
    const prefix = advanceFoundations(state);
    const result = solveFromState(state, {
      maxExpanded: 50_000,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    const replay = GameState.fromDeal(1);
    for (const move of [...prefix, ...result.moves]) {
      applyMove(replay, move);
    }
    expect(replay.isSolved()).toBe(true);
  });

  it("solves a position that requires cards to be uncovered", () => {
    const state = GameState.fromSnapshot(
      snapshot(
        [
          cardsFromText("QH KS"),
          cardsFromText("QS KC"),
          cardsFromText("QD KH"),
          cardsFromText("QC KD"),
        ],
        [null, null, null, null],
        [11, 11, 11, 11],
      ),
    );

    const result = solveFromState(state, {
      maxExpanded: 20_000,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    expect(result.moves.length).toBeGreaterThan(0);

    const replay = state.clone();
    for (const move of result.moves) {
      applyMove(replay, move);
    }
    expect(replay.isSolved()).toBe(true);
  });
});
