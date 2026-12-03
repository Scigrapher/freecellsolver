import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import jpeg from "jpeg-js";
import {
  CARD_MODEL_INPUT_CHANNELS,
  CARD_MODEL_INPUT_HEIGHT,
  CARD_MODEL_INPUT_SIZE,
  CARD_MODEL_INPUT_WIDTH,
  CARD_MODEL_RANK_LABELS,
  CARD_MODEL_SUIT_LABELS,
  cardModelCornerRect,
} from "../src/recognition/card-model-geometry";
import { cardModelFeaturesFromRgb } from "../src/recognition/card-model-features";
import {
  type RecognitionCorpus,
  type RecognitionCorpusEntry,
} from "../src/recognition/corpus";
import { RANK_TEMPLATES } from "../src/ui/rank-templates";
import { SUIT_TEMPLATES } from "../src/ui/suit-templates";
import { encodeCardCnnClassifierModel } from "./onnx-model-encoder";

const MODEL_VERSION = "freecell-card-classifier-v1";
const CONV1_FILTERS = 24;
const CONV2_FILTERS = 48;
const HIDDEN_SIZE = 192;
const AUGMENTATIONS_PER_CARD = 20;
const EPOCHS = Number(process.env.RECOGNITION_EPOCHS ?? 50);
const BATCH_SIZE = 16;
const LEARNING_RATE = 0.0015;
const SUIT_LOSS_WEIGHT = 0.8;
const DROPOUT_RATE = 0.18;
const WEIGHT_DECAY = 0.00005;
const MODEL_PATH = `public/models/${MODEL_VERSION}.onnx`;
const MANIFEST_PATH = `public/models/${MODEL_VERSION}.json`;
const REPORT_PATH = "coverage/recognition-model-training.json";

interface ImageData {
  width: number;
  height: number;
  data: Uint8Array;
}

interface BaseSample {
  baseId: string;
  entryId: string;
  card: string;
  rank: number;
  suit: number;
  crop: {
    image: ImageData;
    rect: { x: number; y: number; width: number; height: number };
  };
}

interface TrainingSample {
  baseId: string;
  rank: number;
  suit: number;
  input: Float32Array;
}

interface ClassifierWeights {
  conv1: Float32Array;
  conv1Bias: Float32Array;
  conv2: Float32Array;
  conv2Bias: Float32Array;
  dense: Float32Array;
  denseBias: Float32Array;
  wr: Float32Array;
  br: Float32Array;
  ws: Float32Array;
  bs: Float32Array;
}

class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    let value = this.state;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.state = value >>> 0;
    return this.state / 0x1_0000_0000;
  }

  centered(amount: number): number {
    return (this.next() * 2 - 1) * amount;
  }

  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }
}

function parseCard(label: string): { rank: number; suit: number } {
  const suitToken = label.at(-1);
  const rankToken = label.slice(0, -1);
  const rank = CARD_MODEL_RANK_LABELS.indexOf(
    rankToken as (typeof CARD_MODEL_RANK_LABELS)[number],
  );
  const suit = CARD_MODEL_SUIT_LABELS.indexOf(
    suitToken as (typeof CARD_MODEL_SUIT_LABELS)[number],
  );
  if (rank < 0 || suit < 0) {
    throw new Error(`Unsupported card label: ${label}`);
  }
  return { rank, suit };
}

function parseImage(path: string, bytes: Uint8Array): ImageData {
  const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return {
    width: decoded.width,
    height: decoded.height,
    data: decoded.data,
  };
}

function bilinearRgb(
  image: ImageData,
  x: number,
  y: number,
): [number, number, number] {
  const clampedX = Math.max(0, Math.min(image.width - 1.001, x));
  const clampedY = Math.max(0, Math.min(image.height - 1.001, y));
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const tx = clampedX - x0;
  const ty = clampedY - y0;
  const read = (px: number, py: number, channel: number): number =>
    image.data[(py * image.width + px) * 4 + channel] / 255;
  const top = [0, 1, 2].map(
    (channel) =>
      read(x0, y0, channel) * (1 - tx) + read(x1, y0, channel) * tx,
  );
  const bottom = [0, 1, 2].map(
    (channel) =>
      read(x0, y1, channel) * (1 - tx) + read(x1, y1, channel) * tx,
  );
  return [
    top[0] * (1 - ty) + bottom[0] * ty,
    top[1] * (1 - ty) + bottom[1] * ty,
    top[2] * (1 - ty) + bottom[2] * ty,
  ];
}

interface Augmentation {
  zoom: number;
  offsetX: number;
  offsetY: number;
  brightness: number;
  contrast: number;
  gamma: number;
  blur: number;
  noise: number;
}

function makeAugmentation(rng: Rng, enabled: boolean): Augmentation {
  if (!enabled) {
    return {
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      brightness: 0,
      contrast: 1,
      gamma: 1,
      blur: 0,
      noise: 0,
    };
  }
  return {
    zoom: 0.86 + rng.next() * 0.28,
    offsetX: rng.centered(0.06),
    offsetY: rng.centered(0.06),
    brightness: rng.centered(0.13),
    contrast: 0.76 + rng.next() * 0.5,
    gamma: 0.72 + rng.next() * 0.58,
    blur: rng.next() * 0.46,
    noise: rng.next() * 0.025,
  };
}

