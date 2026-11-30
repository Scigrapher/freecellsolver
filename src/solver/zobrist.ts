import type { Card } from "./cards";

const CARD_SLOTS = 52;
const PARENT_SLOTS = 53;
const EMPTY_PARENT = 52;

export type HashBits = 64 | 128;

export interface Hash64 {
  readonly lo: number;
  readonly hi: number;
}

export interface Hash128 extends Hash64 {
  readonly lo2: number;
  readonly hi2: number;
}

export interface MutableHash64 {
  lo: number;
  hi: number;
}

export interface MutableHash128 extends MutableHash64 {
  lo2: number;
  hi2: number;
}

function createRandom64(seed: number) {
  let state = seed >>> 0;
  return (): [number, number] => {
    state = (state + 0x9e3779b9) >>> 0;
    let low = state;
    low = Math.imul(low ^ (low >>> 16), 0x21f0aaad);
    low = Math.imul(low ^ (low >>> 15), 0x735a2d97);
    low = (low ^ (low >>> 15)) >>> 0;

    state = (state + 0x9e3779b9) >>> 0;
    let high = state;
    high = Math.imul(high ^ (high >>> 16), 0x21f0aaad);
    high = Math.imul(high ^ (high >>> 15), 0x735a2d97);
    high = (high ^ (high >>> 15)) >>> 0;

    return [low, high];
  };
}

class ZobristTables {
  readonly pairLo = new Uint32Array(CARD_SLOTS * PARENT_SLOTS);
  readonly pairHi = new Uint32Array(CARD_SLOTS * PARENT_SLOTS);
  readonly freeCellLo = new Uint32Array(CARD_SLOTS);
  readonly freeCellHi = new Uint32Array(CARD_SLOTS);
  readonly foundationLo = new Uint32Array(CARD_SLOTS);
  readonly foundationHi = new Uint32Array(CARD_SLOTS);

  constructor(seed: number) {
    const next = createRandom64(seed);

    for (let card = 0; card < CARD_SLOTS; card += 1) {
      for (let parent = 0; parent < PARENT_SLOTS; parent += 1) {
        const [lo, hi] = next();
        const index = card * PARENT_SLOTS + parent;
        this.pairLo[index] = lo;
        this.pairHi[index] = hi;
      }

      const [freeLo, freeHi] = next();
      this.freeCellLo[card] = freeLo;
      this.freeCellHi[card] = freeHi;

      const [foundationLo, foundationHi] = next();
      this.foundationLo[card] = foundationLo;
      this.foundationHi[card] = foundationHi;
    }
  }

  pair(card: Card, parent: Card | null): Hash64 {
    const parentIndex = parent ?? EMPTY_PARENT;
    const index = card * PARENT_SLOTS + parentIndex;
    return { lo: this.pairLo[index], hi: this.pairHi[index] };
  }

  pairLoAt(card: Card, parent: Card | null): number {
    return this.pairLo[card * PARENT_SLOTS + (parent ?? EMPTY_PARENT)];
  }

  pairHiAt(card: Card, parent: Card | null): number {
    return this.pairHi[card * PARENT_SLOTS + (parent ?? EMPTY_PARENT)];
  }

  freeCell(card: Card): Hash64 {
    return { lo: this.freeCellLo[card], hi: this.freeCellHi[card] };
  }

  foundation(card: Card): Hash64 {
    return { lo: this.foundationLo[card], hi: this.foundationHi[card] };
  }
}

export const ZOBRIST = new ZobristTables(0x4f524545);
export const ZOBRIST_SECONDARY = new ZobristTables(0x48415348);

export function emptyColumnHash(): Hash64 {
  return { lo: 0, hi: 0 };
}

export function columnHash(cards: readonly Card[]): Hash64 {
  let lo = 0;
  let hi = 0;
  let parent: Card | null = null;

  for (const card of cards) {
    lo = (lo ^ ZOBRIST.pairLoAt(card, parent)) >>> 0;
    hi = (hi ^ ZOBRIST.pairHiAt(card, parent)) >>> 0;
    parent = card;
  }

  return { lo, hi };
}

export function columnHash128(cards: readonly Card[]): Hash128 {
  let lo = 0;
  let hi = 0;
  let lo2 = 0;
  let hi2 = 0;
  let parent: Card | null = null;

  for (const card of cards) {
    lo = (lo ^ ZOBRIST.pairLoAt(card, parent)) >>> 0;
    hi = (hi ^ ZOBRIST.pairHiAt(card, parent)) >>> 0;
    lo2 = (lo2 ^ ZOBRIST_SECONDARY.pairLoAt(card, parent)) >>> 0;
    hi2 = (hi2 ^ ZOBRIST_SECONDARY.pairHiAt(card, parent)) >>> 0;
    parent = card;
  }

  return { lo, hi, lo2, hi2 };
}

export function xorHash(target: MutableHash64, key: Hash64): void {
  target.lo = (target.lo ^ key.lo) >>> 0;
  target.hi = (target.hi ^ key.hi) >>> 0;
}

export function addHash(target: MutableHash64, value: Hash64): void {
  const lowSum = target.lo + value.lo;
  target.lo = lowSum >>> 0;
  target.hi = (target.hi + value.hi + (lowSum > 0xffffffff ? 1 : 0)) >>> 0;
}

export function subtractHash(target: MutableHash64, value: Hash64): void {
  const oldLo = target.lo;
  target.lo = (target.lo - value.lo) >>> 0;
  const borrow = oldLo < value.lo ? 1 : 0;
  target.hi = (target.hi - value.hi - borrow) >>> 0;
}

export function hashKey(lo: number, hi: number): string {
  return `${lo.toString(16).padStart(8, "0")}${hi.toString(16).padStart(8, "0")}`;
}

export function hashKey128(
  lo: number,
  hi: number,
  lo2: number,
  hi2: number,
): string {
  return `${hashKey(lo, hi)}${hashKey(lo2, hi2)}`;
}
