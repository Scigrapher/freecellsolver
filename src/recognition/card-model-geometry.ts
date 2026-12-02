export const CARD_MODEL_INPUT_WIDTH = 24;
export const CARD_MODEL_INPUT_HEIGHT = 24;
export const CARD_MODEL_INPUT_CHANNELS = 3;
export const CARD_MODEL_INPUT_SIZE =
  CARD_MODEL_INPUT_WIDTH * CARD_MODEL_INPUT_HEIGHT * CARD_MODEL_INPUT_CHANNELS;

export const CARD_MODEL_RANK_LABELS = [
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

export const CARD_MODEL_SUIT_LABELS = ["C", "D", "H", "S"] as const;

export interface CardModelSourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The classifier sees the visible upper-left corner plus the upper-right suit
 * mark. The crop follows card geometry rather than source pixels so it remains
 * stable across window sizes and app themes.
 */
export function cardModelCornerRect(
  cardLeft: number,
  cardTop: number,
  cardWidth: number,
  stackStep: number,
): CardModelSourceRect {
  const width = Math.max(1, cardWidth * 0.86);
  const height = Math.max(
    1,
    Math.min(cardWidth * 0.48, Math.max(cardWidth * 0.28, stackStep * 1.25)),
  );
  return {
    x: cardLeft + cardWidth * 0.02,
    y: cardTop + cardWidth * 0.025,
    width,
    height,
  };
}

export function candidateTopK<T extends string>(
  scores: ArrayLike<number>,
  labels: readonly T[],
  limit = 3,
): Array<{ label: T; index: number; score: number }> {
  return Array.from({ length: Math.min(scores.length, labels.length) }, (_, index) => ({
    label: labels[index],
    index,
    score: Number.isFinite(scores[index]) ? Math.max(0, scores[index]) : 0,
  }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, Math.max(1, limit));
}

export function isRedSuit(suit: number): boolean {
  return suit === 1 || suit === 2;
}