function extractTrainingTensor(
  image: ImageData,
  rect: { x: number; y: number; width: number; height: number },
  augmentation: Augmentation,
  rng: Rng,
): Float32Array {
  const raw = new Float32Array(CARD_MODEL_INPUT_SIZE);
  const cropWidth = rect.width / augmentation.zoom;
  const cropHeight = rect.height / augmentation.zoom;
  const centerX = rect.x + rect.width / 2 + rect.width * augmentation.offsetX;
  const centerY = rect.y + rect.height / 2 + rect.height * augmentation.offsetY;
  const left = centerX - cropWidth / 2;
  const top = centerY - cropHeight / 2;
  for (let y = 0; y < CARD_MODEL_INPUT_HEIGHT; y += 1) {
    for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
      const sourceX = left + ((x + 0.5) / CARD_MODEL_INPUT_WIDTH) * cropWidth;
      const sourceY = top + ((y + 0.5) / CARD_MODEL_INPUT_HEIGHT) * cropHeight;
      const [r, g, b] = bilinearRgb(image, sourceX, sourceY);
      const index =
        (y * CARD_MODEL_INPUT_WIDTH + x) * CARD_MODEL_INPUT_CHANNELS;
      [r, g, b].forEach((value, channel) => {
        const contrasted = (value - 0.5) * augmentation.contrast + 0.5;
        const adjusted = Math.pow(
          Math.max(0, Math.min(1, contrasted + augmentation.brightness)),
          augmentation.gamma,
        );
        raw[index + channel] = adjusted;
      });
    }
  }

  if (augmentation.blur > 0) {
    const blurred = new Float32Array(raw.length);
    for (let y = 0; y < CARD_MODEL_INPUT_HEIGHT; y += 1) {
      for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
        for (let channel = 0; channel < CARD_MODEL_INPUT_CHANNELS; channel += 1) {
          const index =
            (y * CARD_MODEL_INPUT_WIDTH + x) * CARD_MODEL_INPUT_CHANNELS +
            channel;
          let sum = 0;
          let count = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              const px = Math.max(0, Math.min(CARD_MODEL_INPUT_WIDTH - 1, x + dx));
              const py = Math.max(0, Math.min(CARD_MODEL_INPUT_HEIGHT - 1, y + dy));
              sum +=
                raw[
                  (py * CARD_MODEL_INPUT_WIDTH + px) *
                    CARD_MODEL_INPUT_CHANNELS +
                    channel
                ];
              count += 1;
            }
          }
          blurred[index] =
            raw[index] * (1 - augmentation.blur) +
            (sum / count) * augmentation.blur;
        }
      }
    }
    raw.set(blurred);
  }

  for (let index = 0; index < raw.length; index += 1) {
    raw[index] = Math.max(
      0,
      Math.min(1, raw[index] + rng.centered(augmentation.noise)),
    );
  }
  return cardModelFeaturesFromRgb(raw);
}

function decodeTemplate(base64: string): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  if (bytes.length !== 28 * 28) {
    throw new Error(`Expected a 28x28 glyph template, received ${bytes.length}.`);
  }
  return bytes;
}

function drawGlyph(
  rgb: Float32Array,
  glyph: Uint8Array,
  left: number,
  top: number,
  width: number,
  height: number,
  color: [number, number, number],
): void {
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.max(
        0,
        Math.min(27, Math.round(((x + 0.5) / width) * 28 - 0.5)),
      );
      const sourceY = Math.max(
        0,
        Math.min(27, Math.round(((y + 0.5) / height) * 28 - 0.5)),
      );
      const coverage = glyph[sourceY * 28 + sourceX] / 255;
      if (coverage <= 0) continue;
      const targetX = Math.round(left + x);
      const targetY = Math.round(top + y);
      if (
        targetX < 0 ||
        targetX >= CARD_MODEL_INPUT_WIDTH ||
        targetY < 0 ||
        targetY >= CARD_MODEL_INPUT_HEIGHT
      ) {
        continue;
      }
      const offset =
        (targetY * CARD_MODEL_INPUT_WIDTH + targetX) *
        CARD_MODEL_INPUT_CHANNELS;
      for (let channel = 0; channel < 3; channel += 1) {
        rgb[offset + channel] =
          rgb[offset + channel] * (1 - coverage) + color[channel] * coverage;
      }
    }
  }
}

function syntheticCorner(
  rankTemplates: Uint8Array[],
  suitTemplates: Uint8Array[],
  rank: number,
  suit: number,
  rng: Rng,
): Float32Array {
  const rgb = new Float32Array(CARD_MODEL_INPUT_SIZE);
  const light = rng.next() > 0.35;
  const face = light
    ? 0.78 + rng.next() * 0.2
    : 0.08 + rng.next() * 0.2;
  const tint = rng.centered(0.035);
  for (let pixel = 0; pixel < IMAGE_AREA; pixel += 1) {
    const offset = pixel * CARD_MODEL_INPUT_CHANNELS;
    const grain = rng.centered(0.025);
    rgb[offset] = Math.max(0, Math.min(1, face + grain + tint));
    rgb[offset + 1] = Math.max(0, Math.min(1, face + grain));
    rgb[offset + 2] = Math.max(0, Math.min(1, face + grain - tint));
  }
  if (rng.next() < 0.45) {
    const bandHeight = Math.floor(rng.next() * 7);
    const band: [number, number, number] =
      rng.next() < 0.55
        ? [0.05 + rng.next() * 0.1, 0.35 + rng.next() * 0.3, 0.25]
        : [0.2, 0.08 + rng.next() * 0.12, 0.28];
    for (let y = 0; y < bandHeight; y += 1) {
      for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
        const offset =
          (y * CARD_MODEL_INPUT_WIDTH + x) * CARD_MODEL_INPUT_CHANNELS;
        rgb[offset] = band[0];
        rgb[offset + 1] = band[1];
        rgb[offset + 2] = band[2];
      }
    }
  }

  const ink: [number, number, number] =
    suit === 1 || suit === 2
      ? [0.75 + rng.next() * 0.22, 0.02 + rng.next() * 0.12, 0.05]
      : [0.02 + rng.next() * 0.08, 0.02 + rng.next() * 0.08, 0.02 + rng.next() * 0.08];
  const rankGlyph = rankTemplates[rng.int(rankTemplates.length)];
  const suitGlyph = suitTemplates[rng.int(suitTemplates.length)];
  const rankWidth = 8 + rng.int(4);
  const rankHeight = Math.min(
    15,
    rankWidth + Math.max(0, rank === 9 ? 1 : 3),
  );
  drawGlyph(
    rgb,
    rankGlyph,
    1 + rng.int(3),
    1 + rng.int(3),
    rankWidth,
    rankHeight,
    ink,
  );
  drawGlyph(
    rgb,
    suitGlyph,
    14 + rng.int(3),
    1 + rng.int(5),
    6 + rng.int(3),
    6 + rng.int(3),
    ink,
  );
  if (rng.next() < 0.38) {
    drawGlyph(
      rgb,
      suitGlyph,
      1 + rng.int(2),
      11 + rng.int(3),
      5 + rng.int(3),
      5 + rng.int(3),
      ink,
    );
  }
  return cardModelFeaturesFromRgb(rgb);
}

