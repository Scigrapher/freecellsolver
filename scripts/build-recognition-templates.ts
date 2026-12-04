import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import { CARD_COUNT, cardCode, type Card } from "../src/solver/cards";
import {
  RECOGNITION_TEMPLATE_SCHEMA_VERSION,
  type AppearanceSignature,
  type BoardGeometryTemplate,
  type RecognitionTemplate,
  type RecognitionTemplateFile,
} from "../src/recognition/templates";
import {
  cardColumnBottom,
  measureGeometry,
} from "../src/recognition/template-recognizer";

interface DecodedImage {
  width: number;
  height: number;
  data: Uint8Array;
}

interface SidecarState {
  tableaus: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
}

interface MeasuredBoard {
  file: string;
  width: number;
  height: number;
  felt: [number, number, number];
  cardWidth: number;
  cardHeight: number;
  columnLefts: number[];
  topRowTop: number;
  tableauTop: number;
  stackStep: number;
  appearance: AppearanceSignature;
}

const REFERENCE_WIDTH = 72;
const REFERENCE_HEIGHT = 32;
const MICROSOFT_FOUNDATION_ORDER = [2, 0, 1, 3] as const;
const testContentDirectory = fileURLToPath(
  new URL("../test-content/", import.meta.url),
);
const targetDirectory = fileURLToPath(
  new URL("../public/recognition/templates/", import.meta.url),
);
const targetFile = join(targetDirectory, "ms-solitaire.v1.json");

function isCardToken(token: string): boolean {
  return /^(10|[A2-9JQK])[CDHS]$/.test(token);
}

function tokenCard(token: string): Card {
  const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  return ranks.indexOf(token.slice(0, -1)) + "CDHS".indexOf(token.slice(-1)) * 13;
}

function readSidecar(imageFile: string): SidecarState | null {
  const sidecarPath = join(testContentDirectory, `${imageFile}.json`);
  try {
    const parsed = JSON.parse(readFileSync(sidecarPath, "utf8")) as {
      gameState?: SidecarState;
    };
    return parsed.gameState ?? null;
  } catch {
    return null;
  }
}

function decodeJpeg(file: string): DecodedImage {
  const decoded = jpeg.decode(readFileSync(file), { useTArray: true });
  return {
    width: decoded.width,
    height: decoded.height,
    data: decoded.data,
  };
}

function luma(data: Uint8Array, width: number, x: number, y: number): number {
  const offset = (y * width + x) * 4;
  return (
    0.299 * data[offset] +
    0.587 * data[offset + 1] +
    0.114 * data[offset + 2]
  );
}

