import {
  CARD_COUNT,
  microsoftFreeCellDeck,
  rankOf,
  shuffledDeck,
  suitOf,
  type Card,
} from "./cards";
import {
  columnHash,
  columnHash128,
  hashKey,
  hashKey128,
  ZOBRIST,
  ZOBRIST_SECONDARY,
  type HashBits,
} from "./zobrist";

export interface PositionSnapshot {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: number[];
}

export class GameState {
  readonly hashBits: HashBits;
  readonly columns: Card[][];
  readonly freeCells: Array<Card | null>;
  readonly foundations: number[];

  private readonly columnHashLo = new Uint32Array(8);
  private readonly columnHashHi = new Uint32Array(8);
  private readonly columnHashLo2 = new Uint32Array(8);
  private readonly columnHashHi2 = new Uint32Array(8);
  private columnSumLo = 0;
  private columnSumHi = 0;
  private columnSumLo2 = 0;
  private columnSumHi2 = 0;
  private sideHashLo = 0;
  private sideHashHi = 0;
  private sideHashLo2 = 0;
  private sideHashHi2 = 0;
  private stateHashLo = 0;
  private stateHashHi = 0;
  private stateHashLo2 = 0;
  private stateHashHi2 = 0;
  private foundationCountValue = 0;
  private emptyColumnCountValue = 0;
  private occupiedFreeCellCountValue = 0;

  private constructor(
    columns: Card[][],
    freeCells: Array<Card | null>,
    foundations: number[],
    hashBits: HashBits = 64,
    initializeHashes = true,
    foundationCount?: number,
    emptyColumnCount?: number,
    occupiedFreeCellCount?: number,
  ) {
    this.hashBits = hashBits;
    this.columns = columns;
    this.freeCells = freeCells;
    this.foundations = foundations;
    if (
      foundationCount !== undefined &&
      emptyColumnCount !== undefined &&
      occupiedFreeCellCount !== undefined
    ) {
      this.foundationCountValue = foundationCount;
      this.emptyColumnCountValue = emptyColumnCount;
      this.occupiedFreeCellCountValue = occupiedFreeCellCount;
    } else {
      this.rebuildCounters();
    }
    if (initializeHashes) {
      this.rebuildHash();
    }
  }

  static fromSnapshot(
    snapshot: PositionSnapshot,
    hashBits: HashBits = 64,
  ): GameState {
    validateSnapshot(snapshot);
    return new GameState(
      snapshot.columns.map((column) => [...column]),
      [...snapshot.freeCells],
      [...snapshot.foundations],
      hashBits,
    );
  }

  static fromDeal(seed?: number, hashBits: HashBits = 64): GameState {
    const deck = shuffledDeck(seed);
    const columns = Array.from({ length: 8 }, () => [] as Card[]);
    deck.forEach((card, index) => {
      columns[index % 8].push(card);
    });
    return new GameState(
      columns,
      Array<Card | null>(4).fill(null),
      [0, 0, 0, 0],
      hashBits,
    );
  }

  static fromMicrosoftDeal(seed: number, hashBits: HashBits = 64): GameState {
    const deck = microsoftFreeCellDeck(seed);
    const columns = Array.from({ length: 8 }, () => [] as Card[]);
    deck.forEach((card, index) => {
      columns[index % 8].push(card);
    });
    return new GameState(
      columns,
      Array<Card | null>(4).fill(null),
      [0, 0, 0, 0],
      hashBits,
    );
  }

  get hashLo(): number {
    return this.stateHashLo;
  }

  get hashHi(): number {
    return this.stateHashHi;
  }

  get hashLo2(): number {
    return this.stateHashLo2;
  }

  get hashHi2(): number {
    return this.stateHashHi2;
  }

  get hash(): string {
    return this.hashBits === 128
      ? hashKey128(
          this.stateHashLo,
          this.stateHashHi,
          this.stateHashLo2,
          this.stateHashHi2,
        )
      : hashKey(this.stateHashLo, this.stateHashHi);
  }

  get foundationCount(): number {
    return this.foundationCountValue;
  }

  get emptyColumnCount(): number {
    return this.emptyColumnCountValue;
  }

  get occupiedFreeCellCount(): number {
    return this.occupiedFreeCellCountValue;
  }

  isSolved(): boolean {
    return this.foundationCount === CARD_COUNT;
  }

