import {
  CARD_COUNT,
  microsoftFreeCellDeck,
  rankOf,
  shuffledDeck,
  suitOf,
  type Card,
} from "./cards";
import {
  addHash,
  columnHash,
  hashKey,
  subtractHash,
  xorHash,
  ZOBRIST,
  type Hash64,
} from "./zobrist";

export interface PositionSnapshot {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: number[];
}

export class GameState {
  readonly columns: Card[][];
  readonly freeCells: Array<Card | null>;
  readonly foundations: number[];

  private columnHashes: Hash64[];
  private columnSumLo = 0;
  private columnSumHi = 0;
  private sideHashLo = 0;
  private sideHashHi = 0;
  private stateHashLo = 0;
  private stateHashHi = 0;

  private constructor(
    columns: Card[][],
    freeCells: Array<Card | null>,
    foundations: number[],
  ) {
    this.columns = columns;
    this.freeCells = freeCells;
    this.foundations = foundations;
    this.columnHashes = this.columns.map(columnHash);
    this.rebuildHash();
  }

  static fromSnapshot(snapshot: PositionSnapshot): GameState {
    validateSnapshot(snapshot);
    return new GameState(
      snapshot.columns.map((column) => [...column]),
      [...snapshot.freeCells],
      [...snapshot.foundations],
    );
  }

  static fromDeal(seed?: number): GameState {
    const deck = shuffledDeck(seed);
    const columns = Array.from({ length: 8 }, () => [] as Card[]);
    deck.forEach((card, index) => {
      columns[index % 8].push(card);
    });
    return new GameState(columns, Array<Card | null>(4).fill(null), [0, 0, 0, 0]);
  }

  static fromMicrosoftDeal(seed: number): GameState {
    const deck = microsoftFreeCellDeck(seed);
    const columns = Array.from({ length: 8 }, () => [] as Card[]);
    deck.forEach((card, index) => {
      columns[index % 8].push(card);
    });
    return new GameState(columns, Array<Card | null>(4).fill(null), [0, 0, 0, 0]);
  }

  get hashLo(): number {
    return this.stateHashLo;
  }

  get hashHi(): number {
    return this.stateHashHi;
  }

  get hash(): string {
    return hashKey(this.stateHashLo, this.stateHashHi);
  }

  get foundationCount(): number {
    return this.foundations.reduce((sum, count) => sum + count, 0);
  }

  get emptyColumnCount(): number {
    return this.columns.reduce((count, column) => count + (column.length === 0 ? 1 : 0), 0);
  }

  get occupiedFreeCellCount(): number {
    return this.freeCells.reduce<number>((count, card) => count + (card === null ? 0 : 1), 0);
  }

  isSolved(): boolean {
    return this.foundationCount === CARD_COUNT;
  }

  clone(): GameState {
    const clone = new GameState(
      this.columns.map((column) => [...column]),
      [...this.freeCells],
      [...this.foundations],
    );
    clone.columnHashes = this.columnHashes.map((hash) => ({ ...hash }));
    clone.columnSumLo = this.columnSumLo;
    clone.columnSumHi = this.columnSumHi;
    clone.sideHashLo = this.sideHashLo;
    clone.sideHashHi = this.sideHashHi;
    clone.stateHashLo = this.stateHashLo;
    clone.stateHashHi = this.stateHashHi;
    return clone;
  }

  toSnapshot(): PositionSnapshot {
    return {
      columns: this.columns.map((column) => [...column]),
      freeCells: [...this.freeCells],
      foundations: [...this.foundations],
    };
  }

  updateColumnHash(columnIndex: number): void {
    const previous = this.columnHashes[columnIndex];
    const next = columnHash(this.columns[columnIndex]);
    this.replaceColumnHash(columnIndex, previous, next);
  }

  applyColumnHashDelta(columnIndex: number, deltaLo: number, deltaHi: number): void {
    const previous = this.columnHashes[columnIndex];
    const next = {
      lo: (previous.lo ^ deltaLo) >>> 0,
      hi: (previous.hi ^ deltaHi) >>> 0,
    };
    this.replaceColumnHash(columnIndex, previous, next);
  }

