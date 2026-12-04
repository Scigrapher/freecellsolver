import ortWasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url";
import type { InferenceSession, Tensor } from "onnxruntime-web/webgpu";
import {
  CARD_MODEL_INPUT_CHANNELS,
  CARD_MODEL_INPUT_HEIGHT,
  CARD_MODEL_INPUT_SIZE,
  CARD_MODEL_INPUT_WIDTH,
  CARD_MODEL_RANK_LABELS,
  CARD_MODEL_SUIT_LABELS,
  candidateTopK,
  type CardModelSourceRect,
} from "../recognition/card-model-geometry";
import { cardModelFeaturesFromRgb } from "../recognition/card-model-features";
import {
  CARD_CLASSIFIER_MANIFEST_PATH,
  CARD_CLASSIFIER_MODEL_MAX_BYTES,
  CARD_CLASSIFIER_MODEL_VERSION,
  constrainSuitScoresToColor,
} from "../recognition/card-model-scoring";
import { waitForOfflineShell } from "../offline";

export type CardClassifierExecutionProvider = "webgpu" | "wasm";

export interface CardClassifierCandidate {
  label: string;
  index: number;
  score: number;
}

export interface CardClassifierPrediction {
  rank: number;
  suit: number;
  color: "red" | "black";
  confidence: number;
  margin: number;
  rankConfidence: number;
  suitConfidence: number;
  rankScores: number[];
  suitScores: number[];
  rawSuitScores: number[];
  rankTopK: CardClassifierCandidate[];
  suitTopK: CardClassifierCandidate[];
  modelVersion: string;
  executionProvider: CardClassifierExecutionProvider;
}

export interface CardClassifierLoadResult {
  version: string;
  executionProvider: CardClassifierExecutionProvider;
  inputWidth: number;
  inputHeight: number;
  rankLabels: readonly string[];
  suitLabels: readonly string[];
}

interface ClassifierManifest {
  schemaVersion: string;
  version: string;
  model: string;
  sha256: string;
  bytes: number;
  input: {
    name: string;
    width: number;
    height: number;
    channels: number;
    layout: string;
  };
  outputs: {
    rank: { name: string; labels: string[] };
    suit: { name: string; labels: string[] };
  };
}

interface LoadedClassifier {
  session: InferenceSession;
  provider: CardClassifierExecutionProvider;
  manifest: ClassifierManifest;
}

let loadedClassifierPromise: Promise<LoadedClassifier | null> | null = null;