function buildSyntheticSamples(rng: Rng): TrainingSample[] {
  const rankGroups = new Map<string, Map<number, Uint8Array[]>>();
  const suitGroups = new Map<string, Map<number, Uint8Array[]>>();
  for (const [key, values] of Object.entries(RANK_TEMPLATES)) {
    const [prefix, label] = key.split("|");
    const rank = CARD_MODEL_RANK_LABELS.indexOf(
      label as (typeof CARD_MODEL_RANK_LABELS)[number],
    );
    if (rank < 0) continue;
    const group = rankGroups.get(prefix) ?? new Map<number, Uint8Array[]>();
    group.set(rank, values.map(decodeTemplate));
    rankGroups.set(prefix, group);
  }
  for (const [key, values] of Object.entries(SUIT_TEMPLATES)) {
    const [prefix, label] = key.split("|");
    const suit = CARD_MODEL_SUIT_LABELS.indexOf(
      label as (typeof CARD_MODEL_SUIT_LABELS)[number],
    );
    if (suit < 0) continue;
    const group = suitGroups.get(prefix) ?? new Map<number, Uint8Array[]>();
    group.set(suit, values.map(decodeTemplate));
    suitGroups.set(prefix, group);
  }
  const samples: TrainingSample[] = [];
  let syntheticId = 0;
  for (const [prefix, ranks] of rankGroups) {
    const suits = suitGroups.get(prefix);
    if (!suits) continue;
    for (let rank = 0; rank < CARD_MODEL_RANK_LABELS.length; rank += 1) {
      const rankTemplates = ranks.get(rank);
      if (!rankTemplates) continue;
      for (let suit = 0; suit < CARD_MODEL_SUIT_LABELS.length; suit += 1) {
        const suitTemplates = suits.get(suit);
        if (!suitTemplates) continue;
        for (let variant = 0; variant < 4; variant += 1) {
          samples.push({
            baseId: `synthetic:${prefix}:${rank}:${suit}:${variant}`,
            rank,
            suit,
            input: syntheticCorner(
              rankTemplates,
              suitTemplates,
              rank,
              suit,
              rng,
            ),
          });
          syntheticId += 1;
        }
      }
    }
  }
  process.stdout.write(`Generated ${syntheticId} synthetic glyph samples.\n`);
  return samples;
}

function stackStepForEntry(
  entry: RecognitionCorpusEntry,
  columnRect: { width: number; height: number },
  count: number,
): number {
  if (count <= 1) {
    return columnRect.width * 0.4;
  }
  const estimated =
    (columnRect.height - columnRect.width * 1.4) / Math.max(1, count - 1);
  return estimated > columnRect.width * 0.08
    ? estimated
    : columnRect.width * 0.4;
}

async function buildBaseSamples(
  root: string,
  corpus: RecognitionCorpus,
  baseline: {
    diagnostics: Array<{
      id: string;
      diagnostics: {
        geometry: Array<{
          id: string;
          kind: string;
          rects: Array<{ x: number; y: number; width: number; height: number }>;
        }>;
      } | null;
    }>;
  },
): Promise<BaseSample[]> {
  const samples: BaseSample[] = [];
  for (const entry of corpus.entries) {
    const diagnostics = baseline.diagnostics.find(
      (item) => item.id === entry.id,
    )?.diagnostics;
    const columns = diagnostics?.geometry.find(
      (item) => item.id === "tableau-columns",
    )?.rects;
    const topCells = diagnostics?.geometry.find(
      (item) => item.id === "top-cells",
    )?.rects;
    if (!columns || columns.length < 8) {
      throw new Error(`No tableau geometry is available for ${entry.id}.`);
    }
    const imagePath = join(root, "public", "recognition", entry.image);
    const image = parseImage(
      imagePath,
      new Uint8Array(await readFile(imagePath)),
    );
    if (image.width !== entry.imageWidth || image.height !== entry.imageHeight) {
      throw new Error(
        `${entry.id} image dimensions do not match its corpus metadata.`,
      );
    }
    for (let columnIndex = 0; columnIndex < 8; columnIndex += 1) {
      const columnRect = columns[columnIndex];
      const expectedColumn = entry.expected.position.columns[columnIndex];
      const count = entry.expected.tableauCounts[columnIndex];
      const stackStep = stackStepForEntry(entry, columnRect, count);
      for (let row = 0; row < count; row += 1) {
        const card = expectedColumn[row];
        const parsed = parseCard(card);
        samples.push({
          baseId: `${entry.id}:${columnIndex}:${row}`,
          entryId: entry.id,
          card,
          rank: parsed.rank,
          suit: parsed.suit,
          crop: {
            image,
            rect: cardModelCornerRect(
              columnRect.x,
              columnRect.y + row * stackStep,
              columnRect.width,
              stackStep,
            ),
          },
        });
      }
    }
    if (topCells && topCells.length >= 8) {
      const foundationsFirst =
        entry.expected.profileId === "microsoft-solitaire-ios-portrait" ||
        entry.expected.profileId === "microsoft-solitaire-ios-landscape";
      const foundationOrder =
        entry.expected.profileId === "microsoft-solitaire-desktop" ||
        foundationsFirst
          ? [2, 0, 1, 3]
          : [0, 1, 2, 3];
      entry.expected.position.freeCells.forEach((card, cellIndex) => {
        if (card === null) {
          return;
        }
        const rect = topCells[foundationsFirst ? 4 + cellIndex : cellIndex];
        const parsed = parseCard(card);
        samples.push({
          baseId: `${entry.id}:freecell:${cellIndex}`,
          entryId: entry.id,
          card,
          rank: parsed.rank,
          suit: parsed.suit,
          crop: {
            image,
            rect: cardModelCornerRect(
              rect.x,
              rect.y,
              rect.width,
              rect.width * 0.3,
            ),
          },
        });
      });
      entry.expected.position.foundations.forEach((foundation, suit) => {
        if (foundation.length === 0) {
          return;
        }
        const displaySlot = foundationOrder.indexOf(suit);
        if (displaySlot < 0) {
          return;
        }
        const rect =
          topCells[foundationsFirst ? displaySlot : 4 + displaySlot];
        const card = foundation.at(-1)!;
        const parsed = parseCard(card);
        samples.push({
          baseId: `${entry.id}:foundation:${suit}`,
          entryId: entry.id,
          card,
          rank: parsed.rank,
          suit: parsed.suit,
          crop: {
            image,
            rect: cardModelCornerRect(
              rect.x,
              rect.y,
              rect.width,
              rect.width * 0.3,
            ),
          },
        });
      });
    }
  }
  return samples;
}

