export type Card = number;

export const SUITS = ["C", "D", "H", "S"] as const;
export const SUIT_NAMES = ["Clubs", "Diamonds", "Hearts", "Spades"] as const;
export const RANK_LABELS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
] as const;
export const CARD_COUNT = 52;
export const MICROSOFT_FREECELL_MAX_SEED = 0x7fffffff;

const CARD_SUIT = Uint8Array.from(
  { length: CARD_COUNT },
  (_, card) => Math.floor(card / 13),
);
const CARD_RANK = Uint8Array.from(
  { length: CARD_COUNT },
  (_, card) => card % 13,
);
const CARD_IS_RED = Uint8Array.from(
  CARD_SUIT,
  (suit) => (suit === 1 || suit === 2 ? 1 : 0),
);

export function suitOf(card: Card): number {
  return CARD_SUIT[card];
}

export function rankOf(card: Card): number {
  return CARD_RANK[card];
}

export function isRed(card: Card): boolean {
  return CARD_IS_RED[card] === 1;
}

export function isOppositeColor(a: Card, b: Card): boolean {
  return isRed(a) !== isRed(b);
}

export function isDescendingAlternating(upper: Card, lower: Card): boolean {
  return (
    CARD_RANK[lower] === CARD_RANK[upper] - 1 &&
    CARD_IS_RED[upper] !== CARD_IS_RED[lower]
  );
}

export function cardCode(card: Card): string {
  return `${RANK_LABELS[rankOf(card)]}${SUITS[suitOf(card)]}`;
}

export function cardName(card: Card): string {
  return `${RANK_LABELS[rankOf(card)]} of ${SUIT_NAMES[suitOf(card)]}`;
}

export function parseCard(token: string): Card {
  const normalized = token.trim().toUpperCase();
  const rankFirst = normalized.match(/^(10|[A2-9JQK])([CDHS])$/);
  const suitFirst = normalized.match(/^([CDHS])(10|[A2-9JQK])$/);
  const rankToken = rankFirst?.[1] ?? suitFirst?.[2];
  const suitToken = rankFirst?.[2] ?? suitFirst?.[1];

  if (!rankToken || !suitToken) {
    throw new Error(`Invalid card "${token}". Use a value such as AH, 10C, or KS.`);
  }

  const rank = RANK_LABELS.indexOf(rankToken as (typeof RANK_LABELS)[number]);
  const suit = SUITS.indexOf(suitToken as (typeof SUITS)[number]);
  if (rank < 0 || suit < 0) {
    throw new Error(`Invalid card "${token}".`);
  }
  return suit * 13 + rank;
}

export function cardsFromText(text: string): Card[] {
  const tokens = text
    .replaceAll(" ", ",")
    .replaceAll("\n", ",")
    .replaceAll("\t", ",")
    .split(/[,;|]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  return tokens.map(parseCard);
}

export function sortedDeck(): Card[] {
  return Array.from({ length: CARD_COUNT }, (_, index) => index);
}

export function shuffledDeck(seed?: number): Card[] {
  const deck = sortedDeck();
  let state = seed ?? (Math.random() * 0xffffffff) >>> 0;

  for (let index = deck.length - 1; index > 0; index -= 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    const random = ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
    const swapIndex = Math.floor(random * (index + 1));
    [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
  }

  return deck;
}

export function microsoftFreeCellDeck(seed: number): Card[] {
  if (
    !Number.isInteger(seed) ||
    seed < 1 ||
    seed > MICROSOFT_FREECELL_MAX_SEED
  ) {
    throw new Error(
      `Microsoft FreeCell seed must be an integer from 1 through ${MICROSOFT_FREECELL_MAX_SEED}.`,
    );
  }

  // Microsoft's deck order is rank * 4 + suit with suits C, D, H, S.
  const deck = Array.from({ length: CARD_COUNT }, (_, index) => index);
  const dealt: Card[] = [];
  let state = seed;

  for (let remaining = CARD_COUNT; remaining > 0; remaining -= 1) {
    state = (Math.imul(state, 214013) + 2531011) & 0x7fffffff;
    const randomIndex = (state >>> 16) % remaining;
    const microsoftCard = deck[randomIndex];
    deck[randomIndex] = deck[remaining - 1];
    deck.pop();

    const rank = Math.floor(microsoftCard / 4);
    const suit = microsoftCard % 4;
    dealt.push(suit * 13 + rank);
  }

  return dealt;
}

export function randomSeed(): number {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return (Math.random() * 0xffffffff) >>> 0;
}