function modalColor(
  image: DecodedImage,
  region: { left: number; right: number; top: number; bottom: number },
): [number, number, number] {
  const buckets = new Map<number, number>();
  for (let y = region.top; y < region.bottom; y += 2) {
    for (let x = region.left; x < region.right; x += 2) {
      const offset = (y * image.width + x) * 4;
      const key =
        ((image.data[offset] >> 4) << 8) |
        ((image.data[offset + 1] >> 4) << 4) |
        (image.data[offset + 2] >> 4);
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
  }
  let bestKey = 0;
  let bestCount = -1;
  for (const [key, count] of buckets) {
    if (count > bestCount) {
      bestCount = count;
      bestKey = key;
    }
  }
  return [
    ((bestKey >> 8) & 15) * 16 + 8,
    ((bestKey >> 4) & 15) * 16 + 8,
    (bestKey & 15) * 16 + 8,
  ];
}

function feltThreshold(felt: readonly number[]): number {
  return Math.max(60, 0.45 * (felt[0] + felt[1] + felt[2]));
}

/**
 * Splits felt pixels from card pixels without assuming a card colour. The two
 * clusters (background vs. card face) are well separated in felt-distance
 * space for every theme, including the dark card faces.
 */
function otsuFeltThreshold(
  image: DecodedImage,
  felt: readonly number[],
  region: { left: number; right: number; top: number; bottom: number },
): number {
  const histogram = new Uint32Array(256);
  let samples = 0;
  for (let y = region.top; y < region.bottom; y += 2) {
    for (let x = region.left; x < region.right; x += 2) {
      const distance = distanceToFelt(
        image.data,
        (y * image.width + x) * 4,
        felt,
      );
      histogram[Math.min(255, distance)] += 1;
      samples += 1;
    }
  }
  if (samples === 0) {
    return 150;
  }
  let total = 0;
  for (let level = 0; level < 256; level += 1) {
    total += level * histogram[level];
  }
  let backgroundWeight = 0;
  let backgroundSum = 0;
  let bestVariance = -1;
  let bestThreshold = 64;
  for (let level = 0; level < 256; level += 1) {
    backgroundWeight += histogram[level];
    if (backgroundWeight === 0) {
      continue;
    }
    const foregroundWeight = samples - backgroundWeight;
    if (foregroundWeight === 0) {
      break;
    }
    backgroundSum += level * histogram[level];
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (total - backgroundSum) / foregroundWeight;
    const variance =
      backgroundWeight *
      foregroundWeight *
      (backgroundMean - foregroundMean) *
      (backgroundMean - foregroundMean);
    if (variance > bestVariance) {
      bestVariance = variance;
      bestThreshold = level;
    }
  }
  return Math.max(55, Math.min(200, bestThreshold));
}

function fullWidthFaceFraction(
  image: DecodedImage,
  felt: readonly number[],
  y: number,
  threshold: number,
): number {
  let hits = 0;
  let samples = 0;
  for (let x = 0; x < image.width; x += 4) {
    samples += 1;
    const offset = (y * image.width + x) * 4;
    if (distanceToFelt(image.data, offset, felt) > threshold) {
      hits += 1;
    }
  }
  return samples === 0 ? 0 : hits / samples;
}

function detectToolbarBottom(
  image: DecodedImage,
  felt: readonly number[],
  threshold: number,
): number {
  let sawToolbar = false;
  for (let y = 1; y < Math.round(image.height * 0.25); y += 1) {
    const fraction = fullWidthFaceFraction(image, felt, y, threshold);
    if (fraction > 0.5) {
      sawToolbar = true;
    } else if (sawToolbar && fraction < 0.15) {
      return y;
    }
  }
  return Math.round(image.height * 0.1);
}

function distanceToFelt(
  data: Uint8Array,
  offset: number,
  felt: readonly number[],
): number {
  return (
    Math.abs(data[offset] - felt[0]) +
    Math.abs(data[offset + 1] - felt[1]) +
    Math.abs(data[offset + 2] - felt[2])
  );
}

function cardFaceFraction(
  image: DecodedImage,
  felt: readonly number[],
  left: number,
  right: number,
  y: number,
  threshold: number,
  overrideFelt?: readonly number[],
): number {
  const background = overrideFelt ?? felt;
  let hits = 0;
  let samples = 0;
  for (let x = left; x < right; x += 2) {
    samples += 1;
    const offset = (y * image.width + x) * 4;
    if (distanceToFelt(image.data, offset, background) > threshold) {
      hits += 1;
    }
  }
  return samples === 0 ? 0 : hits / samples;
}

function runsInColumn(
  image: DecodedImage,
  felt: readonly number[],
  left: number,
  width: number,
  from: number,
  to: number,
  threshold: number,
): Array<{ top: number; bottom: number }> {
  const runs: Array<{ top: number; bottom: number }> = [];
  let start = -1;
  for (let y = from; y < to; y += 1) {
    const fraction = cardFaceFraction(
      image,
      felt,
      left,
      left + width,
      y,
      threshold,
    );
    const active = fraction > 0.5;
    if (active && start < 0) {
      start = y;
    } else if (!active && start >= 0) {
      if (y - start > 3) {
        runs.push({ top: start, bottom: y });
      }
      start = -1;
    }
  }
  if (start >= 0) {
    runs.push({ top: start, bottom: to });
  }
  return runs;
}

function proportionLattice(width: number): Array<{ left: number; width: number }> {
  const cardWidth = Math.round(width * 0.0762);
  const pitch = width * 0.1085;
  const start = width * 0.0806;
  return Array.from({ length: 8 }, (_, slot) => ({
    left: Math.round(start + slot * pitch),
    width: cardWidth,
  }));
}

function detectColumns(
  image: DecodedImage,
  felt: readonly number[],
  cardHeight: number,
  faceThreshold: number,
): Array<{ left: number; width: number }> {
  const from = Math.round(image.height * 0.30);
  const to = Math.round(image.height * 0.86);
  const profile = new Uint32Array(image.width);
  let rows = 0;
  for (let y = from; y < to; y += 2) {
    rows += 1;
    for (let x = 0; x < image.width; x += 1) {
      if (
        distanceToFelt(image.data, (y * image.width + x) * 4, felt) >
        faceThreshold
      ) {
        profile[x] += 1;
      }
    }
  }
  const threshold = Math.max(3, Math.floor(rows * 0.35));
  const runs: Array<{ left: number; right: number }> = [];
  let start = -1;
  for (let x = 0; x <= image.width; x += 1) {
    const active = x < image.width && profile[x] >= threshold;
    if (active && start < 0) {
      start = x;
    } else if (!active && start >= 0) {
      runs.push({ left: start, right: x });
      start = -1;
    }
  }
  const expected = proportionLattice(image.width);
  const expectedWidth = expected[0].width;
  const cardRuns = runs.filter(
    (run) =>
      run.right - run.left >= expectedWidth * 0.5 &&
      run.right - run.left <= expectedWidth * 1.6,
  );
  if (cardRuns.length < 4) {
    return expected;
  }
  const measuredWidth =
    [...cardRuns]
      .map((run) => run.right - run.left)
      .sort((a, b) => a - b)[
      Math.floor(cardRuns.length / 2)
    ] ?? expectedWidth;
  const pitchCandidates: number[] = [];
  for (let first = 0; first < cardRuns.length; first += 1) {
    for (let second = first + 1; second < cardRuns.length; second += 1) {
      const gap = Math.abs(cardRuns[second].left - cardRuns[first].left);
      for (let slots = 1; slots <= 4; slots += 1) {
        const candidate = gap / slots;
        if (candidate >= expected[0].width * 0.9 && candidate <= expected[0].width * 1.9) {
          pitchCandidates.push(candidate);
        }
      }
    }
  }
  const pitch =
    pitchCandidates.sort((a, b) => a - b)[
      Math.floor(pitchCandidates.length / 2)
    ] ?? image.width * 0.1085;
  let bestStart = expected[0].left;
  let bestResidual = Number.POSITIVE_INFINITY;
  for (const run of cardRuns) {
    for (let slot = 0; slot < 8; slot += 1) {
      const candidate = run.left - slot * pitch;
      let residual = 0;
      for (const observed of cardRuns) {
        const nearest = Math.max(
          0,
          Math.min(7, Math.round((observed.left - candidate) / pitch)),
        );
        residual += Math.abs(observed.left - (candidate + nearest * pitch));
      }
      if (residual < bestResidual) {
        bestResidual = residual;
        bestStart = candidate;
      }
    }
  }
  return Array.from({ length: 8 }, (_, slot) => ({
    left: Math.round(bestStart + slot * pitch),
    width: Math.round(measuredWidth),
  }));
}

function detectBottomBarTop(
  image: DecodedImage,
  felt: readonly number[],
  threshold: number,
): number {
  let streak = 0;
  for (let y = Math.round(image.height * 0.7); y < image.height; y += 1) {
    if (fullWidthFaceFraction(image, felt, y, threshold) > 0.8) {
      streak += 1;
      if (streak >= 12) {
        return y - streak + 1;
      }
    } else {
      streak = 0;
    }
  }
  return image.height;
}

function detectTopRow(
  image: DecodedImage,
  felt: readonly number[],
  columns: ReadonlyArray<{ left: number; width: number }>,
  toolbarBottom: number,
  tableauTop: number,
  cardHeight: number,
  threshold: number,
): { top: number; bottom: number } {
  const tops: number[] = [];
  const limit = Math.min(
    tableauTop - Math.round(cardHeight * 0.2),
    Math.round(image.height * 0.35),
  );
  for (const column of columns) {
    for (let y = toolbarBottom + 2; y < limit; y += 1) {
      if (
        cardFaceFraction(
          image,
          felt,
          column.left,
          column.left + column.width,
          y,
          threshold,
        ) > 0.6
      ) {
        tops.push(y);
        break;
      }
    }
  }
  const top =
    tops.length > 0
      ? median(tops)
      : tableauTop - cardHeight - Math.round(image.width * 0.015);
  return { top, bottom: top + cardHeight };
}

function detectTableauTop(
  image: DecodedImage,
  felt: readonly number[],
  columns: ReadonlyArray<{ left: number; width: number }>,
  searchFrom: number,
  threshold: number,
): number {
  for (let y = searchFrom; y < image.height * 0.6; y += 1) {
    let active = 0;
    for (const column of columns) {
      if (
        cardFaceFraction(
          image,
          felt,
          column.left,
          column.left + column.width,
          y,
          threshold,
        ) > 0.6
      ) {
        active += 1;
      }
    }
    if (active >= 6) {
      return y;
    }
  }
  return Math.round(image.height * 0.31);
}

function columnExtent(
  image: DecodedImage,
  felt: readonly number[],
  column: { left: number; width: number },
  from: number,
  to: number,
  threshold: number,
): { top: number; bottom: number } {
  // The felt vignette darkens towards the edges, so measure against the felt
  // directly below this column instead of the global sample.
  const sampleX = Math.min(
    image.width - 1,
    column.left + Math.round(column.width / 2),
  );
  const sampleY = Math.min(image.height - 1, Math.round(image.height * 0.88));
  const sampleOffset = (sampleY * image.width + sampleX) * 4;
  const localFelt =
    distanceToFelt(image.data, sampleOffset, felt) < 80
      ? [
          image.data[sampleOffset],
          image.data[sampleOffset + 1],
          image.data[sampleOffset + 2],
        ]
      : felt;
  let top = -1;
  let bottom = -1;
  for (let y = from; y < to; y += 1) {
    if (
      cardFaceFraction(
        image,
        felt,
        column.left,
        column.left + column.width,
        y,
        threshold,
        localFelt,
      ) > 0.6
    ) {
      if (top < 0) {
        top = y;
      }
      bottom = y;
    }
  }
  if (top < 0) {
    return { top: from, bottom: from };
  }
  return { top, bottom };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Estimates card spacing from the strong edges along a card's right side.
 * Downsampled screenshots have larger steps than a width-scaled template
 * predicts, so use this when several columns agree.
 */
function boundaryStepForColumn(
  image: DecodedImage,
  column: { left: number; width: number },
  top: number,
  bottom: number,
  baseStep: number,
): number | null {
  if (bottom < top + 4) {
    return null;
  }
  const xStart = column.left + Math.round(column.width * 0.86);
  const xEnd = column.left + Math.round(column.width * 0.99);
  const profile: number[] = [];
  for (let y = top; y <= bottom; y += 1) {
    let sum = 0;
    let count = 0;
    for (let x = xStart; x < xEnd; x += 1) {
      sum += luma(image.data, image.width, x, y);
      count += 1;
    }
    profile.push(sum / Math.max(1, count));
  }
  const peaks: number[] = [];
  for (let index = 1; index < profile.length - 1; index += 1) {
    const before = Math.abs(profile[index] - profile[index - 1]);
    const after = Math.abs(profile[index + 1] - profile[index]);
    if (before > after && before > 6) {
      peaks.push(top + index);
    }
  }
  const diffs: number[] = [];
  for (let index = 1; index < peaks.length; index += 1) {
    const diff = peaks[index] - peaks[index - 1];
    if (diff > baseStep * 0.6 && diff < baseStep * 1.4) {
      diffs.push(diff);
    }
  }
  if (diffs.length < 2) {
    return null;
  }
  diffs.sort((left, right) => left - right);
  return diffs[Math.floor(diffs.length / 2)];
}

function measureBoard(
  imageFile: string,
  image: DecodedImage,
  sidecar: SidecarState,
): MeasuredBoard {
  const data = new Uint8ClampedArray(image.data);
  const geometry = measureGeometry(data, image.width, image.height);
  const felt = geometry.felt;
  const columns = geometry.columns;
  const cardWidth = geometry.cardWidth;
  const cardHeight = geometry.cardHeight;
  const tableauTop = geometry.tableauTop;
  const topRowTop = geometry.topRowTop;
  const extentLimit = Math.round(image.height * 0.9);
  const steps: number[] = [];
  const bottoms: number[] = [];
  for (let column = 0; column < 8; column += 1) {
    const count = sidecar.tableaus[column].length;
    const bottom = cardColumnBottom(
      data,
      image.width,
      image.height,
      felt,
      columns[column],
      tableauTop,
      cardHeight,
      extentLimit,
    );
    bottoms.push(bottom);
    if (count < 2) {
      continue;
    }
    if (bottom < 0) {
      continue;
    }
    steps.push((bottom - tableauTop - cardHeight) / (count - 1));
  }
  const plausible = steps.filter(
    (step) => step > cardWidth * 0.2 && step < cardWidth * 0.9,
  );
  const baseStep =
    plausible.length > 0 ? median(plausible) : cardWidth * 0.39;
  const boundarySteps: number[] = [];
  for (let column = 0; column < 8; column += 1) {
    if (sidecar.tableaus[column].length < 2 || bottoms[column] < 0) {
      continue;
    }
    const candidate = boundaryStepForColumn(
      image,
      columns[column],
      tableauTop,
      bottoms[column],
      baseStep,
    );
    if (candidate !== null) {
      boundarySteps.push(candidate);
    }
  }
  let stackStep = baseStep;
  if (boundarySteps.length >= 2) {
    boundarySteps.sort((left, right) => left - right);
    const candidate = boundarySteps[Math.floor(boundarySteps.length / 2)];
    const consistent = boundarySteps.filter(
      (value) => Math.abs(value - candidate) <= candidate * 0.05,
    ).length;
    if (consistent >= 2) {
      stackStep = candidate;
    }
  }

  const cardSamples: number[] = [];
  for (let column = 0; column < 8; column += 1) {
    for (let index = 0; index < sidecar.tableaus[column].length; index += 1) {
      const top = tableauTop + Math.round(index * stackStep);
      const centerY = Math.min(
        image.height - 1,
        top + Math.round(cardHeight * 0.5),
      );
      const centerX = Math.min(
        image.width - 1,
        columns[column].left + Math.round(cardWidth * 0.8),
      );
      cardSamples.push(luma(image.data, image.width, centerX, centerY));
    }
  }
  const cardBackgroundLuma = median(cardSamples);
  const darkCards = cardBackgroundLuma < 100;

  console.log(
    `  [debug] ${imageFile}: cw=${cardWidth} step=${stackStep.toFixed(1)} top=${tableauTop} topRow=${topRowTop}`,
  );

  return {
    file: imageFile,
    width: image.width,
    height: image.height,
    felt,
    cardWidth,
    cardHeight,
    columnLefts: columns.map((column) => column.left),
    topRowTop,
    tableauTop,
    stackStep,
    appearance: {
      felt,
      cardBackgroundLuma,
      darkCards,
      borderContrast: Math.round(Math.abs(cardBackgroundLuma - 90)),
    },
  };
}

function normalizeVector(
  grayscale: Float32Array,
  width: number,
  height: number,
): Float32Array {
  const out = new Float32Array(REFERENCE_WIDTH * REFERENCE_HEIGHT);
  for (let y = 0; y < REFERENCE_HEIGHT; y += 1) {
    const sourceY = ((y + 0.5) * height) / REFERENCE_HEIGHT - 0.5;
    const y0 = Math.floor(sourceY);
    const y1 = y0 + 1;
    const fy = sourceY - y0;
    for (let x = 0; x < REFERENCE_WIDTH; x += 1) {
      const sourceX = ((x + 0.5) * width) / REFERENCE_WIDTH - 0.5;
      const x0 = Math.floor(sourceX);
      const x1 = x0 + 1;
      const fx = sourceX - x0;
      const sample = (yy: number, xx: number) =>
        grayscale[
          Math.max(0, Math.min(height - 1, yy)) * width +
            Math.max(0, Math.min(width - 1, xx))
        ];
      out[y * REFERENCE_WIDTH + x] =
        sample(y0, x0) * (1 - fx) * (1 - fy) +
        sample(y0, x1) * fx * (1 - fy) +
        sample(y1, x0) * (1 - fx) * fy +
        sample(y1, x1) * fx * fy;
    }
  }
  // Blur slightly so JPEG chroma upsampling differences between decoders do
  // not dominate the comparison.
  const blurred = new Float32Array(out.length);
  for (let y = 0; y < REFERENCE_HEIGHT; y += 1) {
    for (let x = 0; x < REFERENCE_WIDTH; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const yy = Math.max(0, Math.min(REFERENCE_HEIGHT - 1, y + dy));
          const xx = Math.max(0, Math.min(REFERENCE_WIDTH - 1, x + dx));
          sum += out[yy * REFERENCE_WIDTH + xx];
          count += 1;
        }
      }
      blurred[y * REFERENCE_WIDTH + x] = sum / count;
    }
  }
  let mean = 0;
  for (const value of blurred) {
    mean += value;
  }
  mean /= blurred.length;
  let variance = 0;
  for (const value of blurred) {
    variance += (value - mean) * (value - mean);
  }
  const deviation = Math.sqrt(variance / blurred.length) || 1;
  for (let index = 0; index < blurred.length; index += 1) {
    blurred[index] = (blurred[index] - mean) / deviation;
  }
  return blurred;
}

