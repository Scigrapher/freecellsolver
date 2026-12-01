import { describe, expect, it, vi } from "vitest";
import {
  BenchmarkAccumulator,
  type BenchmarkGameResult,
} from "./benchmark";
import {
  cardsFromText,
  cardCode,
  microsoftFreeCellDeck,
  parseCard,
  shuffledDeck,
  sortedDeck,
} from "./cards";
import {
  advanceFoundations,
  advanceFoundationsInPlace,
  advanceSafeFoundations,
  applyKnownLegalMove,
  applyMove,
  generateLegalMoves,
  isLegalMove,
  undoAppliedMoves,
  type AppliedMove,
} from "./moves";
import { deadlineForTimeLimit } from "./parallel";
import { solveFromState } from "./search";
import { GameState, type PositionSnapshot } from "./state";
import { validateSolution } from "./validation";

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

describe("Microsoft FreeCell deals", () => {
  const deal1 = [
    "JD 2D 9H JC 5D 7H 7C 5H",
    "KD KC 9S 5S AD QC KH 3H",
    "2S KS 9D QD JS AS AH 3C",
    "4C 5C 10S QH 4H AC 4D 7S",
    "3S 10D 4S 10H 8H 2C JH 7D",
    "6D 8S 8D QS 6C 3D 8C 10C",
    "6S 9C 2H 6H",
  ];
  const deal617 = [
    "7D AD 5C 3S 5S 8C 2D AH",
    "10D 7S QD AC 6D 8H AS KH",
    "10H QC 3H 9D 6S 8D 3D 10C",
    "KD 5H 9S 3C 8S 7H 4D JS",
    "4C QS 9C 9H 7C 6H 2C 2S",
    "4S 10S 2H 5D JC 6C JH QH",
    "JD KS KC 4H",
  ];

  it.each([
    [1, deal1],
    [617, deal617],
  ])("matches the published deal #%i", (seed, rows) => {
    const rowCards = rows.map((row) => cardsFromText(row));
    const expectedDeck = rowCards.flat().map(cardCode);
    const expectedColumns = Array.from({ length: 8 }, (_, column) =>
      rowCards
        .map((cards) => cards[column])
        .filter((card) => card !== undefined)
        .map(cardCode),
    );
    const state = GameState.fromMicrosoftDeal(seed);

    expect(microsoftFreeCellDeck(seed).map(cardCode)).toEqual(expectedDeck);
    expect(state.columns.map((column) => column.map(cardCode))).toEqual(
      expectedColumns,
    );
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

  it("keeps cached pile counts synchronized through a sequence of moves", () => {
    const state = GameState.fromDeal(2026);
    advanceFoundations(state);

    for (let index = 0; index < 50; index += 1) {
      const moves = generateLegalMoves(state);
      if (moves.length === 0 || state.isSolved()) {
        break;
      }
      applyMove(state, moves[0]);
      advanceFoundations(state);

      expect(state.foundationCount).toBe(
        state.foundations.reduce((sum, count) => sum + count, 0),
      );
      expect(state.emptyColumnCount).toBe(
        state.columns.filter((column) => column.length === 0).length,
      );
      expect(state.occupiedFreeCellCount).toBe(
        state.freeCells.filter((card) => card !== null).length,
      );
    }
  });

  it("keeps a 128-bit hash synchronized through a sequence of moves", () => {
    const state = GameState.fromDeal(2026, 128);
    advanceFoundations(state);
    expect(state.hash).toHaveLength(32);
    expect(state.hash).not.toBe(GameState.fromDeal(2026).hash);

    for (let index = 0; index < 18; index += 1) {
      const moves = generateLegalMoves(state);
      if (moves.length === 0 || state.isSolved()) {
        break;
      }
      applyMove(state, moves[0]);
      advanceFoundations(state);
      expect(
        state.hash,
        `after ${JSON.stringify(moves[0])}`,
      ).toBe(GameState.fromSnapshot(state.toSnapshot(), 128).hash);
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

  it("can disable multi-card supermoves during move generation", () => {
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

    const withSupermoves = generateLegalMoves(state, { supermoves: true });
    const withoutSupermoves = generateLegalMoves(state, { supermoves: false });

    expect(
      withSupermoves.some(
        (move) =>
          move.type === "tableau-to-tableau" &&
          move.from === 0 &&
          move.to === 1 &&
          move.count === 3,
      ),
    ).toBe(true);
    expect(
      withoutSupermoves.every(
        (move) =>
          move.type !== "tableau-to-tableau" || move.count === 1,
      ),
    ).toBe(true);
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

  it("keeps legal foundation moves that are not safe to force", () => {
    const exposed = cardsFromText("3H 2H");
    const foundations = [3, 3, 1, 3];
    const foundationCards = new Set(
      foundations.flatMap((count, suit) =>
        Array.from({ length: count }, (_, rank) => suit * 13 + rank),
      ),
    );
    const columns = [exposed, ...Array.from({ length: 7 }, () => [] as number[])];
    for (const card of sortedDeck()) {
      if (!foundationCards.has(card) && !exposed.includes(card)) {
        columns[(card % 7) + 1].push(card);
      }
    }
    const state = GameState.fromSnapshot(
      snapshot(
        columns,
        [null, null, null, null],
        foundations,
      ),
    );

    const moves = advanceSafeFoundations(state);

    expect(moves).toEqual([{ type: "tableau-to-foundation", from: 0 }]);
    expect(state.columns[0].map(cardCode)).toEqual(["3H"]);
    expect(state.foundations).toEqual([3, 3, 2, 3]);
  });

  it("undoes moves and automatic foundation moves exactly", () => {
    for (const seed of [1, 11, 42]) {
      for (const hashBits of [64, 128] as const) {
        const state = GameState.fromDeal(seed, hashBits);
        advanceFoundations(state);
        const originalSnapshot = state.toSnapshot();
        const originalHash = state.hash;
        const originalFoundationCount = state.foundationCount;
        const originalEmptyColumnCount = state.emptyColumnCount;
        const originalOccupiedFreeCellCount = state.occupiedFreeCellCount;

        for (const move of generateLegalMoves(state, { supermoves: true })) {
          const applications: AppliedMove[] = [
            {
              move,
              cards: applyKnownLegalMove(state, move),
            },
          ];
          advanceFoundationsInPlace(state, undefined, applications);
          undoAppliedMoves(state, applications);

          expect(state.toSnapshot(), JSON.stringify(move)).toEqual(originalSnapshot);
          expect(state.hash).toBe(originalHash);
          expect(state.foundationCount).toBe(originalFoundationCount);
          expect(state.emptyColumnCount).toBe(originalEmptyColumnCount);
          expect(state.occupiedFreeCellCount).toBe(originalOccupiedFreeCellCount);
        }
      }
    }
  });
});

describe("search", () => {
  it("honors an absolute wall-clock deadline", () => {
    const state = GameState.fromDeal(2);
    const result = solveFromState(state, {
      maxExpanded: 1_000_000,
      deadline: Date.now() - 1,
    });

    expect(result.status).toBe("limit");
    expect(result.limitReason).toBe("time-limit");
    expect(result.expanded).toBe(0);
  });

  it("treats zero maxExpanded as unlimited", () => {
    const state = GameState.fromDeal(1);
    advanceFoundations(state);
    const result = solveFromState(state, {
      maxExpanded: 0,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    expect(result.expanded).toBeGreaterThan(0);
  });

  it("treats a zero per-mode time limit as unlimited", () => {
    expect(deadlineForTimeLimit(1_000, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(deadlineForTimeLimit(1_000, 250)).toBe(1_250);
  });

  it("reports transposition-table exhaustion separately from other limits", () => {
    const state = GameState.fromDeal(1);
    advanceFoundations(state);
    const result = solveFromState(state, {
      maxExpanded: 0,
      maxTableEntries: 65_536,
      deadline: Date.now() + 5_000,
      optimal: true,
      supermoves: true,
    });

    expect(result.status).toBe("limit");
    expect(result.limitReason).toBe("table-capacity");
  });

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

  it("solves Microsoft seed 3470 with the default search weight", () => {
    const initialState = GameState.fromMicrosoftDeal(3470);
    const startSnapshot = initialState.toSnapshot();
    const state = initialState.clone();
    const prefix = advanceSafeFoundations(state);
    const result = solveFromState(state, {
      maxExpanded: 500_000,
      deadline: Date.now() + 10_000,
      supermoves: true,
    });

    expect(result.status).toBe("solved");
    expect(result.limitReason).toBeNull();
    expect(
      validateSolution(startSnapshot, [...prefix, ...result.moves]).valid,
    ).toBe(true);
  });

  it("uses one scratch state instead of cloning each frontier child", () => {
    const cloneSpy = vi.spyOn(GameState.prototype, "clone");
    try {
      const state = GameState.fromDeal(1);
      advanceFoundations(state);
      const result = solveFromState(state, {
        maxExpanded: 500_000,
        deadline: Date.now() + 5_000,
        supermoves: true,
      });

      expect(result.status).toBe("solved");
      expect(result.generated).toBeGreaterThan(100);
      expect(cloneSpy).toHaveBeenCalledTimes(2);
    } finally {
      cloneSpy.mockRestore();
    }
  });

  it("reports the number of visited states during search progress", () => {
    const state = GameState.fromDeal(2);
    advanceFoundations(state);
    const progressStatesSeen: number[] = [];
    const progressExpanded: number[] = [];
    const progressGenerated: number[] = [];
    const result = solveFromState(state, {
      maxExpanded: 50_000,
      deadline: Date.now() + 5_000,
      onProgress: (progress) => {
        progressExpanded.push(progress.expanded);
        progressGenerated.push(progress.generated);
        progressStatesSeen.push(progress.statesSeen);
      },
    });

    expect(result.status).toBe("solved");
    expect(progressStatesSeen.length).toBeGreaterThan(0);
    expect(progressStatesSeen.every((count) => count > 0)).toBe(true);
    expect(progressExpanded.every((count) => count > 0)).toBe(true);
    expect(progressGenerated.every((count) => count > 0)).toBe(true);
    expect(progressExpanded.at(-1)).toBeLessThanOrEqual(result.expanded);
    expect(progressGenerated.at(-1)).toBeLessThanOrEqual(result.generated);
    expect(progressExpanded.at(-1)).toBeGreaterThanOrEqual(256);
    expect(
      progressStatesSeen.every(
        (count, index) => index === 0 || count >= progressStatesSeen[index - 1],
      ),
    ).toBe(true);
    expect(progressStatesSeen.at(-1)).toBeLessThanOrEqual(result.statesSeen);
  });

  it("solves a complete generated deal with a 128-bit hash", () => {
    const baseline = GameState.fromDeal(1);
    const baselinePrefix = advanceFoundations(baseline);
    const baselineResult = solveFromState(baseline, {
      maxExpanded: 50_000,
      deadline: Date.now() + 5_000,
    });

    const state = GameState.fromDeal(1, 128);
    const prefix = advanceFoundations(state);
    const result = solveFromState(state, {
      maxExpanded: 50_000,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    expect(result.expanded).toBe(baselineResult.expanded);
    expect(result.statesSeen).toBe(baselineResult.statesSeen);
    expect(prefix.length + result.moves.length).toBe(
      baselinePrefix.length + baselineResult.moves.length,
    );
    const replay = GameState.fromDeal(1, 128);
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

  it("finds the same short solution with optimal A*", () => {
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

    const result = solveFromState(state.clone(), {
      optimal: true,
      maxExpanded: 20_000,
      deadline: Date.now() + 5_000,
    });

    expect(result.status).toBe("solved");
    expect(result.moves).toHaveLength(9);
  });
});

describe("headless benchmark statistics", () => {
  it("accumulates percentages and solved-game averages", () => {
    const accumulator = new BenchmarkAccumulator();
    const results: BenchmarkGameResult[] = [
      {
        seed: 1,
        outcome: "solvable",
        withSupermoves: {
          searchStatus: "solved",
          moves: 73,
          statesSeen: 1_000,
          timeTakenMs: 10,
        },
        withoutSupermoves: {
          searchStatus: "solved",
          moves: 91,
          statesSeen: 1_500,
          timeTakenMs: 20,
        },
      },
      {
        seed: 2,
        outcome: "solvable",
        withSupermoves: {
          searchStatus: "solved",
          moves: 89,
          statesSeen: 2_000,
          timeTakenMs: 30,
        },
        withoutSupermoves: {
          searchStatus: "solved",
          moves: 101,
          statesSeen: 2_500,
          timeTakenMs: 40,
        },
      },
      {
        seed: 3,
        outcome: "unbeatable",
        withSupermoves: {
          searchStatus: "exhausted",
          moves: null,
          statesSeen: 3_000,
          timeTakenMs: 50,
        },
        withoutSupermoves: {
          searchStatus: "exhausted",
          moves: null,
          statesSeen: 3_500,
          timeTakenMs: 60,
        },
      },
      {
        seed: 4,
        outcome: "unresolved",
        withSupermoves: {
          searchStatus: "limit",
          limitReason: "table-capacity",
          moves: null,
          statesSeen: 4_000,
          timeTakenMs: 70,
        },
        withoutSupermoves: {
          searchStatus: "limit",
          limitReason: "table-capacity",
          moves: null,
          statesSeen: 4_500,
          timeTakenMs: 80,
        },
      },
    ];
    results.forEach((result) => accumulator.add(result));

    const summary = accumulator.summary;
    expect(summary.games).toBe(4);
    expect(summary.solvable).toBe(2);
    expect(summary.unbeatable).toBe(1);
    expect(summary.unresolved).toBe(1);
    expect(summary.unresolvedByTableCapacity).toBe(1);
    expect(summary.unresolvedByMaxExpanded).toBe(0);
    expect(summary.unresolvedByTimeLimit).toBe(0);
    expect(summary.solvablePercent).toBe(50);
    expect(summary.unbeatablePercent).toBe(25);
    expect(summary.unresolvedPercent).toBe(25);
    expect(summary.averageStatesSeenWithSupermoves).toBe(2_500);
    expect(summary.averageStatesSeenWithoutSupermoves).toBe(3_000);
    expect(summary.minimumSupermoveMoveCount).toBe(73);
    expect(summary.averageSupermoveMoveCount).toBe(81);
    expect(summary.maximumSupermoveMoveCount).toBe(89);
    expect(summary.minimumSingleCardMoveCount).toBe(91);
    expect(summary.averageSingleCardMoveCount).toBe(96);
    expect(summary.maximumSingleCardMoveCount).toBe(101);
    expect(summary.averageSolveTimeWithSupermovesMs).toBe(20);
    expect(summary.averageSolveTimeWithoutSupermovesMs).toBe(30);
    expect(summary.averageAttemptTimeWithSupermovesMs).toBe(40);
    expect(summary.averageAttemptTimeWithoutSupermovesMs).toBe(50);
  });

  it("accumulates only the selected move mode", () => {
    const accumulator = new BenchmarkAccumulator();
    accumulator.add({
      seed: 5,
      outcome: "solvable",
      withSupermoves: null,
      withoutSupermoves: {
        searchStatus: "solved",
        moves: 104,
        statesSeen: 12_000,
        timeTakenMs: 25,
      },
    });

    const summary = accumulator.summary;
    expect(summary.games).toBe(1);
    expect(summary.solvedWithSupermoves).toBe(0);
    expect(summary.solvedWithoutSupermoves).toBe(1);
    expect(summary.averageStatesSeenWithSupermoves).toBe(0);
    expect(summary.averageStatesSeenWithoutSupermoves).toBe(12_000);
    expect(summary.minimumSupermoveMoveCount).toBe(0);
    expect(summary.averageSupermoveMoveCount).toBe(0);
    expect(summary.maximumSupermoveMoveCount).toBe(0);
    expect(summary.minimumSingleCardMoveCount).toBe(104);
    expect(summary.averageSingleCardMoveCount).toBe(104);
    expect(summary.maximumSingleCardMoveCount).toBe(104);
  });
});
