import { describe, expect, it } from "vitest";
import { cardCode, parseCard } from "../solver/cards";
import { GameState } from "../solver/state";
import {
  clearEditorPositionToFoundations,
  cloneEditorPosition,
  editorPositionFromSnapshot,
  moveEditorCard,
  moveEditorCardToColumnTop,
  validateEditorPosition,
  type EditorPosition,
} from "./position-editor";

function clearedEditor(): EditorPosition {
  return clearEditorPositionToFoundations(
    editorPositionFromSnapshot(GameState.fromDeal(1).toSnapshot()),
  );
}

function foundationSource(
  position: EditorPosition,
  suit: number,
  card: string,
) {
  return {
    kind: "foundation" as const,
    index: suit,
    cardIndex: position.foundations[suit].indexOf(parseCard(card)),
  };
}

describe("position editor operations", () => {
  it("starts from the supplied board and clears every card to its foundation", () => {
    const snapshot = GameState.fromMicrosoftDeal(12345).toSnapshot();
    const position = editorPositionFromSnapshot(snapshot);

    expect(position.columns).toEqual(snapshot.columns);
    expect(position.freeCells).toEqual(snapshot.freeCells);
    expect(position.foundations.map((cards) => cards.length)).toEqual([
      0, 0, 0, 0,
    ]);

    const cleared = clearEditorPositionToFoundations(position);
    expect(cleared.columns).toEqual([[], [], [], [], [], [], [], []]);
    expect(cleared.freeCells).toEqual([null, null, null, null]);
    expect(cleared.foundations.map((cards) => cards.length)).toEqual([
      13, 13, 13, 13,
    ]);

    const validation = validateEditorPosition(cleared);
    expect(validation.valid).toBe(true);
    expect(validation.snapshot?.foundations).toEqual([13, 13, 13, 13]);
    expect(validation.snapshot?.columns.flat()).toHaveLength(0);
  });

  it("moves one tableau card and inserts at the top, bottom, or between cards", () => {
    let position = clearedEditor();
    position = moveEditorCard(
      position,
      foundationSource(position, 0, "AC"),
      { kind: "column", index: 0 },
    );
    position = moveEditorCard(
      position,
      foundationSource(position, 0, "2C"),
      { kind: "column", index: 0, insertIndex: 0 },
    );
    position = moveEditorCard(
      position,
      foundationSource(position, 0, "3C"),
      { kind: "column", index: 0, insertIndex: 1 },
    );
    expect(position.columns[0].map(cardCode)).toEqual(["2C", "3C", "AC"]);

    position = moveEditorCard(
      position,
      { kind: "column", index: 0, cardIndex: 1 },
      { kind: "column", index: 1, insertIndex: 0 },
    );
    expect(position.columns[0].map(cardCode)).toEqual(["2C", "AC"]);
    expect(position.columns[1].map(cardCode)).toEqual(["3C"]);

    position = moveEditorCard(
      position,
      { kind: "column", index: 0, cardIndex: 0 },
      { kind: "column", index: 0, insertIndex: 2 },
    );
    expect(position.columns[0].map(cardCode)).toEqual(["AC", "2C"]);
  });

  it("stacks clicked cards onto a selected column in click order", () => {
    let position = clearedEditor();
    position = moveEditorCardToColumnTop(
      position,
      foundationSource(position, 2, "KH"),
     2,
    );
    position = moveEditorCardToColumnTop(
      position,
      foundationSource(position, 1, "AD"),
     2,
    );
    position = moveEditorCard(
      position,
      foundationSource(position, 0, "7C"),
      { kind: "freecell", index: 0 },
    );
    position = moveEditorCardToColumnTop(
      position,
      { kind: "freecell", index: 0 },
      2,
    );
    position = moveEditorCardToColumnTop(
      position,
      { kind: "column", index: 2, cardIndex: 0 },
      2,
    );

    expect(position.columns[2].map(cardCode)).toEqual(["AD", "7C", "KH"]);
    expect(position.freeCells[0]).toBeNull();
  });

  it("clears import-unknown metadata when a card is moved by clicking", () => {
    let position = clearedEditor();
    const nineOfSpades = parseCard("9S");
    position.unknownCards = [nineOfSpades];

    position = moveEditorCardToColumnTop(
      position,
      foundationSource(position, 3, "9S"),
      6,
    );

    expect(position.columns[6]).toEqual([nineOfSpades]);
    expect(position.unknownCards).toEqual([]);
  });

  it("supports free cells and foundation-to-tableau workflow", () => {
    let position = clearedEditor();
    position = moveEditorCard(
      position,
      foundationSource(position, 1, "KD"),
      { kind: "freecell", index: 2 },
    );
    expect(position.freeCells[2]).toBe(parseCard("KD"));

    position = moveEditorCard(
      position,
      { kind: "freecell", index: 2 },
      { kind: "column", index: 7, insertIndex: 0 },
    );
    expect(position.freeCells[2]).toBeNull();
    expect(position.columns[7].map(cardCode)).toEqual(["KD"]);
  });

  it("clears an import-unknown marker when the user moves that card", () => {
    let position = clearedEditor();
    const sixOfHearts = parseCard("6H");
    position.unknownCards = [sixOfHearts];

    position = moveEditorCard(
      position,
      foundationSource(position, 2, "6H"),
      { kind: "column", index: 2 },
    );

    expect(position.columns[2]).toEqual([sixOfHearts]);
    expect(position.unknownCards).not.toContain(sixOfHearts);
  });

  it("returns a card dropped on any foundation to its sorted suit row", () => {
    let position = clearedEditor();
    position = moveEditorCard(
      position,
      foundationSource(position, 2, "6H"),
      { kind: "column", index: 0 },
    );

    const invalid = validateEditorPosition(position);
    expect(invalid.valid).toBe(false);
    expect(invalid.message).toBe(
      "Hearts foundation has the 7♥ but is missing the 6♥.",
    );

    position = moveEditorCard(
      position,
      { kind: "column", index: 0, cardIndex: 0 },
      { kind: "foundation", index: 0 },
    );
    expect(position.foundations[2].map(cardCode)).toEqual([
      "AH",
      "2H",
      "3H",
      "4H",
      "5H",
      "6H",
      "7H",
      "8H",
      "9H",
      "10H",
      "JH",
      "QH",
      "KH",
    ]);
    expect(validateEditorPosition(position).valid).toBe(true);
  });

  it("reports concise structural problems without requiring legal tableau runs", () => {
    const position = cloneEditorPosition(clearedEditor());
    position.columns[0].push(position.foundations[0][0]);

    const duplicate = validateEditorPosition(position);
    expect(duplicate.valid).toBe(false);
    expect(duplicate.message).toBe("A♣ appears in more than one place.");

    const missing = cloneEditorPosition(clearedEditor());
    missing.foundations[0] = missing.foundations[0].filter(
      (card) => cardCode(card) !== "5C",
    );
    missing.columns[0].push(parseCard("5C"));
    const missingValidation = validateEditorPosition(missing);
    expect(missingValidation.valid).toBe(false);
    expect(missingValidation.message).toContain("Clubs foundation has the");
    expect(missingValidation.message).toContain("but is missing the 5♣.");
  });
});