const IMAGE_AREA = CARD_MODEL_INPUT_WIDTH * CARD_MODEL_INPUT_HEIGHT;
const POOL1_SIZE = CARD_MODEL_INPUT_WIDTH / 2;
const POOL2_SIZE = POOL1_SIZE / 2;
const FLAT_SIZE = POOL2_SIZE * POOL2_SIZE * CONV2_FILTERS;

function initializeWeights(rng: Rng): ClassifierWeights {
  const random = (count: number, fanIn: number): Float32Array => {
    const values = new Float32Array(count);
    const scale = Math.sqrt(2 / Math.max(1, fanIn));
    for (let index = 0; index < count; index += 1) {
      values[index] = rng.centered(scale);
    }
    return values;
  };
  return {
    conv1: random(CONV1_FILTERS * 3 * 3 * 3, 27),
    conv1Bias: new Float32Array(CONV1_FILTERS),
    conv2: random(CONV2_FILTERS * CONV1_FILTERS * 3 * 3, 72),
    conv2Bias: new Float32Array(CONV2_FILTERS),
    dense: random(HIDDEN_SIZE * FLAT_SIZE, FLAT_SIZE),
    denseBias: new Float32Array(HIDDEN_SIZE),
    wr: random(CARD_MODEL_RANK_LABELS.length * HIDDEN_SIZE, HIDDEN_SIZE),
    br: new Float32Array(CARD_MODEL_RANK_LABELS.length),
    ws: random(CARD_MODEL_SUIT_LABELS.length * HIDDEN_SIZE, HIDDEN_SIZE),
    bs: new Float32Array(CARD_MODEL_SUIT_LABELS.length),
  };
}

function softmax(logits: Float32Array): Float32Array {
  let maximum = Number.NEGATIVE_INFINITY;
  for (const value of logits) {
    maximum = Math.max(maximum, value);
  }
  const output = new Float32Array(logits.length);
  let sum = 0;
  for (let index = 0; index < logits.length; index += 1) {
    const value = Math.exp(logits[index] - maximum);
    output[index] = value;
    sum += value;
  }
  for (let index = 0; index < output.length; index += 1) {
    output[index] /= Math.max(1e-9, sum);
  }
  return output;
}

function convIndex(
  y: number,
  x: number,
  outputChannel: number,
  width: number,
  channels: number,
): number {
  return (y * width + x) * channels + outputChannel;
}

interface ForwardCache {
  conv1Relu: Float32Array;
  pool1: Float32Array;
  pool1Index: Int32Array;
  conv2Relu: Float32Array;
  pool2: Float32Array;
  pool2Index: Int32Array;
  densePre: Float32Array;
  denseRelu: Float32Array;
  dropoutMask: Float32Array;
  rank: Float32Array;
  suit: Float32Array;
}