  clone(): GameState {
    const clone = new GameState(
      this.columns.map((column) => [...column]),
      [...this.freeCells],
      [...this.foundations],
      this.hashBits,
      false,
      this.foundationCountValue,
      this.emptyColumnCountValue,
      this.occupiedFreeCellCountValue,
    );
    clone.columnHashLo.set(this.columnHashLo);
    clone.columnHashHi.set(this.columnHashHi);
    clone.columnHashLo2.set(this.columnHashLo2);
    clone.columnHashHi2.set(this.columnHashHi2);
    clone.columnSumLo = this.columnSumLo;
    clone.columnSumHi = this.columnSumHi;
    clone.columnSumLo2 = this.columnSumLo2;
    clone.columnSumHi2 = this.columnSumHi2;
    clone.sideHashLo = this.sideHashLo;
    clone.sideHashHi = this.sideHashHi;
    clone.sideHashLo2 = this.sideHashLo2;
    clone.sideHashHi2 = this.sideHashHi2;
    clone.stateHashLo = this.stateHashLo;
    clone.stateHashHi = this.stateHashHi;
    clone.stateHashLo2 = this.stateHashLo2;
    clone.stateHashHi2 = this.stateHashHi2;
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
    if (this.hashBits === 128) {
      const next = columnHash128(this.columns[columnIndex]);
      this.replaceColumnHash(
        columnIndex,
        next.lo,
        next.hi,
        next.lo2,
        next.hi2,
      );
    } else {
      const next = columnHash(this.columns[columnIndex]);
      this.replaceColumnHash(columnIndex, next.lo, next.hi);
    }
  }

  applyColumnHashDelta(
    columnIndex: number,
    deltaLo: number,
    deltaHi: number,
    deltaLo2 = 0,
    deltaHi2 = 0,
  ): void {
    this.replaceColumnHash(
      columnIndex,
      (this.columnHashLo[columnIndex] ^ deltaLo) >>> 0,
      (this.columnHashHi[columnIndex] ^ deltaHi) >>> 0,
      (this.columnHashLo2[columnIndex] ^ deltaLo2) >>> 0,
      (this.columnHashHi2[columnIndex] ^ deltaHi2) >>> 0,
    );
  }

  adjustEmptyColumnCount(delta: number): void {
    this.emptyColumnCountValue += delta;
  }

  adjustOccupiedFreeCellCount(delta: number): void {
    this.occupiedFreeCellCountValue += delta;
  }

  incrementFoundationCount(): void {
    this.foundationCountValue += 1;
  }

  adjustFoundationCount(delta: number): void {
    this.foundationCountValue += delta;
  }

  private replaceColumnHash(
    columnIndex: number,
    nextLo: number,
    nextHi: number,
    nextLo2 = 0,
    nextHi2 = 0,
  ): void {
    const previousLo = this.columnHashLo[columnIndex];
    const previousHi = this.columnHashHi[columnIndex];

    const oldLo = this.columnSumLo;
    this.columnSumLo = (oldLo - previousLo) >>> 0;
    this.columnSumHi =
      (this.columnSumHi - previousHi - (oldLo < previousLo ? 1 : 0)) >>> 0;

    const lowSum = this.columnSumLo + nextLo;
    this.columnSumLo = lowSum >>> 0;
    this.columnSumHi =
      (this.columnSumHi + nextHi + (lowSum > 0xffffffff ? 1 : 0)) >>> 0;

    this.columnHashLo[columnIndex] = nextLo;
    this.columnHashHi[columnIndex] = nextHi;
    if (this.hashBits === 128) {
      const previousLo2 = this.columnHashLo2[columnIndex];
      const previousHi2 = this.columnHashHi2[columnIndex];

      const oldLo2 = this.columnSumLo2;
      this.columnSumLo2 = (oldLo2 - previousLo2) >>> 0;
      this.columnSumHi2 =
        (this.columnSumHi2 - previousHi2 - (oldLo2 < previousLo2 ? 1 : 0)) >>> 0;

      const lowSum2 = this.columnSumLo2 + nextLo2;
      this.columnSumLo2 = lowSum2 >>> 0;
      this.columnSumHi2 =
        (this.columnSumHi2 + nextHi2 + (lowSum2 > 0xffffffff ? 1 : 0)) >>> 0;

      this.columnHashLo2[columnIndex] = nextLo2;
      this.columnHashHi2[columnIndex] = nextHi2;
    }
    this.recombineHash();
  }

  toggleFreeCellHash(card: Card): void {
    this.sideHashLo = (this.sideHashLo ^ ZOBRIST.freeCellLo[card]) >>> 0;
    this.sideHashHi = (this.sideHashHi ^ ZOBRIST.freeCellHi[card]) >>> 0;
    if (this.hashBits === 128) {
      this.sideHashLo2 =
        (this.sideHashLo2 ^ ZOBRIST_SECONDARY.freeCellLo[card]) >>> 0;
      this.sideHashHi2 =
        (this.sideHashHi2 ^ ZOBRIST_SECONDARY.freeCellHi[card]) >>> 0;
    }
    this.recombineHash();
  }