function stripVector(
  image: DecodedImage,
  left: number,
  top: number,
  width: number,
  height: number,
): Float32Array {
  const clippedWidth = Math.max(2, Math.min(width, image.width - left));
  const clippedHeight = Math.max(2, Math.min(height, image.height - top));
  const grayscale = new Float32Array(clippedWidth * clippedHeight);
  for (let y = 0; y < clippedHeight; y += 1) {
    for (let x = 0; x < clippedWidth; x += 1) {
      grayscale[y * clippedWidth + x] = luma(
        image.data,
        image.width,
        Math.min(image.width - 1, left + x),
        Math.min(image.height - 1, top + y),
      );
    }
  }
  return normalizeVector(grayscale, clippedWidth, clippedHeight);
}

function extractReferences(
  image: DecodedImage,
  board: MeasuredBoard,
  sidecar: SidecarState,
): Map<string, Float32Array> {
  const references = new Map<string, Float32Array>();
  const stripHeight = Math.max(4, Math.round(board.stackStep));
  for (let column = 0; column < 8; column += 1) {
    for (let index = 0; index < sidecar.tableaus[column].length; index += 1) {
      const token = sidecar.tableaus[column][index];
      if (!isCardToken(token) || references.has(token)) {
        continue;
      }
      references.set(
        token,
        stripVector(
          image,
          board.columnLefts[column],
          board.tableauTop + Math.round(index * board.stackStep),
          Math.max(4, Math.round(board.cardWidth * 0.6)),
          stripHeight,
        ),
      );
    }
  }
  for (let slot = 0; slot < 4; slot += 1) {
    const token = sidecar.freeCells[slot];
    if (token && isCardToken(token) && !references.has(token)) {
      references.set(
        token,
        stripVector(
          image,
          board.columnLefts[slot],
          board.topRowTop,
          Math.max(4, Math.round(board.cardWidth * 0.6)),
          stripHeight,
        ),
      );
    }
  }
  for (let slot = 0; slot < 4; slot += 1) {
    const suit = MICROSOFT_FOUNDATION_ORDER[slot];
    const foundation = sidecar.foundations[suit] ?? [];
    const token = foundation[foundation.length - 1];
    if (token && isCardToken(token) && !references.has(token)) {
      references.set(
        token,
        stripVector(
          image,
          board.columnLefts[slot + 4],
          board.topRowTop,
          Math.max(4, Math.round(board.cardWidth * 0.6)),
          stripHeight,
        ),
      );
    }
  }
  return references;
}

