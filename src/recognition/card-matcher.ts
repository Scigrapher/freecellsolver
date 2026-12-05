import {
  RANK_LABELS,
  SUITS,
  cardCode,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import type { RgbaImage } from "./board-geometry";

export interface ReferenceCard extends RgbaImage {
  card: Card;
}

export interface CardCandidate {
  card: Card;
  score: number;
  rankScore: number;
  suitScore: number;
  stripScore: number;
}

export interface CardMatch {
  candidates: CardCandidate[];
  color: "red" | "black" | "unknown";
  colorConfidence: number;
  confidence: number;
  margin: number;
}

export interface ReferenceTemplateSet {
  ranks: Float32Array[][];
  suits: Float32Array[];
  strips: Float32Array[];
  suitIsRed: boolean[];
}

const RANK_SIZE = 26;
const SUIT_SIZE = 24;
const STRIP_WIDTH = 28;
const STRIP_HEIGHT = 20;
const CARD_ASPECT = 259 / 195;

function sampleBilinear(
  image: RgbaImage,
  x: number,
  y: number,
): [number, number, number] {
  const clampedX = Math.max(0, Math.min(image.width - 1, x));
  const clampedY = Math.max(0, Math.min(image.height - 1, y));
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const tx = clampedX - x0;
  const ty = clampedY - y0;
  const channels: [number, number, number] = [0, 0, 0];
  for (let channel = 0; channel < 3; channel += 1) {
    const at = (sampleX: number, sampleY: number) =>
      image.data[(sampleY * image.width + sampleX) * 4 + channel];
    channels[channel] =
      at(x0, y0) * (1 - tx) * (1 - ty) +
      at(x1, y0) * tx * (1 - ty) +
      at(x0, y1) * (1 - tx) * ty +
      at(x1, y1) * tx * ty;
  }
  return channels;
}

function normalizeDescriptor(values: Float32Array): Float32Array {
  for (let channel = 0; channel < 2; channel += 1) {
    let total = 0;
    let count = 0;
    for (let index = channel; index < values.length; index += 2) {
      total += values[index];
      count += 1;
    }
    const mean = total / Math.max(1, count);
    let variance = 0;
    for (let index = channel; index < values.length; index += 2) {
      const deviation = values[index] - mean;
      values[index] = deviation;
      variance += deviation * deviation;
    }
    const deviation = Math.sqrt(variance / Math.max(1, count));
    for (let index = channel; index < values.length; index += 2) {
      values[index] /= Math.max(1, deviation);
    }
  }
  return values;
}

function rankDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
  visibleHeightRatio: number,
): Float32Array {
  const left = 0.035;
  const right = 0.27;
  const top = 0.025;
  const bottom = Math.min(0.165, visibleHeightRatio * 0.7);
  const values = new Float32Array(RANK_SIZE * RANK_SIZE * 2);
  let offset = 0;
  for (let row = 0; row < RANK_SIZE; row += 1) {
    for (let column = 0; column < RANK_SIZE; column += 1) {
      const relativeX = left + ((column + 0.5) / RANK_SIZE) * (right - left);
      const relativeY = top + ((row + 0.5) / RANK_SIZE) * (bottom - top);
      const [red, green, blue] = sampleBilinear(
        image,
        x + relativeX * width,
        y + relativeY * height,
      );
      values[offset++] =
        red * 0.2126 + green * 0.7152 + blue * 0.0722;
      values[offset++] = Math.max(0, red - (green + blue) / 2) * 0.9;
    }
  }
  return normalizeDescriptor(values);
}

function suitShapeDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
  visibleHeightRatio: number,
  redSuit: boolean,
): Float32Array {
  const left = 0.06;
  const right = 0.19;
  const top = 0.17;
  const bottom = Math.min(0.27, visibleHeightRatio * 0.9);
  const values = new Float32Array(SUIT_SIZE * SUIT_SIZE);
  let offset = 0;
  for (let row = 0; row < SUIT_SIZE; row += 1) {
    for (let column = 0; column < SUIT_SIZE; column += 1) {
      const relativeX = left + ((column + 0.5) / SUIT_SIZE) * (right - left);
      const relativeY = top + ((row + 0.5) / SUIT_SIZE) * (bottom - top);
      const [red, green, blue] = sampleBilinear(
        image,
        x + relativeX * width,
        y + relativeY * height,
      );
      const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      const redness = Math.max(0, red - (green + blue) / 2);
      values[offset++] = redSuit
        ? Math.min(1, redness / 110)
        : Math.min(1, Math.max(0, (135 - luma) / 110));
    }
  }
  let total = 0;
  for (const value of values) {
    total += value;
  }
  const mean = total / Math.max(1, values.length);
  let variance = 0;
  for (let index = 0; index < values.length; index += 1) {
    const deviation = values[index] - mean;
    values[index] = deviation;
    variance += deviation * deviation;
  }
  const deviation = Math.sqrt(variance / Math.max(1, values.length));
  for (let index = 0; index < values.length; index += 1) {
    values[index] /= Math.max(0.001, deviation);
  }
  return values;
}

function cardStripDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
): Float32Array {
  const left = 0.035;
  const right = 0.55;
  const top = 0.025;
  const bottom = 0.275;
  const values = new Float32Array(STRIP_WIDTH * STRIP_HEIGHT * 2);
  let offset = 0;
  for (let row = 0; row < STRIP_HEIGHT; row += 1) {
    for (let column = 0; column < STRIP_WIDTH; column += 1) {
      const relativeX = left + ((column + 0.5) / STRIP_WIDTH) * (right - left);
      const relativeY = top + ((row + 0.5) / STRIP_HEIGHT) * (bottom - top);
      const [red, green, blue] = sampleBilinear(
        image,
        x + relativeX * width,
        y + relativeY * height,
      );
      values[offset++] =
        red * 0.2126 + green * 0.7152 + blue * 0.0722;
      values[offset++] = Math.max(0, red - (green + blue) / 2) * 0.9;
    }
  }
  return normalizeDescriptor(values);
}

function colorProfile(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
): { red: number; dark: number } {
  const left = 0.035;
  const right = 0.25;
  const top = 0.02;
  const bottom = 0.315;
  let redPixels = 0;
  let darkPixels = 0;
  let samples = 0;
  for (let row = 0; row < 36; row += 1) {
    for (let column = 0; column < 30; column += 1) {
      const relativeX = left + ((column + 0.5) / 30) * (right - left);
      const relativeY = top + ((row + 0.5) / 36) * (bottom - top);
      const [red, green, blue] = sampleBilinear(
        image,
        x + relativeX * width,
        y + relativeY * height,
      );
      samples += 1;
      if (red > 80 && red > green * 1.35 && red > blue * 1.35) {
        redPixels += 1;
      }
      if (red < 70 && green < 70 && blue < 70) {
        darkPixels += 1;
      }
    }
  }
  return {
    red: redPixels / Math.max(1, samples),
    dark: darkPixels / Math.max(1, samples),
  };
}

function correlation(left: Float32Array, right: Float32Array): number {
  let total = 0;
  for (let index = 0; index < left.length; index += 1) {
    total += left[index] * right[index];
  }
  return total / Math.max(1, left.length);
}

export function buildReferenceTemplates(
  references: readonly ReferenceCard[],
): ReferenceTemplateSet {
  const ranks = Array.from({ length: RANK_LABELS.length }, () => [] as Float32Array[]);
  const suits: Float32Array[] = Array.from(
    { length: SUITS.length },
    () => new Float32Array(0),
  );
  const strips: Float32Array[] = Array.from(
    { length: references.length },
    () => new Float32Array(0),
  );
  const suitIsRed = SUITS.map((_, suit) => suit === 1 || suit === 2);
  for (const reference of references) {
    const rank = rankOf(reference.card);
    const suit = suitOf(reference.card);
    strips[reference.card] = cardStripDescriptor(
      reference,
      0,
      0,
      reference.width,
      reference.height,
    );
    ranks[rank].push(
      rankDescriptor(
        reference,
        0,
        0,
        reference.width,
        reference.height,
        0.37,
      ),
    );
    if (suits[suit].length === 0) {
      suits[suit] = suitShapeDescriptor(
        reference,
        0,
        0,
        reference.width,
        reference.height,
        0.37,
        suitIsRed[suit],
      ) as Float32Array;
    }
  }
  return { ranks, suits, strips, suitIsRed };
}

