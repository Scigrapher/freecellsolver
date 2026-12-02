import { isRedSuit } from "./card-model-geometry";

export const CARD_CLASSIFIER_MODEL_VERSION = "freecell-card-classifier-v1";
export const CARD_CLASSIFIER_MODEL_PATH =
  `models/${CARD_CLASSIFIER_MODEL_VERSION}.onnx`;
export const CARD_CLASSIFIER_MANIFEST_PATH =
  `models/${CARD_CLASSIFIER_MODEL_VERSION}.json`;
export const CARD_CLASSIFIER_MODEL_MAX_BYTES = 10 * 1024 * 1024;

export function constrainSuitScoresToColor(
  scores: ArrayLike<number>,
  color: "red" | "black",
): number[] {
  const constrained: number[] = [];
  for (let suit = 0; suit < 4; suit += 1) {
    constrained.push(
      isRedSuit(suit) === (color === "red") ? Number(scores[suit] ?? 0) : 0,
    );
  }
  const total = constrained.reduce((sum, value) => sum + value, 0);
  return total > 1e-8
    ? constrained.map((value) => value / total)
    : constrained.map((_, suit) =>
        isRedSuit(suit) === (color === "red") ? 0.5 : 0,
      );
}

export function fuseCandidateScores(
  templateScores: ArrayLike<number> | undefined,
  neuralScores: ArrayLike<number> | undefined,
  neuralWeight = 0.65,
  classCount: number,
): number[] {
  const weight = Math.max(0, Math.min(1, neuralWeight));
  const fused: number[] = [];
  for (let index = 0; index < classCount; index += 1) {
    const templateScore = templateScores?.[index] ?? 0;
    fused.push(
      neuralScores
        ? templateScore * (1 - weight) + (neuralScores[index] ?? 0) * weight
        : templateScore,
    );
  }
  return fused;
}