function geometryFor(board: MeasuredBoard): BoardGeometryTemplate {
  return {
    columns: {
      count: 8,
      startRatio: board.columnLefts[0] / board.width,
      // Use the full span so per-slot rounding never accumulates.
      pitchRatio:
        (board.columnLefts[7] - board.columnLefts[0]) / 7 / board.width,
      widthRatio: board.cardWidth / board.width,
      leftRatios: board.columnLefts.map((left) => left / board.width),
    },
    topRow: {
      // Vertical anchors scale with the card size, which scales with width;
      // storing them relative to width keeps a template valid when the window
      // is resized non-proportionally.
      topRatio: board.topRowTop / board.width,
      cardHeightRatio: board.cardHeight / board.width,
    },
    tableau: {
      topRatio: board.tableauTop / board.width,
      cardAspect: board.cardHeight / board.cardWidth,
      stackStepRatio: board.stackStep / board.cardWidth,
    },
  };
}

function encodeReferences(
  references: Map<string, Float32Array>,
  fallback: Map<string, Float32Array>,
): { referenceOffsets: Record<string, number>; referenceData: string } {
  const samples = REFERENCE_WIDTH * REFERENCE_HEIGHT;
  const bytes = new Int8Array(CARD_COUNT * samples);
  const offsets: Record<string, number> = {};
  for (let card = 0; card < CARD_COUNT; card += 1) {
    const token = cardCode(card);
    const vector = references.get(token) ?? fallback.get(token);
    offsets[token] = card * samples;
    if (!vector) {
      continue;
    }
    for (let sample = 0; sample < samples; sample += 1) {
      const quantized = Math.round(
        Math.max(-1, Math.min(1, vector[sample])) * 127,
      );
      bytes[card * samples + sample] = quantized;
    }
  }
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] & 0xff);
  }
  return { referenceOffsets: offsets, referenceData: Buffer.from(binary, "binary").toString("base64") };
}