function nearestVisibleRatio(
  cardHeight: number,
  visibleHeight: number,
): number {
  return Math.min(0.37, Math.max(0.22, visibleHeight / cardHeight));
}

export function matchCardFace(
  image: RgbaImage,
  rect: { x: number; y: number; width: number; height: number },
  templates: ReferenceTemplateSet,
  visibleHeight = rect.height,
): CardMatch {
  const visibleRatio = nearestVisibleRatio(rect.height, visibleHeight);
  const bestRankScores = new Float32Array(RANK_LABELS.length).fill(
    Number.NEGATIVE_INFINITY,
  );
  const bestSuitScores = new Float32Array(SUITS.length).fill(
    Number.NEGATIVE_INFINITY,
  );
  const bestStripScores = new Float32Array(52).fill(
    Number.NEGATIVE_INFINITY,
  );
  const rawColor = colorProfile(
    image,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  );
  const isRed =
    rawColor.red > 0.002 && rawColor.red >= rawColor.dark * 0.45;
  const colorConfidence = Math.min(
    1,
    Math.abs(rawColor.red - rawColor.dark) /
      Math.max(0.015, rawColor.red + rawColor.dark),
  );

  for (const xShift of [-0.03, -0.015, 0, 0.015, 0.03]) {
    for (const yShift of [-0.03, -0.015, 0, 0.015, 0.03]) {
      for (const scale of [1.02, 1.05, 1.08]) {
        const x = rect.x + rect.width * xShift;
        const y = rect.y + rect.height * yShift;
        const width = rect.width * scale;
        const height = rect.height * scale;
        const rank = rankDescriptor(
          image,
          x,
          y,
          width,
          height,
          visibleRatio,
        );
        const suit = suitShapeDescriptor(
          image,
          x,
          y,
          width,
          height,
          visibleRatio,
          isRed,
        );
        const strip = cardStripDescriptor(image, x, y, width, height);
        for (let rankIndex = 0; rankIndex < templates.ranks.length; rankIndex += 1) {
          for (const template of templates.ranks[rankIndex]) {
            bestRankScores[rankIndex] = Math.max(
              bestRankScores[rankIndex],
              correlation(rank, template),
            );
          }
        }
        for (let suitIndex = 0; suitIndex < templates.suits.length; suitIndex += 1) {
          bestSuitScores[suitIndex] = Math.max(
            bestSuitScores[suitIndex],
            correlation(suit, templates.suits[suitIndex]),
          );
        }
        for (let card = 0; card < templates.strips.length; card += 1) {
          bestStripScores[card] = Math.max(
            bestStripScores[card],
            correlation(strip, templates.strips[card]),
          );
        }
      }
    }
  }

  const candidates: CardCandidate[] = [];
  for (let suit = 0; suit < SUITS.length; suit += 1) {
    const suitAllowed = templates.suitIsRed[suit] === isRed;
    for (let rank = 0; rank < RANK_LABELS.length; rank += 1) {
      const card = suit * 13 + rank;
      const rankScore = bestRankScores[rank];
      const suitScore = bestSuitScores[suit];
      candidates.push({
        card,
        score:
          (suitAllowed ? 0 : -2) +
          rankScore * 0.5 +
          suitScore * 0.2 +
          bestStripScores[card] * 0.3,
        rankScore,
        suitScore,
        stripScore: bestStripScores[card],
      });
    }
  }
  candidates.sort((left, right) => right.score - left.score);
  const top = candidates[0];
  const second = candidates[1];
  const margin = top.score - second.score;
  return {
    candidates,
    color: colorConfidence < 0.08 ? "unknown" : isRed ? "red" : "black",
    colorConfidence,
    confidence: Math.max(0, Math.min(1, (top.score + 0.2) / 1.2)),
    margin,
  };
}

export function cardLabel(card: Card): string {
  return cardCode(card);
}

export function cardAspectRatio(): number {
  return CARD_ASPECT;
}