  toggleFoundationHash(card: Card): void {
    this.sideHashLo = (this.sideHashLo ^ ZOBRIST.foundationLo[card]) >>> 0;
    this.sideHashHi = (this.sideHashHi ^ ZOBRIST.foundationHi[card]) >>> 0;
    if (this.hashBits === 128) {
      this.sideHashLo2 =
        (this.sideHashLo2 ^ ZOBRIST_SECONDARY.foundationLo[card]) >>> 0;
      this.sideHashHi2 =
        (this.sideHashHi2 ^ ZOBRIST_SECONDARY.foundationHi[card]) >>> 0;
    }
    this.recombineHash();
  }

  private rebuildCounters(): void {
    this.foundationCountValue = this.foundations.reduce(
      (sum, count) => sum + count,
      0,
    );
    this.emptyColumnCountValue = this.columns.reduce(
      (count, column) => count + (column.length === 0 ? 1 : 0),
      0,
    );
    this.occupiedFreeCellCountValue = this.freeCells.reduce<number>(
      (count, card) => count + (card === null ? 0 : 1),
      0,
    );
  }

  private rebuildHash(): void {
    this.columnSumLo = 0;
    this.columnSumHi = 0;
    this.columnSumLo2 = 0;
    this.columnSumHi2 = 0;
    for (let column = 0; column < this.columns.length; column += 1) {
      if (this.hashBits === 128) {
        const hash = columnHash128(this.columns[column]);
        this.columnHashLo[column] = hash.lo;
        this.columnHashHi[column] = hash.hi;
        const lowSum = this.columnSumLo + hash.lo;
        this.columnSumLo = lowSum >>> 0;
        this.columnSumHi =
          (this.columnSumHi + hash.hi + (lowSum > 0xffffffff ? 1 : 0)) >>> 0;

        this.columnHashLo2[column] = hash.lo2;
        this.columnHashHi2[column] = hash.hi2;
        const lowSum2 = this.columnSumLo2 + hash.lo2;
        this.columnSumLo2 = lowSum2 >>> 0;
        this.columnSumHi2 =
          (this.columnSumHi2 + hash.hi2 + (lowSum2 > 0xffffffff ? 1 : 0)) >>> 0;
      } else {
        const hash = columnHash(this.columns[column]);
        this.columnHashLo[column] = hash.lo;
        this.columnHashHi[column] = hash.hi;
        const lowSum = this.columnSumLo + hash.lo;
        this.columnSumLo = lowSum >>> 0;
        this.columnSumHi =
          (this.columnSumHi + hash.hi + (lowSum > 0xffffffff ? 1 : 0)) >>> 0;
      }
    }

    this.sideHashLo = 0;
    this.sideHashHi = 0;
    this.sideHashLo2 = 0;
    this.sideHashHi2 = 0;
    for (const card of this.freeCells) {
      if (card !== null) {
        this.sideHashLo = (this.sideHashLo ^ ZOBRIST.freeCellLo[card]) >>> 0;
        this.sideHashHi = (this.sideHashHi ^ ZOBRIST.freeCellHi[card]) >>> 0;
        if (this.hashBits === 128) {
          this.sideHashLo2 =
            (this.sideHashLo2 ^ ZOBRIST_SECONDARY.freeCellLo[card]) >>> 0;
          this.sideHashHi2 =
            (this.sideHashHi2 ^ ZOBRIST_SECONDARY.freeCellHi[card]) >>> 0;
        }
      }
    }
    for (let suit = 0; suit < 4; suit += 1) {
      for (let rank = 0; rank < this.foundations[suit]; rank += 1) {
        const card = suit * 13 + rank;
        this.sideHashLo = (this.sideHashLo ^ ZOBRIST.foundationLo[card]) >>> 0;
        this.sideHashHi = (this.sideHashHi ^ ZOBRIST.foundationHi[card]) >>> 0;
        if (this.hashBits === 128) {
          this.sideHashLo2 =
            (this.sideHashLo2 ^ ZOBRIST_SECONDARY.foundationLo[card]) >>> 0;
          this.sideHashHi2 =
            (this.sideHashHi2 ^ ZOBRIST_SECONDARY.foundationHi[card]) >>> 0;
        }
      }
    }
    this.recombineHash();
  }

  private recombineHash(): void {
    this.stateHashLo = (this.columnSumLo ^ this.sideHashLo) >>> 0;
    this.stateHashHi = (this.columnSumHi ^ this.sideHashHi) >>> 0;
    this.stateHashLo2 = (this.columnSumLo2 ^ this.sideHashLo2) >>> 0;
    this.stateHashHi2 = (this.columnSumHi2 ^ this.sideHashHi2) >>> 0;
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