function slug(file: string): string {
  return file
    .replace(/\.jpg$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function main(): void {
  const directory = join(testContentDirectory, "Microsoft Solitaire and Casual Games");
  // Recurse so themed subfolders (for example "non-basic") contribute
  // templates too.
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".jpg"))
    .map((entry) =>
      relative(
        directory,
        join(entry.parentPath ?? directory, entry.name),
      ).replaceAll("\\", "/"),
    )
    .sort();

  const collected: Array<{
    template: RecognitionTemplate;
    references: Map<string, Float32Array>;
  }> = [];
  const globalReferences = new Map<string, Float32Array>();

  for (const file of files) {
    const sidecar = readSidecar(
      `Microsoft Solitaire and Casual Games/${file}`.replaceAll("\\", "/"),
    );
    if (!sidecar) {
      console.log(`skip ${file}: no sidecar`);
      continue;
    }
    const image = decodeJpeg(join(directory, file));
    const board = measureBoard(file, image, sidecar);
    const references = extractReferences(image, board, sidecar);
    for (const [token, vector] of references) {
      if (!globalReferences.has(token)) {
        globalReferences.set(token, vector);
      }
    }
    const template: RecognitionTemplate = {
      id: slug(file),
      label: `Microsoft Solitaire desktop (${slug(file)})`,
      sourceImage: relative(
        testContentDirectory,
        join(directory, file),
      ).replaceAll("\\", "/"),
      aspect: image.width / image.height,
      cardWidthRatio: board.cardWidth / image.width,
      geometry: geometryFor(board),
      appearance: board.appearance,
      referenceWidth: REFERENCE_WIDTH,
      referenceHeight: REFERENCE_HEIGHT,
      referenceOffsets: {},
      referenceData: "",
    };
    collected.push({ template, references });
    console.log(
      `${file}: cw=${board.cardWidth} step=${board.stackStep.toFixed(1)} top=${board.tableauTop} refs=${references.size}`,
    );
  }

  const templates = collected.map(({ template, references }) => {
    const encoded = encodeReferences(references, globalReferences);
    return { ...template, ...encoded };
  });

  const payload: RecognitionTemplateFile = {
    schemaVersion: RECOGNITION_TEMPLATE_SCHEMA_VERSION,
    referenceWidth: REFERENCE_WIDTH,
    referenceHeight: REFERENCE_HEIGHT,
    templates,
  };
  mkdirSync(targetDirectory, { recursive: true });
  writeFileSync(targetFile, `${JSON.stringify(payload)}\n`);
  console.log(`Wrote ${templates.length} templates to ${targetFile}`);
}

main();