function assetUrl(path: string): string {
  return new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const input = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

async function loadManifest(): Promise<ClassifierManifest> {
  const response = await fetch(assetUrl(CARD_CLASSIFIER_MANIFEST_PATH));
  if (!response.ok) {
    throw new Error(`Could not load the card classifier manifest (${response.status}).`);
  }
  const manifest = (await response.json()) as ClassifierManifest;
  if (
    manifest.schemaVersion !== "freecell-card-classifier/v1" ||
    manifest.version !== CARD_CLASSIFIER_MODEL_VERSION ||
    manifest.model !== `${CARD_CLASSIFIER_MODEL_VERSION}.onnx` ||
    manifest.bytes <= 0 ||
    manifest.bytes >= CARD_CLASSIFIER_MODEL_MAX_BYTES ||
    !/^[0-9a-f]{64}$/.test(manifest.sha256)
  ) {
    throw new Error("The card classifier manifest is invalid or too large.");
  }
  return manifest;
}

async function loadVerifiedModelBytes(manifest: ClassifierManifest): Promise<Uint8Array> {
  const response = await fetch(assetUrl(`models/${manifest.model}`));
  if (!response.ok) {
    throw new Error(`Could not load the card classifier model (${response.status}).`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (
    bytes.byteLength !== manifest.bytes ||
    bytes.byteLength >= CARD_CLASSIFIER_MODEL_MAX_BYTES
  ) {
    throw new Error("The card classifier model size does not match its manifest.");
  }
  const digest = await sha256Hex(bytes);
  if (digest !== manifest.sha256) {
    throw new Error("The card classifier model failed its integrity check.");
  }
  return bytes;
}

async function createSession(
  modelBytes: Uint8Array,
): Promise<{
  session: LoadedClassifier["session"];
  provider: CardClassifierExecutionProvider;
}> {
  const ort = await import("onnxruntime-web/webgpu");
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = {
    wasm: new URL(ortWasmUrl, document.baseURI).href,
    mjs: new URL(ortWasmModuleUrl, document.baseURI).href,
  };
  const attempts: CardClassifierExecutionProvider[] = ["webgpu", "wasm"];
  let lastError: unknown = null;
  for (const provider of attempts) {
    try {
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [provider],
        graphOptimizationLevel: "all",
      });
      return { session, provider };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("No local ONNX execution provider was available.");
}

export async function loadCardClassifierModel(): Promise<CardClassifierLoadResult | null> {
  loadedClassifierPromise ??= (async () => {
    try {
      const manifest = await loadManifest();
      const bytes = await loadVerifiedModelBytes(manifest);
      const { session, provider } = await createSession(bytes);
      return { session, provider, manifest };
    } catch (error) {
      console.warn("Card classifier unavailable; using OCR/template fallback.", error);
      return null;
    }
  })();
  const loaded = await loadedClassifierPromise;
  return loaded
    ? {
        version: loaded.manifest.version,
        executionProvider: loaded.provider,
        inputWidth: CARD_MODEL_INPUT_WIDTH,
        inputHeight: CARD_MODEL_INPUT_HEIGHT,
        rankLabels: loaded.manifest.outputs.rank.labels,
        suitLabels: loaded.manifest.outputs.suit.labels,
      }
    : null;
}

export function resetCardClassifierModelForTests(): void {
  loadedClassifierPromise = null;
}

function observedColor(
  features: Float32Array,
  colorRowsRatio: number,
): "red" | "black" {
  let redEvidence = 0;
  let inkEvidence = 0;
  const visibleRows = Math.ceil(CARD_MODEL_INPUT_HEIGHT * colorRowsRatio);
  for (
    let pixel = 0;
    pixel < CARD_MODEL_INPUT_WIDTH * visibleRows;
    pixel += 1
  ) {
    const offset = pixel * CARD_MODEL_INPUT_CHANNELS;
    inkEvidence += features[offset];
    redEvidence += features[offset + 1];
  }
  return redEvidence >= Math.max(2.2, inkEvidence * 0.18)
    ? "red"
    : "black";
}

function cropTensor(
  source: CanvasImageSource,
  rects: readonly CardModelSourceRect[],
  colorRowsRatio: number,
): { input: Float32Array; colors: Array<"red" | "black"> } {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_MODEL_INPUT_WIDTH;
  canvas.height = CARD_MODEL_INPUT_HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Canvas image processing is unavailable.");
  }
  const input = new Float32Array(
    rects.length * CARD_MODEL_INPUT_SIZE,
  );
  const colors: Array<"red" | "black"> = [];
  const imageWidth = Number(
    (source as { width?: number }).width ??
      (source as { naturalWidth?: number }).naturalWidth ??
      CARD_MODEL_INPUT_WIDTH,
  );
  const imageHeight = Number(
    (source as { height?: number }).height ??
      (source as { naturalHeight?: number }).naturalHeight ??
      CARD_MODEL_INPUT_HEIGHT,
  );
  const plane = CARD_MODEL_INPUT_WIDTH * CARD_MODEL_INPUT_HEIGHT;
  for (let sample = 0; sample < rects.length; sample += 1) {
    const rect = rects[sample];
    const sx = Math.max(0, Math.min(imageWidth - 1, rect.x));
    const sy = Math.max(0, Math.min(imageHeight - 1, rect.y));
    const sw = Math.max(1, Math.min(imageWidth - sx, rect.width));
    const sh = Math.max(1, Math.min(imageHeight - sy, rect.height));
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Float32Array(CARD_MODEL_INPUT_SIZE);
    for (let index = 0; index < plane; index += 1) {
      rgb[index * 3] = pixels[index * 4] / 255;
      rgb[index * 3 + 1] = pixels[index * 4 + 1] / 255;
      rgb[index * 3 + 2] = pixels[index * 4 + 2] / 255;
    }
    const features = cardModelFeaturesFromRgb(rgb);
    colors.push(observedColor(features, colorRowsRatio));
    for (let channel = 0; channel < CARD_MODEL_INPUT_CHANNELS; channel += 1) {
      for (let pixel = 0; pixel < plane; pixel += 1) {
        input[sample * CARD_MODEL_INPUT_SIZE + channel * plane + pixel] =
          features[pixel * CARD_MODEL_INPUT_CHANNELS + channel];
      }
    }
  }
  return { input, colors };
}

function bestIndex(scores: number[]): number {
  let best = 0;
  for (let index = 1; index < scores.length; index += 1) {
    if (scores[index] > scores[best]) {
      best = index;
    }
  }
  return best;
}

function marginFor(scores: number[]): number {
  const sorted = [...scores].sort((left, right) => right - left);
  return (sorted[0] ?? 0) - (sorted[1] ?? 0);
}

export async function classifyCardCorners(
  source: CanvasImageSource,
  rects: readonly CardModelSourceRect[],
  options: { colorRowsRatio?: number } = {},
): Promise<CardClassifierPrediction[] | null> {
  if (rects.length === 0) {
    return [];
  }
  await waitForOfflineShell();
  if (!loadedClassifierPromise) {
    await loadCardClassifierModel();
  }
  const loaded = await loadedClassifierPromise;
  if (!loaded) {
    return null;
  }
  try {
    const { input, colors } = cropTensor(
      source,
      rects,
      options.colorRowsRatio ?? 1,
    );
    const ort = await import("onnxruntime-web/webgpu");
    const tensor = new ort.Tensor("float32", input, [
      rects.length,
      CARD_MODEL_INPUT_CHANNELS,
      CARD_MODEL_INPUT_HEIGHT,
      CARD_MODEL_INPUT_WIDTH,
    ]);
    const results = await loaded.session.run({
      [loaded.manifest.input.name]: tensor,
    });
    const rankTensor = results[loaded.manifest.outputs.rank.name] as
      | Tensor
      | undefined;
    const suitTensor = results[loaded.manifest.outputs.suit.name] as
      | Tensor
      | undefined;
    const rankData =
      rankTensor?.data instanceof Float32Array ? rankTensor.data : null;
    const suitData =
      suitTensor?.data instanceof Float32Array ? suitTensor.data : null;
    if (!rankData || !suitData) {
      throw new Error("The card classifier returned incomplete output tensors.");
    }
    const rankValues = Array.from(rankData, Number);
    const suitValues = Array.from(suitData, Number);
    const predictions: CardClassifierPrediction[] = [];
    for (let sample = 0; sample < rects.length; sample += 1) {
      const rankScores = rankValues.slice(
          sample * CARD_MODEL_RANK_LABELS.length,
          (sample + 1) * CARD_MODEL_RANK_LABELS.length,
        );
      const rawSuitScores = suitValues.slice(
          sample * CARD_MODEL_SUIT_LABELS.length,
          (sample + 1) * CARD_MODEL_SUIT_LABELS.length,
        );
      const suitScores = constrainSuitScoresToColor(
        rawSuitScores,
        colors[sample],
      );
      const rank = bestIndex(rankScores);
      const suit = bestIndex(suitScores);
      const rankConfidence = rankScores[rank] ?? 0;
      const suitConfidence = suitScores[suit] ?? 0;
      predictions.push({
        rank,
        suit,
        color: colors[sample],
        confidence: rankConfidence * 0.7 + suitConfidence * 0.3,
        margin:
          marginFor(rankScores) * 0.7 +
          marginFor(suitScores) * 0.3,
        rankConfidence,
        suitConfidence,
        rankScores,
        suitScores,
        rawSuitScores,
        rankTopK: candidateTopK(
          rankScores,
          CARD_MODEL_RANK_LABELS,
          3,
        ),
        suitTopK: candidateTopK(
          suitScores,
          CARD_MODEL_SUIT_LABELS,
          3,
        ),
        modelVersion: loaded.manifest.version,
        executionProvider: loaded.provider,
      });
    }
    return predictions;
  } catch (error) {
    console.warn("Card classifier inference failed; using OCR/template fallback.", error);
    loadedClassifierPromise = Promise.resolve(null);
    return null;
  }
}
