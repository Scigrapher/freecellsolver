import { isRed, type Card } from "../solver/cards";
import type { RgbaImage } from "./board-geometry";
import type { CardFaceProfileLayout } from "./card-face-profile";

export const CARD_FACE_DESCRIPTOR_LAYOUT: CardFaceProfileLayout = {
  rankSize: 26,
  suitSize: 24,
  stripWidth: 28,
  stripHeight: 20,
  cardAspectRatio: 259 / 195,
  maximumVisibleRatio: 0.37,
  minimumVisibleRatio: 0.22,
  rank: {
    left: 0.035,
    right: 0.27,
    top: 0.025,
    maximumBottom: 0.165,
    visibleScale: 0.7,
  },
  suit: {
    left: 0.06,
    right: 0.19,
    top: 0.17,
    maximumBottom: 0.27,
    visibleScale: 0.9,
  },
  strip: {
    left: 0.035,
    right: 0.55,
    top: 0.025,
    bottom: 0.215,
  },
};

export interface CardFaceDescriptors {
  rank: Float32Array;
  suit: Float32Array;
  strip: Float32Array;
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

function normalizeInterleavedDescriptor(values: Float32Array): Float32Array {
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

function normalizeSingleChannelDescriptor(values: Float32Array): Float32Array {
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

export function extractRankDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: CardFaceProfileLayout,
  visibleHeightRatio: number,
): Float32Array {
  const { rank } = layout;
  const bottom = Math.min(
    rank.maximumBottom,
    visibleHeightRatio * rank.visibleScale,
  );
  const values = new Float32Array(layout.rankSize * layout.rankSize * 2);
  let offset = 0;
  for (let row = 0; row < layout.rankSize; row += 1) {
    for (let column = 0; column < layout.rankSize; column += 1) {
      const relativeX =
        rank.left +
        ((column + 0.5) / layout.rankSize) * (rank.right - rank.left);
      const relativeY =
        rank.top +
        ((row + 0.5) / layout.rankSize) * (bottom - rank.top);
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
  return normalizeInterleavedDescriptor(values);
}

export function extractSuitDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: CardFaceProfileLayout,
  visibleHeightRatio: number,
  redSuit: boolean,
): Float32Array {
  const { suit } = layout;
  const bottom = Math.min(
    suit.maximumBottom,
    visibleHeightRatio * suit.visibleScale,
  );
  const values = new Float32Array(layout.suitSize * layout.suitSize);
  let offset = 0;
  for (let row = 0; row < layout.suitSize; row += 1) {
    for (let column = 0; column < layout.suitSize; column += 1) {
      const relativeX =
        suit.left +
        ((column + 0.5) / layout.suitSize) * (suit.right - suit.left);
      const relativeY =
        suit.top +
        ((row + 0.5) / layout.suitSize) * (bottom - suit.top);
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
  return normalizeSingleChannelDescriptor(values);
}

export function extractCardStripDescriptor(
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
  layout: CardFaceProfileLayout,
): Float32Array {
  const { strip } = layout;
  const values = new Float32Array(layout.stripWidth * layout.stripHeight * 2);
  let offset = 0;
  for (let row = 0; row < layout.stripHeight; row += 1) {
    for (let column = 0; column < layout.stripWidth; column += 1) {
      const relativeX =
        strip.left +
        ((column + 0.5) / layout.stripWidth) * (strip.right - strip.left);
      const relativeY =
        strip.top +
        ((row + 0.5) / layout.stripHeight) * (strip.bottom - strip.top);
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
  return normalizeInterleavedDescriptor(values);
}

export function extractCardFaceDescriptors(
  image: RgbaImage,
  card: Card,
  layout: CardFaceProfileLayout = CARD_FACE_DESCRIPTOR_LAYOUT,
): CardFaceDescriptors {
  return {
    rank: extractRankDescriptor(
      image,
      0,
      0,
      image.width,
      image.height,
      layout,
      layout.maximumVisibleRatio,
    ),
    suit: extractSuitDescriptor(
      image,
      0,
      0,
      image.width,
      image.height,
      layout,
      layout.maximumVisibleRatio,
      isRed(card),
    ),
    strip: extractCardStripDescriptor(
      image,
      0,
      0,
      image.width,
      image.height,
      layout,
    ),
  };
}
