import { RANK_LABELS, SUITS, type Card } from "../solver/cards";
import type { RgbaImage } from "./board-geometry";
import {
  extractCardStripDescriptor,
  extractRankDescriptor,
  extractSuitDescriptor,
} from "./card-face-descriptor";
import type { CardFaceProfile } from "./card-face-profile";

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

export function matchVisibleCardStrip(
  image: RgbaImage,
  rect: { x: number; y: number; width: number; height: number },
  profile: CardFaceProfile,
  visibleHeight = rect.height,
): CardMatch {
  const visibleRatio = Math.min(
    profile.layout.maximumVisibleRatio,
    Math.max(
      profile.layout.minimumVisibleRatio,
      visibleHeight / rect.height,
    ),
  );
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
        const rank = extractRankDescriptor(
          image,
          x,
          y,
          width,
          height,
          profile.layout,
          visibleRatio,
        );
        const suit = extractSuitDescriptor(
          image,
          x,
          y,
          width,
          height,
          profile.layout,
          visibleRatio,
          isRed,
        );
        const strip = extractCardStripDescriptor(
          image,
          x,
          y,
          width,
          height,
          profile.layout,
        );
        for (
          let rankIndex = 0;
          rankIndex < profile.rankTemplates.length;
          rankIndex += 1
        ) {
          for (const template of profile.rankTemplates[rankIndex]) {
            bestRankScores[rankIndex] = Math.max(
              bestRankScores[rankIndex],
              correlation(rank, template),
            );
          }
        }
        for (
          let suitIndex = 0;
          suitIndex < profile.suitTemplates.length;
          suitIndex += 1
        ) {
          bestSuitScores[suitIndex] = Math.max(
            bestSuitScores[suitIndex],
            correlation(suit, profile.suitTemplates[suitIndex]),
          );
        }
        for (
          let card = 0;
          card < profile.stripTemplates.length;
          card += 1
        ) {
          bestStripScores[card] = Math.max(
            bestStripScores[card],
            correlation(strip, profile.stripTemplates[card]),
          );
        }
      }
    }
  }

  const candidates: CardCandidate[] = [];
  for (let suit = 0; suit < SUITS.length; suit += 1) {
    const suitAllowed = profile.suitIsRed[suit] === isRed;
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