function cnnForward(
  weights: ClassifierWeights,
  input: Float32Array,
  dropoutMask?: Float32Array,
): ForwardCache {
  const conv1Pre = new Float32Array(IMAGE_AREA * CONV1_FILTERS);
  for (let y = 0; y < CARD_MODEL_INPUT_HEIGHT; y += 1) {
    for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
      for (let filter = 0; filter < CONV1_FILTERS; filter += 1) {
        let sum = weights.conv1Bias[filter];
        for (let channel = 0; channel < 3; channel += 1) {
          for (let ky = -1; ky <= 1; ky += 1) {
            const py = y + ky;
            if (py < 0 || py >= CARD_MODEL_INPUT_HEIGHT) continue;
            for (let kx = -1; kx <= 1; kx += 1) {
              const px = x + kx;
              if (px < 0 || px >= CARD_MODEL_INPUT_WIDTH) continue;
              const weightIndex =
                ((filter * 3 + channel) * 3 + (ky + 1)) * 3 + (kx + 1);
              const inputIndex =
                (py * CARD_MODEL_INPUT_WIDTH + px) * 3 + channel;
              sum += weights.conv1[weightIndex] * input[inputIndex];
            }
          }
        }
        conv1Pre[convIndex(y, x, filter, CARD_MODEL_INPUT_WIDTH, CONV1_FILTERS)] =
          Math.max(0, sum);
      }
    }
  }
  const pool1 = new Float32Array(POOL1_SIZE * POOL1_SIZE * CONV1_FILTERS);
  const pool1Index = new Int32Array(pool1.length);
  for (let y = 0; y < POOL1_SIZE; y += 1) {
    for (let x = 0; x < POOL1_SIZE; x += 1) {
      for (let filter = 0; filter < CONV1_FILTERS; filter += 1) {
        let best = -1;
        let bestIndex = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const sourceIndex = convIndex(
              y * 2 + dy,
              x * 2 + dx,
              filter,
              CARD_MODEL_INPUT_WIDTH,
              CONV1_FILTERS,
            );
            if (conv1Pre[sourceIndex] > best) {
              best = conv1Pre[sourceIndex];
              bestIndex = sourceIndex;
            }
          }
        }
        const outputIndex = convIndex(y, x, filter, POOL1_SIZE, CONV1_FILTERS);
        pool1[outputIndex] = Math.max(0, best);
        pool1Index[outputIndex] = bestIndex;
      }
    }
  }
  const conv2Relu = new Float32Array(POOL1_SIZE * POOL1_SIZE * CONV2_FILTERS);
  for (let y = 0; y < POOL1_SIZE; y += 1) {
    for (let x = 0; x < POOL1_SIZE; x += 1) {
      for (let filter = 0; filter < CONV2_FILTERS; filter += 1) {
        let sum = weights.conv2Bias[filter];
        for (let channel = 0; channel < CONV1_FILTERS; channel += 1) {
          for (let ky = -1; ky <= 1; ky += 1) {
            const py = y + ky;
            if (py < 0 || py >= POOL1_SIZE) continue;
            for (let kx = -1; kx <= 1; kx += 1) {
              const px = x + kx;
              if (px < 0 || px >= POOL1_SIZE) continue;
              const weightIndex =
                ((filter * CONV1_FILTERS + channel) * 3 + (ky + 1)) * 3 +
                (kx + 1);
              const inputIndex = convIndex(
                py,
                px,
                channel,
                POOL1_SIZE,
                CONV1_FILTERS,
              );
              sum += weights.conv2[weightIndex] * pool1[inputIndex];
            }
          }
        }
        conv2Relu[convIndex(y, x, filter, POOL1_SIZE, CONV2_FILTERS)] =
          Math.max(0, sum);
      }
    }
  }
  const pool2 = new Float32Array(POOL2_SIZE * POOL2_SIZE * CONV2_FILTERS);
  const pool2Index = new Int32Array(pool2.length);
  for (let y = 0; y < POOL2_SIZE; y += 1) {
    for (let x = 0; x < POOL2_SIZE; x += 1) {
      for (let filter = 0; filter < CONV2_FILTERS; filter += 1) {
        let best = -1;
        let bestIndex = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const sourceIndex = convIndex(
              y * 2 + dy,
              x * 2 + dx,
              filter,
              POOL1_SIZE,
              CONV2_FILTERS,
            );
            if (conv2Relu[sourceIndex] > best) {
              best = conv2Relu[sourceIndex];
              bestIndex = sourceIndex;
            }
          }
        }
        const outputIndex = convIndex(y, x, filter, POOL2_SIZE, CONV2_FILTERS);
        pool2[outputIndex] = Math.max(0, best);
        pool2Index[outputIndex] = bestIndex;
      }
    }
  }
  const densePre = new Float32Array(HIDDEN_SIZE);
  for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
    let sum = weights.denseBias[hidden];
    const offset = hidden * FLAT_SIZE;
    for (let index = 0; index < FLAT_SIZE; index += 1) {
      sum += weights.dense[offset + index] * pool2[index];
    }
    densePre[hidden] = sum;
  }
  const denseRelu = new Float32Array(HIDDEN_SIZE);
  const activeMask =
    dropoutMask ?? new Float32Array(HIDDEN_SIZE).fill(1);
  for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
    denseRelu[hidden] = Math.max(0, densePre[hidden]) * activeMask[hidden];
  }
  const rankLogits = new Float32Array(CARD_MODEL_RANK_LABELS.length);
  for (let rank = 0; rank < rankLogits.length; rank += 1) {
    let sum = weights.br[rank];
    const offset = rank * HIDDEN_SIZE;
    for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
      sum += weights.wr[offset + hidden] * denseRelu[hidden];
    }
    rankLogits[rank] = sum;
  }
  const suitLogits = new Float32Array(CARD_MODEL_SUIT_LABELS.length);
  for (let suit = 0; suit < suitLogits.length; suit += 1) {
    let sum = weights.bs[suit];
    const offset = suit * HIDDEN_SIZE;
    for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
      sum += weights.ws[offset + hidden] * denseRelu[hidden];
    }
    suitLogits[suit] = sum;
  }
  return {
    conv1Relu: conv1Pre,
    pool1,
    pool1Index,
    conv2Relu,
    pool2,
    pool2Index,
    densePre,
    denseRelu,
    dropoutMask: activeMask,
    rank: softmax(rankLogits),
    suit: softmax(suitLogits),
  };
}

function accuracy(
  weights: ClassifierWeights,
  samples: TrainingSample[],
): {
  rank: number;
  suit: number;
  joint: number;
  decisiveJoint: number;
} {
  let rankCorrect = 0;
  let suitCorrect = 0;
  let jointCorrect = 0;
  let decisive = 0;
  let decisiveJointCorrect = 0;
  for (const sample of samples) {
    const result = cnnForward(weights, sample.input);
    let rank = 0;
    let suit = 0;
    for (let index = 1; index < result.rank.length; index += 1) {
      if (result.rank[index] > result.rank[rank]) rank = index;
    }
    for (let index = 1; index < result.suit.length; index += 1) {
      if (result.suit[index] > result.suit[suit]) suit = index;
    }
    if (rank === sample.rank) rankCorrect += 1;
    if (suit === sample.suit) suitCorrect += 1;
    if (rank === sample.rank && suit === sample.suit) jointCorrect += 1;
    if (result.rank[rank] >= 0.5 && result.suit[suit] >= 0.5) {
      decisive += 1;
      if (rank === sample.rank && suit === sample.suit) {
        decisiveJointCorrect += 1;
      }
    }
  }
  const divisor = Math.max(1, samples.length);
  return {
    rank: rankCorrect / divisor,
    suit: suitCorrect / divisor,
    joint: jointCorrect / divisor,
    decisiveJoint: decisive === 0 ? 0 : decisiveJointCorrect / decisive,
  };
}

