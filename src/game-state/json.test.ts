import { describe, expect, it } from "vitest";
import { SUITS, cardCode } from "../solver/cards";
import { GameState } from "../solver/state";
import {
  GAME_STATE_ORIENTATION,
  GAME_STATE_SCHEMA_VERSION,
  gameStateSummary,
  isPotentialGameStateJson,
  looksLikeGameStateJson,
  parseGameStateJson,
  validateGameStateDocument,
  type GameStateJsonV1,
} from "./json";

function openingDocument(dealNumber = 1): GameStateJsonV1 {
  const snapshot = GameState.fromMicrosoftDeal(dealNumber).toSnapshot();
  return {
    schemaVersion: GAME_STATE_SCHEMA_VERSION,
    orientation: GAME_STATE_ORIENTATION,
    metadata: {
      dealNumber,
      source: "Microsoft FreeCell",
      notes: "Opening position from the Microsoft deck generator.",
    },
    tableaus: snapshot.columns.map((column) => column.map(cardCode)),
    freeCells: snapshot.freeCells.map((card) =>
      card === null ? null : cardCode(card),
    ),
    foundations: SUITS.map((_, suit) =>
      Array.from({ length: snapshot.foundations[suit] }, (__, rank) =>
        cardCode(suit * 13 + rank),
      ),
    ),
  };
}

describe("FreeCell game-state JSON v1", () => {
  it("parses a complete opening state and applies it as a GameState", () => {
    const document = openingDocument(4885659);
    const result = parseGameStateJson(JSON.stringify(document));

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.snapshot).not.toBeNull();
    expect(GameState.fromSnapshot(result.snapshot!).hash).toBe(
      GameState.fromMicrosoftDeal(4885659).hash,
    );
  });

  it("accepts a legal in-progress position with partial foundations", () => {
    const document = openingDocument();
    const aceOfClubs = "AC";
    const column = document.tableaus.findIndex((pile) =>
      pile.includes(aceOfClubs),
    );
    const index = document.tableaus[column].indexOf(aceOfClubs);
    document.tableaus[column].splice(index, 1);
    document.foundations[0].push(aceOfClubs);

    const result = validateGameStateDocument(document);
    expect(result.valid).toBe(true);
    expect(result.snapshot?.foundations).toEqual([1, 0, 0, 0]);
  });

  it("reports malformed JSON and unsupported versions actionably", () => {
    expect(parseGameStateJson("{ nope").errors[0].message).toContain(
      "is not valid JSON",
    );
    const document = { ...openingDocument(), schemaVersion: "v2" };
    const result = validateGameStateDocument(document);
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatchObject({ path: "schemaVersion" });
  });

  it("rejects wrong tableau, free-cell, and foundation pile counts", () => {
    const document = openingDocument();
    document.tableaus.pop();
    document.freeCells.pop();
    document.foundations.pop();
    const result = validateGameStateDocument(document);
    expect(result.errors.map((error) => error.path)).toEqual(
      expect.arrayContaining(["tableaus", "freeCells", "foundations"]),
    );
  });

  it("rejects invalid tokens and duplicate cards with paths", () => {
    const document = openingDocument();
    document.tableaus[0][0] = "11C";
    const duplicate = document.tableaus[1][0];
    document.freeCells[0] = duplicate;
    const result = validateGameStateDocument(document);
    const messages = result.errors.map(
      (error) => `${error.path}: ${error.message}`,
    );
    expect(result.valid).toBe(false);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining("tableaus[0][0]"),
        expect.stringContaining("freeCells[0]"),
        expect.stringContaining("duplicates"),
      ]),
    );
  });

  it("rejects gaps and wrong-suit cards in foundations", () => {
    const document = openingDocument();
    document.foundations[0] = ["2C"];
    const result = validateGameStateDocument(document);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "foundations[0][0]",
          message: expect.stringContaining("must be AC"),
        }),
      ]),
    );

    const wrongSuit = openingDocument();
    wrongSuit.foundations[1] = ["AC"];
    const wrongSuitResult = validateGameStateDocument(wrongSuit);
    expect(wrongSuitResult.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "foundations[1][0]",
          message: expect.stringContaining("must belong to the D foundation"),
        }),
      ]),
    );
  });

  it("detects paste candidates and produces a concise summary", () => {
    const text = JSON.stringify(openingDocument(4885659));
    expect(isPotentialGameStateJson(text)).toBe(true);
    expect(looksLikeGameStateJson(text)).toBe(true);
    expect(looksLikeGameStateJson('{"hello":"world"}')).toBe(false);

    const result = parseGameStateJson(text);
    expect(gameStateSummary(result.gameState!)).toContain(
      "Microsoft deal #4885659",
    );
  });
});
