import { describe, expect, it } from "vitest";
import { parseCard } from "../solver/cards";
import { transitionReplicaTopRowCells } from "./transition-replica";

const renderCard = (card: number, className: string) =>
  `<div class="playing-card ${className}" data-test-card="${card}"></div>`;

function cellCount(markup: string): number {
  return (markup.match(/class="slot-card-wrap/g) ?? []).length;
}

describe("transition replica top row", () => {
  it("keeps one sized cell per free cell and foundation when nothing moves", () => {
    const topRow = transitionReplicaTopRowCells(
      [null, null, null, null],
      [0, 0, 0, 0],
      new Set(),
      renderCard,
    );

    // An empty grid would collapse the replica top row and shift the replica
    // tableau grid above the real board, so every slot must keep its cell.
    expect(cellCount(topRow.freeCells)).toBe(4);
    expect(cellCount(topRow.foundations)).toBe(4);
    expect(topRow.freeCells).not.toContain("move-transition-source-card");
    expect(topRow.foundations).not.toContain("move-transition-source-card");
  });

  it("keeps every foundation cell even when only one suit has cards", () => {
    const topRow = transitionReplicaTopRowCells(
      [null, null, null, null],
      [0, 0, 1, 0],
      new Set(),
      renderCard,
    );

    expect(cellCount(topRow.foundations)).toBe(4);
  });

  it("renders a source clone in a free cell without removing other cells", () => {
    const card = parseCard("9H");
    const topRow = transitionReplicaTopRowCells(
      [card, null, null, null],
      [0, 0, 0, 0],
      new Set(["9H"]),
      renderCard,
    );

    expect(cellCount(topRow.freeCells)).toBe(4);
    expect(topRow.freeCells).toContain("move-transition-source-card");
    expect(topRow.freeCells).toContain('data-test-card="' + card + '"');
    expect(topRow.freeCells).toContain("grid-column:1");
  });

  it("renders a source clone on its foundation stack", () => {
    const twoOfClubs = 1;
    const topRow = transitionReplicaTopRowCells(
      [null, null, null, null],
      [2, 0, 0, 0],
      new Set(["2C"]),
      renderCard,
    );

    expect(cellCount(topRow.foundations)).toBe(4);
    expect(topRow.foundations).toContain("foundation-card-wrap");
    expect(topRow.foundations).toContain(
      'data-test-card="' + twoOfClubs + '"',
    );
  });
});