  private replaceColumnHash(columnIndex: number, previous: Hash64, next: Hash64): void {
    const sum = { lo: this.columnSumLo, hi: this.columnSumHi };
    subtractHash(sum, previous);
    addHash(sum, next);
    this.columnSumLo = sum.lo;
    this.columnSumHi = sum.hi;
    this.columnHashes[columnIndex] = next;
    this.recombineHash();
  }

  toggleFreeCellHash(card: Card): void {
    const side = { lo: this.sideHashLo, hi: this.sideHashHi };
    xorHash(side, ZOBRIST.freeCell(card));
    this.sideHashLo = side.lo;
    this.sideHashHi = side.hi;
    this.recombineHash();
  }

  toggleFoundationHash(card: Card): void {
    const side = { lo: this.sideHashLo, hi: this.sideHashHi };
    xorHash(side, ZOBRIST.foundation(card));
    this.sideHashLo = side.lo;
    this.sideHashHi = side.hi;
    this.recombineHash();
  }

  private rebuildHash(): void {
    const sum = { lo: 0, hi: 0 };
    for (const column of this.columnHashes) {
      addHash(sum, column);
    }
    this.columnSumLo = sum.lo;
    this.columnSumHi = sum.hi;

    const side = { lo: 0, hi: 0 };
    for (const card of this.freeCells) {
      if (card !== null) {
        xorHash(side, ZOBRIST.freeCell(card));
      }
    }
    for (let suit = 0; suit < 4; suit += 1) {
      for (let rank = 0; rank < this.foundations[suit]; rank += 1) {
        xorHash(side, ZOBRIST.foundation(suit * 13 + rank));
      }
    }
    this.sideHashLo = side.lo;
    this.sideHashHi = side.hi;
    this.recombineHash();
  }

  private recombineHash(): void {
    this.stateHashLo = (this.columnSumLo ^ this.sideHashLo) >>> 0;
    this.stateHashHi = (this.columnSumHi ^ this.sideHashHi) >>> 0;
  }
}

export function validateSnapshot(snapshot: PositionSnapshot): void {
  if (snapshot.columns.length !== 8) {
    throw new Error("A FreeCell position must have exactly 8 tableau columns.");
  }
  if (snapshot.freeCells.length !== 4) {
    throw new Error("A FreeCell position must have exactly 4 free cells.");
  }
  if (snapshot.foundations.length !== 4) {
    throw new Error("A FreeCell position must have exactly 4 foundations.");
  }

  const seen = new Uint8Array(CARD_COUNT);
  const addCard = (card: Card, source: string) => {
    if (!Number.isInteger(card) || card < 0 || card >= CARD_COUNT) {
      throw new Error(`${source} contains an invalid card identifier.`);
    }
    if (seen[card]) {
      throw new Error(`Duplicate card ${card} in ${source}.`);
    }
    seen[card] = 1;
  };

  snapshot.columns.forEach((column, columnIndex) => {
    column.forEach((card) => addCard(card, `column ${columnIndex + 1}`));
  });
  snapshot.freeCells.forEach((card) => {
    if (card !== null) {
      addCard(card, "the free cells");
    }
  });
  snapshot.foundations.forEach((count, suit) => {
    if (!Number.isInteger(count) || count < 0 || count > 13) {
      throw new Error("Foundation counts must be integers from 0 through 13.");
    }
    for (let rank = 0; rank < count; rank += 1) {
      addCard(suit * 13 + rank, "the foundations");
    }
  });

  const total = seen.reduce((sum, present) => sum + present, 0);
  if (total !== CARD_COUNT) {
    throw new Error(`The position contains ${total} cards; exactly 52 are required.`);
  }
}

export function cardCanEnterFoundation(card: Card, foundations: readonly number[]): boolean {
  return rankOf(card) === foundations[suitOf(card)];
}
