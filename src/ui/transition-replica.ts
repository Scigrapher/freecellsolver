import { cardCode, type Card } from "../solver/cards";

export interface TransitionReplicaTopRow {
  freeCells: string;
  foundations: string;
}

/**
 * Builds the overlay's replica top row. Every free cell and every foundation
 * always emits a sized `.slot-card-wrap`, even when it holds no moving card.
 * An empty `.top-slot-grid` collapses the replica top row, which shifts the
 * replica tableau grid above the real one and draws source clones on the wrong
 * card. `renderCard` renders the visible clone markup for a moving card.
 */
export function transitionReplicaTopRowCells(
  freeCells: ReadonlyArray<Card | null>,
  foundationCounts: ReadonlyArray<number>,
  wanted: ReadonlySet<string>,
  renderCard: (card: Card, className: string) => string,
): TransitionReplicaTopRow {
  const freeCellCells = freeCells
    .map((card, index) => {
      if (card === null || !wanted.has(cardCode(card))) {
        return `<div class="slot-card-wrap" style="grid-column:${index + 1}" aria-hidden="true"></div>`;
      }
      return `<div class="slot-card-wrap move-transition-source-card" style="grid-column:${index + 1}" aria-hidden="true">${renderCard(card, "freecell-card")}</div>`;
    })
    .join("");

  const foundationCells = foundationCounts
    .map((count, suit) => {
      const stack = Array.from(
        { length: count },
        (_, rank) => suit * 13 + rank,
      )
        .filter((card) => wanted.has(cardCode(card)))
        .map(
          (card) =>
            `<div class="foundation-card-wrap move-transition-source-card" aria-hidden="true">${renderCard(card, "foundation-card")}</div>`,
        )
        .join("");
      return `<div class="slot-card-wrap" style="grid-column:${suit + 1}" aria-hidden="true">${stack}</div>`;
    })
    .join("");

  return { freeCells: freeCellCells, foundations: foundationCells };
}
