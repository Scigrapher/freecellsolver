import {
  CARD_MODEL_INPUT_CHANNELS,
  CARD_MODEL_INPUT_HEIGHT,
  CARD_MODEL_INPUT_SIZE,
  CARD_MODEL_INPUT_WIDTH,
} from "./card-model-geometry";

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Convert RGB card-corner pixels into theme-invariant ink, red-chroma and
 * saturation channels. The same transform is used by the Node trainer and the
 * browser inference path.
 */
export function cardModelFeaturesFromRgb(rgb: Float32Array): Float32Array {
  if (rgb.length !== CARD_MODEL_INPUT_SIZE) {
    throw new Error(
      `Expected ${CARD_MODEL_INPUT_SIZE} RGB values, received ${rgb.length}.`,
    );
  }
  const lumA = new Float32Array(
    CARD_MODEL_INPUT_WIDTH * CARD_MODEL_INPUT_HEIGHT,
  );
  for (let pixel = 0; pixel < lumA.length; pixel += 1) {
    const offset = pixel * CARD_MODEL_INPUT_CHANNELS;
    lumA[pixel] = (rgb[offset] + rgb[offset + 1] + rgb[offset + 2]) / 3;
  }
  const sorted = Array.from(lumA).sort((left, right) => left - right);
  const background = sorted[Math.floor(sorted.length * 0.7)] ?? 0.5;
  const lightTheme = background >= 0.48;
  const features = new Float32Array(CARD_MODEL_INPUT_SIZE);
  for (let pixel = 0; pixel < lumA.length; pixel += 1) {
    const offset = pixel * CARD_MODEL_INPUT_CHANNELS;
    const r = rgb[offset];
    const g = rgb[offset + 1];
    const b = rgb[offset + 2];
    const luma = lumA[pixel];
    const contrast = lightTheme
      ? (background - luma) / Math.max(0.16, background)
      : (luma - background) / Math.max(0.16, 1 - background);
    const chroma = (r - Math.max(g, b)) * 3.2;
    const maximum = Math.max(r, g, b);
    const minimum = Math.min(r, g, b);
    const saturation = maximum <= 1e-5 ? 0 : (maximum - minimum) / maximum;
    features[offset] = clamp01(contrast);
    features[offset + 1] = clamp01(chroma);
    features[offset + 2] = clamp01(saturation * 1.4);
  }
  return features;
}