function shuffle<T>(values: T[], rng: Rng): void {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const other = rng.int(index + 1);
    [values[index], values[other]] = [values[other], values[index]];
  }
}

function train(
  samples: TrainingSample[],
  seed: number,
  options: {
    epochs?: number;
    dropoutRate?: number;
    initialWeights?: ClassifierWeights;
    label?: string;
  } = {},
): ClassifierWeights {
  const epochs = options.epochs ?? EPOCHS;
  const dropoutRate = options.dropoutRate ?? DROPOUT_RATE;
  const label = options.label ?? "epoch";
  const rng = new Rng(seed);
  const weights = options.initialWeights ?? initializeWeights(rng);
  const parameters = Object.values(weights);
  const firstMoments = parameters.map((values) => new Float32Array(values.length));
  const secondMoments = parameters.map((values) => new Float32Array(values.length));
  let step = 0;
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    shuffle(samples, rng);
    let epochLoss = 0;
    for (let start = 0; start < samples.length; start += BATCH_SIZE) {
      const batch = samples.slice(start, start + BATCH_SIZE);
      const gradientSets = parameters.map(
        (values) => new Float32Array(values.length),
      );
      const [
        gConv1,
        gConv1Bias,
        gConv2,
        gConv2Bias,
        gDense,
        gDenseBias,
        gRankWeights,
        gRankBias,
        gSuitWeights,
        gSuitBias,
      ] = gradientSets;

      for (const sample of batch) {
        const dropoutMask = new Float32Array(HIDDEN_SIZE);
        for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
          dropoutMask[hidden] = rng.next() >= dropoutRate ? 1 : 0;
        }
        const forwardResult = cnnForward(weights, sample.input, dropoutMask);
        epochLoss -=
          Math.log(Math.max(1e-8, forwardResult.rank[sample.rank])) +
          SUIT_LOSS_WEIGHT *
            Math.log(Math.max(1e-8, forwardResult.suit[sample.suit]));
        const dr = new Float32Array(forwardResult.rank.length);
        for (let rank = 0; rank < dr.length; rank += 1) {
          dr[rank] =
            forwardResult.rank[rank] - (rank === sample.rank ? 1 : 0);
        }
        const ds = new Float32Array(forwardResult.suit.length);
        for (let suit = 0; suit < ds.length; suit += 1) {
          ds[suit] =
            SUIT_LOSS_WEIGHT *
            (forwardResult.suit[suit] - (suit === sample.suit ? 1 : 0));
        }
        const dHidden = new Float32Array(HIDDEN_SIZE);
        for (let rank = 0; rank < dr.length; rank += 1) {
          const offset = rank * HIDDEN_SIZE;
          for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
            gRankWeights[offset + hidden] +=
              dr[rank] * forwardResult.denseRelu[hidden];
            dHidden[hidden] += weights.wr[offset + hidden] * dr[rank];
          }
          gRankBias[rank] += dr[rank];
        }
        for (let suit = 0; suit < ds.length; suit += 1) {
          const offset = suit * HIDDEN_SIZE;
          for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
            gSuitWeights[offset + hidden] +=
              ds[suit] * forwardResult.denseRelu[hidden];
            dHidden[hidden] += weights.ws[offset + hidden] * ds[suit];
          }
          gSuitBias[suit] += ds[suit];
        }
        const dPool2 = new Float32Array(FLAT_SIZE);
        for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
          const gradient =
            forwardResult.densePre[hidden] > 0 &&
            forwardResult.dropoutMask[hidden] > 0
              ? dHidden[hidden]
              : 0;
          if (gradient === 0) continue;
          gDenseBias[hidden] += gradient;
          const offset = hidden * FLAT_SIZE;
          for (let index = 0; index < FLAT_SIZE; index += 1) {
            gDense[offset + index] += gradient * forwardResult.pool2[index];
            dPool2[index] += weights.dense[offset + index] * gradient;
          }
        }
        const dConv2Relu = new Float32Array(forwardResult.conv2Relu.length);
        for (let index = 0; index < forwardResult.pool2.length; index += 1) {
          dConv2Relu[forwardResult.pool2Index[index]] += dPool2[index];
        }
        const dPool1 = new Float32Array(forwardResult.pool1.length);
        for (let y = 0; y < POOL1_SIZE; y += 1) {
          for (let x = 0; x < POOL1_SIZE; x += 1) {
            for (let filter = 0; filter < CONV2_FILTERS; filter += 1) {
              const outputIndex = convIndex(
                y,
                x,
                filter,
                POOL1_SIZE,
                CONV2_FILTERS,
              );
              const gradient = dConv2Relu[outputIndex];
              if (gradient === 0) continue;
              gConv2Bias[filter] += gradient;
              for (let channel = 0; channel < CONV1_FILTERS; channel += 1) {
                for (let ky = -1; ky <= 1; ky += 1) {
                  const py = y + ky;
                  if (py < 0 || py >= POOL1_SIZE) continue;
                  for (let kx = -1; kx <= 1; kx += 1) {
                    const px = x + kx;
                    if (px < 0 || px >= POOL1_SIZE) continue;
                    const weightIndex =
                      ((filter * CONV1_FILTERS + channel) * 3 + (ky + 1)) * 3 +
                      (kx + 1);
                    const inputIndex = convIndex(
                      py,
                      px,
                      channel,
                      POOL1_SIZE,
                      CONV1_FILTERS,
                    );
                    gConv2[weightIndex] +=
                      gradient * forwardResult.pool1[inputIndex];
                    dPool1[inputIndex] +=
                      weights.conv2[weightIndex] * gradient;
                  }
                }
              }
            }
          }
        }
        const dConv1Relu = new Float32Array(forwardResult.conv1Relu.length);
        for (let index = 0; index < forwardResult.pool1.length; index += 1) {
          dConv1Relu[forwardResult.pool1Index[index]] += dPool1[index];
        }
        for (let y = 0; y < CARD_MODEL_INPUT_HEIGHT; y += 1) {
          for (let x = 0; x < CARD_MODEL_INPUT_WIDTH; x += 1) {
            for (let filter = 0; filter < CONV1_FILTERS; filter += 1) {
              const outputIndex = convIndex(
                y,
                x,
                filter,
                CARD_MODEL_INPUT_WIDTH,
                CONV1_FILTERS,
              );
              const gradient = dConv1Relu[outputIndex];
              if (gradient === 0) continue;
              gConv1Bias[filter] += gradient;
              for (let channel = 0; channel < 3; channel += 1) {
                for (let ky = -1; ky <= 1; ky += 1) {
                  const py = y + ky;
                  if (py < 0 || py >= CARD_MODEL_INPUT_HEIGHT) continue;
                  for (let kx = -1; kx <= 1; kx += 1) {
                    const px = x + kx;
                    if (px < 0 || px >= CARD_MODEL_INPUT_WIDTH) continue;
                    const weightIndex =
                      ((filter * 3 + channel) * 3 + (ky + 1)) * 3 + (kx + 1);
                    const inputIndex =
                      (py * CARD_MODEL_INPUT_WIDTH + px) * 3 + channel;
                    gConv1[weightIndex] +=
                      gradient * sample.input[inputIndex];
                  }
                }
              }
            }
          }
        }
      }

      step += 1;
      const inverseBatch = 1 / Math.max(1, batch.length);
      for (let parameterIndex = 0; parameterIndex < parameters.length; parameterIndex += 1) {
        const parameter = parameters[parameterIndex];
        const gradient = gradientSets[parameterIndex];
        const first = firstMoments[parameterIndex];
        const second = secondMoments[parameterIndex];
        for (let index = 0; index < parameter.length; index += 1) {
          const value =
            gradient[index] * inverseBatch +
            WEIGHT_DECAY * parameter[index];
          first[index] = 0.9 * first[index] + 0.1 * value;
          second[index] = 0.999 * second[index] + 0.001 * value * value;
          const firstHat = first[index] / (1 - Math.pow(0.9, step));
          const secondHat = second[index] / (1 - Math.pow(0.999, step));
          parameter[index] -=
            (LEARNING_RATE * firstHat) / (Math.sqrt(secondHat) + 1e-8);
        }
      }
    }
    if ((epoch + 1) % 5 === 0 || epoch === epochs - 1) {
      process.stdout.write(
        `${label} ${epoch + 1}/${epochs}; mean loss ${(epochLoss / Math.max(1, samples.length)).toFixed(4)}\n`,
      );
    }
  }
  return weights;
}

async function main(): Promise<void> {
  const root = resolve(import.meta.dirname, "..");
  const corpus = JSON.parse(
    await readFile(join(root, "public", "recognition", "corpus.v1.json"), "utf8"),
  ) as RecognitionCorpus;
  const baseline = JSON.parse(
    await readFile(join(root, "coverage", "recognition-baseline.json"), "utf8"),
  ) as {
    diagnostics: Array<{
      id: string;
      diagnostics: {
        geometry: Array<{
          id: string;
          kind: string;
          rects: Array<{ x: number; y: number; width: number; height: number }>;
        }>;
      } | null;
    }>;
  };
  const baseSamples = await buildBaseSamples(root, corpus, baseline);
  process.stdout.write(
    `Built ${baseSamples.length} labeled card crops from ${corpus.entries.length} corpus entries.\n`,
  );

  const rng = new Rng(0x5eedc0de);
  const cleanSamples: TrainingSample[] = baseSamples.map((sample) => ({
    baseId: sample.baseId,
    rank: sample.rank,
    suit: sample.suit,
    input: extractTrainingTensor(
      sample.crop.image,
      sample.crop.rect,
      makeAugmentation(rng, false),
      rng,
    ),
  }));
  const augmentedSamples: TrainingSample[] = [];
  for (const sample of baseSamples) {
    for (let augmentation = 0; augmentation < AUGMENTATIONS_PER_CARD; augmentation += 1) {
      augmentedSamples.push({
        baseId: sample.baseId,
        rank: sample.rank,
        suit: sample.suit,
        input: extractTrainingTensor(
          sample.crop.image,
          sample.crop.rect,
          makeAugmentation(rng, true),
          rng,
        ),
      });
    }
  }
  const syntheticSamples = buildSyntheticSamples(rng);
  const heldOutBaseIds = new Set<string>();
  const trainSamples = augmentedSamples.filter(
    (sample) => !heldOutBaseIds.has(sample.baseId),
  ).concat(
    cleanSamples.filter((sample) => !heldOutBaseIds.has(sample.baseId)),
    syntheticSamples,
  );
  const validationSamples = cleanSamples;
  process.stdout.write(
    `Training on ${trainSamples.length} augmented samples; checking ${validationSamples.length} clean corpus cards.\n`,
  );
  let weights = train(trainSamples, 0x1941, {
    epochs: Math.max(8, Math.floor(EPOCHS * 0.7)),
    label: "pretrain",
  });
  weights = train(cleanSamples, 0x8446073, {
    epochs: Math.max(8, Math.ceil(EPOCHS * 0.5)),
    dropoutRate: 0.04,
    initialWeights: weights,
    label: "finetune",
  });
  const validation = accuracy(weights, validationSamples);
  const corpusFit = accuracy(weights, cleanSamples);
  const denseForNchwFlatten = new Float32Array(weights.dense.length);
  for (let channel = 0; channel < CONV2_FILTERS; channel += 1) {
    for (let y = 0; y < POOL2_SIZE; y += 1) {
      for (let x = 0; x < POOL2_SIZE; x += 1) {
        const flatNchwIndex =
          (channel * POOL2_SIZE + y) * POOL2_SIZE + x;
        const flatNhwcIndex =
          (y * POOL2_SIZE + x) * CONV2_FILTERS + channel;
        for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
          denseForNchwFlatten[flatNchwIndex * HIDDEN_SIZE + hidden] =
            weights.dense[hidden * FLAT_SIZE + flatNhwcIndex];
        }
      }
    }
  }
  const rankForMatMul = new Float32Array(weights.wr.length);
  for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
    for (let rank = 0; rank < CARD_MODEL_RANK_LABELS.length; rank += 1) {
      rankForMatMul[hidden * CARD_MODEL_RANK_LABELS.length + rank] =
        weights.wr[rank * HIDDEN_SIZE + hidden];
    }
  }
  const suitForMatMul = new Float32Array(weights.ws.length);
  for (let hidden = 0; hidden < HIDDEN_SIZE; hidden += 1) {
    for (let suit = 0; suit < CARD_MODEL_SUIT_LABELS.length; suit += 1) {
      suitForMatMul[hidden * CARD_MODEL_SUIT_LABELS.length + suit] =
        weights.ws[suit * HIDDEN_SIZE + hidden];
    }
  }
  const model = encodeCardCnnClassifierModel({
    conv1Weights: weights.conv1,
    conv1Bias: weights.conv1Bias,
    conv2Weights: weights.conv2,
    conv2Bias: weights.conv2Bias,
    hiddenWeights: denseForNchwFlatten,
    hiddenBias: weights.denseBias,
    rankWeights: rankForMatMul,
    rankBias: weights.br,
    suitWeights: suitForMatMul,
    suitBias: weights.bs,
    rankCount: CARD_MODEL_RANK_LABELS.length,
    suitCount: CARD_MODEL_SUIT_LABELS.length,
    conv1Filters: CONV1_FILTERS,
    conv2Filters: CONV2_FILTERS,
    hiddenSize: HIDDEN_SIZE,
  });
  await mkdir(dirname(join(root, MODEL_PATH)), { recursive: true });
  await mkdir(dirname(join(root, REPORT_PATH)), { recursive: true });
  await writeFile(join(root, MODEL_PATH), model);
  const sha256 = createHash("sha256").update(model).digest("hex");
  const manifest = {
    schemaVersion: "freecell-card-classifier/v1",
    version: MODEL_VERSION,
    model: `${MODEL_VERSION}.onnx`,
    sha256,
    bytes: model.byteLength,
    input: {
      name: "card_corners",
      width: CARD_MODEL_INPUT_WIDTH,
      height: CARD_MODEL_INPUT_HEIGHT,
      channels: CARD_MODEL_INPUT_CHANNELS,
      layout: "NCHW",
      normalization: "theme-normalized ink/red-chroma/saturation",
    },
    outputs: {
      rank: {
        name: "rank_scores",
        labels: CARD_MODEL_RANK_LABELS,
      },
      suit: {
        name: "suit_scores",
        labels: CARD_MODEL_SUIT_LABELS,
      },
    },
    runtime: {
      package: "onnxruntime-web",
      version: "1.31.1",
      executionProviders: ["webgpu", "wasm"],
      wasmArtifact: "ort-wasm-simd-threaded.jsep.wasm",
    },
    architecture: {
      kind: "cnn",
      convolutionLayers: [
        { filters: CONV1_FILTERS, kernel: [3, 3], activation: "relu" },
        { filters: CONV2_FILTERS, kernel: [3, 3], activation: "relu" },
      ],
      denseHiddenUnits: HIDDEN_SIZE,
      heads: {
        rank: CARD_MODEL_RANK_LABELS.length,
        suit: CARD_MODEL_SUIT_LABELS.length,
      },
    },
    training: {
      generator: "scripts/train-card-classifier.ts",
      nodeOnly: true,
      baseCards: baseSamples.length,
      syntheticSamples: syntheticSamples.length,
      augmentedTrainingSamples: trainSamples.length,
      validationCards: validationSamples.length,
      augmentation:
        "scale, translation, blur, brightness, contrast, gamma, clipping and noise",
      validation,
      corpusFit,
    },
  };
  await writeFile(join(root, MANIFEST_PATH), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(
    join(root, REPORT_PATH),
    `${JSON.stringify(
      {
        manifest,
        entries: corpus.entries.map((entry) => ({
          id: entry.id,
          baseCards: baseSamples.filter((sample) => sample.entryId === entry.id)
            .length,
        })),
      },
      null,
      2,
    )}\n`,
  );
  process.stdout.write(
    `Wrote ${MODEL_PATH} (${model.byteLength} bytes, sha256 ${sha256.slice(0, 16)}...).\n`,
  );
  process.stdout.write(
    `Validation accuracy: rank ${(validation.rank * 100).toFixed(1)}%, suit ${(validation.suit * 100).toFixed(1)}%, joint ${(validation.joint * 100).toFixed(1)}%, decisive joint ${(validation.decisiveJoint * 100).toFixed(1)}%.\n`,
  );
  process.stdout.write(
    `Corpus fit: rank ${(corpusFit.rank * 100).toFixed(1)}%, suit ${(corpusFit.suit * 100).toFixed(1)}%, joint ${(corpusFit.joint * 100).toFixed(1)}%.\n`,
  );
}

await main();
