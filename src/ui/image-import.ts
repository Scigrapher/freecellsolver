import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import {
  CARD_COUNT,
  MICROSOFT_FREECELL_MAX_SEED,
  RANK_LABELS,
  SUITS,
  microsoftFreeCellDeck,
  sortedDeck,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";
import { RANK_TEMPLATES } from "./rank-templates";
import { SUIT_TEMPLATES } from "./suit-templates";

const TABLEAU_COLUMN_COUNT = 8;
const FREE_CELL_COUNT = 4;
const FOUNDATION_COUNT = 4;
const CARD_ASPECT_RATIO = 1.4;
const STACK_STEP_RATIO = 0.395;
const IOS_CARD_ASPECT_RATIO = 1.4;
const IOS_STACK_STEP_RATIO = 0.5;

const RANK_WHITELIST = "0123456789AJQK";
const RANK_FALLBACKS: Record<string, string> = {
  "0": "10",
  O: "Q",
  I: "J",
  L: "J",
  T: "10",
  Z: "2",
  S: "5",
  B: "8",
  G: "6",
};

const MICROSOFT_FOUNDATION_ORDER = [2, 0, 1, 3] as const;

export interface ImageImportProgress {
  label: string;
  progress: number;
}

export interface ImageRecognitionResult {
  gameName: string;
  gameNumber: number | null;
  imageWidth: number;
  imageHeight: number;
  tableauCounts: number[];
  snapshot: PositionSnapshot;
  confidence: number;
  recognizedCards: number;
  usedOpeningLayout: boolean;
  warnings: string[];
}

export interface ColumnBox {
  left: number;
  right: number;
  width: number;
  score: number;
}

interface BoardGeometry {
  columns: ColumnBox[];
  topColumns: ColumnBox[];
  topSlotTop: number;
  topSlotHeight: number;
  topSlotStep: number;
  foundationsFirst: boolean;
  tableauTop: number;
  cardWidth: number;
  cardHeight: number;
  stackStep: number;
  tableauCounts: number[];
  columnBottoms: number[];
  countEvidence: Array<{
    includedScores: number[];
    nextScore: number;
  }>;
  topSlotsOccupied: boolean[];
}

interface PixelBuffer {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  background: { r: number; g: number; b: number };
  greenBackground: boolean;
}

interface RankGuess {
  rank: number | null;
  confidence: number;
  raw: string;
  scores?: number[];
}

interface RankTemplate {
  rank: number;
  pixels: Uint8Array;
}

interface SymbolMask {
  mask: Uint8Array;
  color: "red" | "black";
}

interface SuitGuess {
  suit: number | null;
  confidence: number;
  raw?: string;
  scores?: number[];
}

interface CardGuess {
  rank: number | null;
  suit: number | null;
  confidence: number;
  kind: "tableau" | "freecell" | "foundation";
  rankScores?: number[];
  suitScores?: number[];
  column?: number;
  index?: number;
}

interface TopRowGuess {
  occupied: boolean[];
  cards: Array<CardGuess | null>;
}

interface OcrSession {
  worker: Worker;
  buffer: PixelBuffer;
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  analysisWidth: number;
  analysisHeight: number;
  progress: (update: ImageImportProgress) => void;
}

export function parseRecognizedGameNumber(text: string): number | null {
  const normalizeDigits = (value: string): string =>
    value
      .replace(/[Oo]/g, "0")
      .replace(/[Il|]/g, "1")
      .replace(/[Ss]/g, "5")
      .replace(/[Bb]/g, "8");

  const hashed = text.match(/#\s*([0-9OoIlSsBb|]{1,12})/);
  const labelled = text.match(
    /\b(?:game|deal)\b[\s\S]{0,32}?[:#]?\s*([0-9OoIlSsBb|]{1,12})/i,
  );
  const rawDigits = hashed?.[1] ?? labelled?.[1];
  const digits = rawDigits ? normalizeDigits(rawDigits) : null;
  if (!digits) {
    return null;
  }

  const value = Number(digits);
  if (hashed && !labelled && value < 100) {
    return null;
  }
  return Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MICROSOFT_FREECELL_MAX_SEED
    ? value
    : null;
}

export function normalizeRankText(text: string): string | null {
  const compact = text
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/^O/, "0");
  if (!compact) {
    return null;
  }

  if (
    compact.startsWith("10") ||
    compact.startsWith("1O") ||
    compact.startsWith("IO") ||
    compact.startsWith("I0")
  ) {
    return "10";
  }

  const first = compact[0];
  if (RANK_LABELS.includes(first as (typeof RANK_LABELS)[number])) {
    return first;
  }
  if (first === "O") {
    return "Q";
  }
  if (first === "0") {
    return "10";
  }
  return RANK_FALLBACKS[first] ?? null;
}

function rankIndex(label: string): number {
  return RANK_LABELS.indexOf(label as (typeof RANK_LABELS)[number]);
}

function cardFromParts(rank: number, suit: number): Card {
  return suit * 13 + rank;
}

function cloneSnapshot(snapshot: PositionSnapshot): PositionSnapshot {
  return {
    columns: snapshot.columns.map((column) => [...column]),
    freeCells: [...snapshot.freeCells],
    foundations: [...snapshot.foundations],
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

let decodedRankTemplates: RankTemplate[] | null = null;
let decodedSuitTemplates: RankTemplate[] | null = null;

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function getRankTemplates(): RankTemplate[] {
  if (decodedRankTemplates) {
    return decodedRankTemplates;
  }
  decodedRankTemplates = [];
  for (const [key, values] of Object.entries(RANK_TEMPLATES)) {
    const rankLabel = key.split("|")[1];
    const rank = rankIndex(rankLabel);
    if (rank < 0) {
      continue;
    }
    for (const value of values) {
      decodedRankTemplates.push({ rank, pixels: decodeBase64(value) });
    }
  }
  return decodedRankTemplates;
}

function getSuitTemplates(): RankTemplate[] {
  if (decodedSuitTemplates) {
    return decodedSuitTemplates;
  }
  decodedSuitTemplates = [];
  for (const [key, values] of Object.entries(SUIT_TEMPLATES)) {
    const suitToken = key.split("|")[1];
    const suit = SUITS.indexOf(suitToken as (typeof SUITS)[number]);
    if (suit < 0) {
      continue;
    }
    for (const value of values) {
      decodedSuitTemplates.push({ rank: suit, pixels: decodeBase64(value) });
    }
  }
  return decodedSuitTemplates;
}

function pixelAt(pixels: Uint8ClampedArray, index: number): [number, number, number] {
  return [pixels[index], pixels[index + 1], pixels[index + 2]];
}

function colorDistance(
  r: number,
  g: number,
  b: number,
  reference: { r: number; g: number; b: number },
): number {
  return Math.abs(r - reference.r) + Math.abs(g - reference.g) + Math.abs(b - reference.b);
}

function isLikelyGreen(r: number, g: number, b: number): boolean {
  return g > 32 && g > r * 1.09 && g > b * 1.06;
}

function dominantNeutralLuminance(data: Uint8ClampedArray): number {
  const bins = new Map<number, number>();
  for (let index = 0; index < data.length; index += 4) {
    const [r, g, b] = pixelAt(data, index);
    const red = r > 90 && r - g > 14 && r - b > 12;
    if (red) {
      continue;
    }
    const bin = Math.round((r + g + b) / 3 / 8);
    bins.set(bin, (bins.get(bin) ?? 0) + 1);
  }
  let bestBin = 255 / 8;
  let bestCount = 0;
  for (const [bin, count] of bins) {
    if (count > bestCount) {
      bestBin = bin;
      bestCount = count;
    }
  }
  return bestBin * 8;
}

function isBackground(
  r: number,
  g: number,
  b: number,
  reference: { r: number; g: number; b: number },
  greenBackground: boolean,
): boolean {
  return colorDistance(r, g, b, reference) < 52 ||
    (greenBackground && isLikelyGreen(r, g, b));
}

function isCardPixel(
  r: number,
  g: number,
  b: number,
  background: { r: number; g: number; b: number },
  greenBackground: boolean,
): boolean {
  if (isBackground(r, g, b, background, greenBackground)) {
    return false;
  }
  const average = (r + g + b) / 3;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const red = r > 90 && r - g > 14 && r - b > 12;
  return average > 96 ||
    red ||
    (average < 92 && maximum - minimum < 58);
}

function estimateBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { r: number; g: number; b: number; greenBackground: boolean } {
  const startY = Math.floor(height * 0.28);
  const endY = Math.floor(height * 0.86);
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  let greenCount = 0;
  let greenR = 0;
  let greenG = 0;
  let greenB = 0;
  let totalSamples = 0;

  for (let y = startY; y < endY; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const index = (y * width + x) * 4;
      if (pixels[index + 3] === 0) {
        continue;
      }
      const [r, g, b] = pixelAt(pixels, index);
      totalSamples += 1;
      if (isLikelyGreen(r, g, b)) {
        greenCount += 1;
        greenR += r;
        greenG += g;
        greenB += b;
      }
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key);
      if (bin) {
        bin.count += 1;
        bin.r += r;
        bin.g += g;
        bin.b += b;
      } else {
        bins.set(key, { count: 1, r, g, b });
      }
    }
  }

  if (greenCount > totalSamples * 0.05) {
    return {
      r: Math.round(greenR / greenCount),
      g: Math.round(greenG / greenCount),
      b: Math.round(greenB / greenCount),
      greenBackground: true,
    };
  }

  let best = { count: 0, r: 48, g: 112, b: 76 };
  for (const bin of bins.values()) {
    if (bin.count > best.count) {
      best = bin;
    }
  }
  const reference = {
    r: Math.round(best.r / Math.max(1, best.count)),
    g: Math.round(best.g / Math.max(1, best.count)),
    b: Math.round(best.b / Math.max(1, best.count)),
  };
  return {
    ...reference,
    greenBackground: isLikelyGreen(reference.r, reference.g, reference.b),
  };
}

function getPixelBuffer(canvas: HTMLCanvasElement): PixelBuffer {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Canvas image processing is not available in this browser.");
  }
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const background = estimateBackground(image.data, width, height);
  return {
    pixels: image.data,
    width,
    height,
    background: { r: background.r, g: background.g, b: background.b },
    greenBackground: background.greenBackground,
  };
}

function cardDensityAt(
  buffer: PixelBuffer,
  column: ColumnBox,
  y: number,
): number {
  if (y < 0 || y >= buffer.height) {
    return 0;
  }
  const inset = Math.max(2, Math.round(column.width * 0.12));
  const xStart = Math.round(column.left + inset);
  const xEnd = Math.round(column.right - inset);
  let total = 0;
  let cardPixels = 0;

  for (let x = xStart; x < xEnd; x += 2) {
    const index = (y * buffer.width + x) * 4;
    const [r, g, b] = pixelAt(buffer.pixels, index);
    total += 1;
    if (isCardPixel(r, g, b, buffer.background, buffer.greenBackground)) {
      cardPixels += 1;
    }
  }
  return total === 0 ? 0 : cardPixels / total;
}

function denseColumnCount(buffer: PixelBuffer, columns: ColumnBox[], y: number): number {
  let count = 0;
  for (const column of columns) {
    if (cardDensityAt(buffer, column, y) > 0.53) {
      count += 1;
    }
  }
  return count;
}

/**
 * Reconstructs the fixed eight-column tableau grid from the columns that
 * actually contain card pixels. Empty tableau columns have no pixels of their
 * own, so adjacent or periodic runs are used as the horizontal lattice and
 * its missing positions are filled in.
 */
export function inferTableauColumnGrid(
  runs: ColumnBox[],
  imageWidth: number,
): ColumnBox[] {
  if (runs.length === 0) {
    throw new Error(
      "I could not find any tableau cards. Crop the screenshot to the FreeCell board and try again.",
    );
  }

  const sortedRuns = [...runs]
    .filter((column) => column.width > 0)
    .sort((a, b) => a.left - b.left);
  if (sortedRuns.length === 0) {
    throw new Error(
      "I could not find any tableau cards. Crop the screenshot to the FreeCell board and try again.",
    );
  }

  const roughWidth = median(sortedRuns.map((column) => column.width));
  const clusters: ColumnBox[][] = [];
  for (const run of sortedRuns) {
    const current = clusters[clusters.length - 1];
    const previous = current?.[current.length - 1];
    if (
      current &&
      previous &&
      run.left - previous.right <= roughWidth * 2.1
    ) {
      current.push(run);
    } else {
      clusters.push([run]);
    }
  }
  clusters.sort((a, b) => {
    const score = (cluster: ColumnBox[]): number =>
      cluster.length * 1_000_000 +
      cluster.reduce((sum, column) => sum + column.score, 0);
    return score(b) - score(a);
  });
  const tableauRuns = clusters[0].length > 1 ? clusters[0] : sortedRuns;

  const narrowRuns = tableauRuns.filter(
    (column) => column.width <= imageWidth * 0.15,
  );
  const widthBasis = narrowRuns.length > 0 ? narrowRuns : tableauRuns;
  const medianWidth = median(widthBasis.map((column) => column.width));
  const widthCompatible = widthBasis.filter(
    (column) =>
      column.width >= medianWidth * 0.72 &&
      column.width <= medianWidth * 1.28,
  );
  const highestScore = Math.max(...widthCompatible.map((column) => column.score));
  const observed = [...widthCompatible]
    .filter((column) => column.score >= Math.max(1, highestScore * 0.08))
    .sort((a, b) => b.score - a.score)
    .slice(0, TABLEAU_COLUMN_COUNT)
    .sort((a, b) => a.left - b.left);

  if (observed.length === 0) {
    throw new Error(
      "I could not find any tableau cards. Crop the screenshot to the FreeCell board and try again.",
    );
  }

  const cardWidth = median(observed.map((column) => column.width));
  const centeredLeft = (imageWidth - cardWidth) / 2;
  const minimumPitch = cardWidth * 1.05;
  const maximumPitch = cardWidth * 1.75;
  const pitchCandidates = new Set<number>([cardWidth * 1.42]);

  // A gap between visible columns is one or more grid pitches apart. Dividing
  // it by every possible slot interval recovers the spacing without assuming
  // that the visible columns are adjacent.
  for (let first = 0; first < observed.length; first += 1) {
    for (let second = first + 1; second < observed.length; second += 1) {
      const gap = observed[second].left - observed[first].left;
      for (let slotsApart = 1; slotsApart < TABLEAU_COLUMN_COUNT; slotsApart += 1) {
        const pitch = gap / slotsApart;
        if (pitch >= minimumPitch && pitch <= maximumPitch) {
          pitchCandidates.add(pitch);
        }
      }
    }
  }

  interface LatticeFit {
    pitch: number;
    slots: number[];
    error: number;
    matched: number;
  }

  const alignmentTolerance = Math.max(4, cardWidth * 0.16);
  const evaluatePitch = (pitch: number): LatticeFit | null => {
    const slots = observed.map((column) =>
      clamp(
        Math.round((column.left - centeredLeft) / pitch + 3.5),
        0,
        TABLEAU_COLUMN_COUNT - 1,
      ),
    );
    if (new Set(slots).size !== slots.length) {
      return null;
    }

    let error = 0;
    let matched = 0;
    for (let index = 0; index < observed.length; index += 1) {
      const expectedLeft = centeredLeft + (slots[index] - 3.5) * pitch;
      const residual = Math.abs(observed[index].left - expectedLeft);
      error += residual;
      if (residual <= alignmentTolerance) {
        matched += 1;
      }
    }
    return { pitch, slots, error, matched };
  };

  let bestFit: LatticeFit | null = null;
  for (const pitch of pitchCandidates) {
    if (pitch < minimumPitch || pitch > maximumPitch) {
      continue;
    }
    const fit = evaluatePitch(pitch);
    if (!fit) {
      continue;
    }
    const score =
      fit.matched * 10_000 -
      fit.error * 40 -
      Math.abs(pitch / cardWidth - 1.42) * 25;
    const bestScore = bestFit
      ? bestFit.matched * 10_000 -
        bestFit.error * 40 -
        Math.abs(bestFit.pitch / cardWidth - 1.42) * 25
      : Number.NEGATIVE_INFINITY;
    if (score > bestScore) {
      bestFit = fit;
    }
  }

  if (!bestFit) {
    throw new Error(
      "The tableau columns could not be aligned to an eight-column grid. Make sure the full game board is visible.",
    );
  }

  // Refine spacing with a least-squares fit to the centered lattice. This
  // keeps OCR crops aligned to sub-pixel column edges instead of the nearest
  // coarse candidate.
  const slots = bestFit.slots;
  const numerator = slots.reduce(
    (sum, slot, index) =>
      sum + (slot - 3.5) * (observed[index].left - centeredLeft),
    0,
  );
  const denominator = slots.reduce(
    (sum, slot) => sum + (slot - 3.5) ** 2,
    0,
  );
  const pitch =
    denominator > 0
      ? clamp(numerator / denominator, minimumPitch, maximumPitch)
      : bestFit.pitch;
  const fittedBySlot = new Map<number, ColumnBox>();
  slots.forEach((slot, index) => fittedBySlot.set(slot, observed[index]));

  for (const run of sortedRuns) {
    if (
      run.width < cardWidth * 0.6 ||
      run.width > cardWidth * 2.5
    ) {
      continue;
    }
    for (let slot = 0; slot < TABLEAU_COLUMN_COUNT; slot += 1) {
      if (fittedBySlot.has(slot)) {
        continue;
      }
      const expectedLeft = centeredLeft + (slot - 3.5) * pitch;
      const expectedRight = expectedLeft + cardWidth;
      if (
        expectedLeft >= run.left - alignmentTolerance &&
        expectedRight <= run.right + alignmentTolerance
      ) {
        fittedBySlot.set(slot, {
          left: expectedLeft,
          right: expectedRight,
          width: cardWidth,
          score: Math.max(1, run.score * (cardWidth / run.width)),
        });
      }
    }
  }

  return Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, slot) => {
    const observedColumn = fittedBySlot.get(slot);
    if (observedColumn) {
      return { ...observedColumn };
    }
    const left = centeredLeft + (slot - 3.5) * pitch;
    return {
      left,
      right: left + cardWidth,
      width: cardWidth,
      score: 0,
    };
  });
}

function detectColumns(buffer: PixelBuffer): ColumnBox[] {
  const startY = Math.floor(buffer.height * 0.08);
  const endY = Math.floor(buffer.height * 0.92);
  const columnPixels = new Uint32Array(buffer.width);

  for (let y = startY; y < endY; y += 2) {
    for (let x = 0; x < buffer.width; x += 1) {
      const index = (y * buffer.width + x) * 4;
      const [r, g, b] = pixelAt(buffer.pixels, index);
      if (isCardPixel(r, g, b, buffer.background, buffer.greenBackground)) {
        columnPixels[x] += 1;
      }
    }
  }

  const minimumCount = Math.max(8, Math.floor(((endY - startY) / 2) * 0.1));
  const runs: ColumnBox[] = [];
  let start = -1;
  let gap = 0;
  let score = 0;

  for (let x = 0; x <= buffer.width; x += 1) {
    const active = x < buffer.width && columnPixels[x] > minimumCount;
    if (active) {
      if (start < 0) {
        start = x;
        score = 0;
      }
      gap = 0;
      score += columnPixels[x];
    } else if (start >= 0) {
      gap += 1;
      if (gap > 0) {
        const right = x - gap;
        const width = right - start;
        if (
          width >= buffer.width * 0.018 &&
          width <= buffer.width * 0.55
        ) {
          runs.push({ left: start, right, width, score });
        }
        start = -1;
        gap = 0;
        score = 0;
      }
    }
  }

  if (runs.length === 0) {
    throw new Error(
      "I could not find any tableau cards. Crop the screenshot to the FreeCell board and try again.",
    );
  }

  return inferTableauColumnGrid(runs, buffer.width);
}

function bandStartCandidates(
  buffer: PixelBuffer,
  columns: ColumnBox[],
): number[] {
  const candidates: number[] = [];
  const startY = Math.floor(buffer.height * 0.08);
  const endY = Math.floor(buffer.height * 0.9);
  const density = new Uint8Array(buffer.height);
  let maximumDense = 0;
  for (let y = startY; y < endY; y += 1) {
    density[y] = denseColumnCount(buffer, columns, y);
    maximumDense = Math.max(maximumDense, density[y]);
  }

  const visibleColumnCount = columns.filter((column) => column.score > 0).length;
  const minimumDense = Math.max(
    1,
    Math.ceil(Math.min(visibleColumnCount || 1, maximumDense) * 0.7),
  );
  const previousThreshold = Math.max(1, minimumDense - 1);

  if (maximumDense === 0) {
    return candidates;
  }

  for (let y = startY + 4; y < endY - 4; y += 1) {
    if (density[y] < minimumDense) {
      continue;
    }
    let previousDense = 0;
    let followingDense = 0;
    for (let offset = 1; offset <= 4; offset += 1) {
      if (density[y - offset] >= previousThreshold) {
        previousDense += 1;
      }
      if (density[y + offset] >= minimumDense) {
        followingDense += 1;
      }
    }
    if (followingDense >= 3 && previousDense <= 1) {
      candidates.push(y);
      y += 3;
    }
  }
  return candidates;
}

function findColumnBottom(
  buffer: PixelBuffer,
  column: ColumnBox,
  top: number,
  cardHeight: number,
): number {
  let bottom = top;
  let lowRows = 0;
  const finalY = Math.floor(buffer.height * 0.95);
  for (let y = top; y < finalY; y += 1) {
    const density = cardDensityAt(buffer, column, y);
    if (y > top + cardHeight * 0.45 && density < 0.35) {
      lowRows += 1;
    } else {
      lowRows = 0;
      bottom = y;
    }
    if (lowRows >= 5) {
      break;
    }
  }
  return bottom;
}

function measureBoardAt(
  buffer: PixelBuffer,
  columns: ColumnBox[],
  top: number,
  cardWidth: number,
  cardAspectRatio: number,
  stackStepRatio: number,
): Pick<
  BoardGeometry,
  "tableauCounts" | "columnBottoms" | "cardHeight" | "stackStep"
> {
  const cardHeight = cardWidth * cardAspectRatio;
  const stackStep = cardWidth * stackStepRatio;
  const columnBottoms = columns.map((column) => {
    if (column.score === 0) {
      return 0;
    }
    return findColumnBottom(buffer, column, top, cardHeight);
  });
  const tableauCounts = columns.map((column, index) => {
    if (column.score === 0) {
      return 0;
    }
    const bottom = columnBottoms[index];
    if (bottom <= top + 2) {
      return 0;
    }
    return clamp(
      Math.round((bottom - top - cardHeight) / stackStep) + 1,
      1,
      30,
    );
  });
  return { tableauCounts, columnBottoms, cardHeight, stackStep };
}

function buildTopColumns(columns: ColumnBox[], cardWidth: number): ColumnBox[] {
  const shift = cardWidth * 0.4;
  return columns.map((column, index) => {
    const left = column.left + (index < FREE_CELL_COUNT ? -shift : shift);
    return {
      left,
      right: left + cardWidth,
      width: cardWidth,
      score: column.score,
    };
  });
}

function detectBoardGeometry(buffer: PixelBuffer): BoardGeometry {
  const columns = detectColumns(buffer);
  const candidates = bandStartCandidates(buffer, columns);
  const cardWidths = columns.map((column) => column.width).sort((a, b) => a - b);
  const cardWidth = cardWidths[Math.floor(cardWidths.length / 2)];
  const pitches = columns
    .slice(1)
    .map((column, index) => column.left - columns[index].left)
    .filter((pitch) => pitch > 0)
    .sort((a, b) => a - b);
  const columnPitch = pitches[Math.floor(pitches.length / 2)] ?? cardWidth * 1.42;
  const iosLayout = columnPitch / cardWidth < 1.25;
  const cardAspectRatio = iosLayout
    ? IOS_CARD_ASPECT_RATIO
    : CARD_ASPECT_RATIO;
  const stackStepRatio = iosLayout
    ? IOS_STACK_STEP_RATIO
    : STACK_STEP_RATIO;

  let best:
    | {
        top: number;
        totalCards: number;
        counts: number[];
        columnBottoms: number[];
        cardHeight: number;
        stackStep: number;
      }
    | null = null;

  for (const top of candidates) {
    const measured = measureBoardAt(
      buffer,
      columns,
      top,
      cardWidth,
      cardAspectRatio,
      stackStepRatio,
    );
    const totalCards = measured.tableauCounts.reduce((sum, count) => sum + count, 0);
    if (!best || totalCards > best.totalCards) {
      best = {
        top,
        totalCards,
        counts: measured.tableauCounts,
        columnBottoms: measured.columnBottoms,
        cardHeight: measured.cardHeight,
        stackStep: measured.stackStep,
      };
    }
  }

  if (!best || best.totalCards === 0) {
    throw new Error(
      "The tableau cards were found, but their vertical positions could not be read.",
    );
  }

  const iosPortrait = iosLayout && buffer.height > buffer.width;
  const iosLandscape = iosLayout && buffer.width >= buffer.height;
  const slotTop = iosPortrait
    ? best.top - cardWidth * 1.8
    : iosLandscape
      ? best.top + cardWidth * 0.08
      : best.top - best.cardHeight - cardWidth * 0.2;
  const slotHeight = iosPortrait
    ? cardWidth * 1.6
    : iosLandscape
      ? cardWidth * 1.1
      : best.cardHeight;
  const slotStep = iosLandscape ? cardWidth * 1.62 : 0;
  const topColumns = iosPortrait
    ? columns.map((column) => ({ ...column }))
    : iosLandscape
      ? columns.map((_column, index) => {
          const left = buffer.width * (index < FOUNDATION_COUNT ? 0.08 : 0.855);
          return {
            left,
            right: left + cardWidth,
            width: cardWidth,
            score: 0,
          };
        })
      : buildTopColumns(columns, cardWidth);
  const topSlotsOccupied = topColumns.map((column, index) => {
    if (slotTop < 0) {
      return false;
    }
    const insetX = Math.round(column.width * 0.16);
    const startX = Math.round(column.left + insetX);
    const endX = Math.round(column.right - insetX);
    const rowOffset = iosLandscape ? (index % FOUNDATION_COUNT) * slotStep : 0;
    const startY = Math.round(slotTop + rowOffset + slotHeight * 0.2);
    const endY = Math.round(slotTop + rowOffset + slotHeight * 0.8);
    let cardPixels = 0;
    let total = 0;
    for (let y = startY; y < endY; y += 3) {
      for (let x = startX; x < endX; x += 3) {
        const index = (y * buffer.width + x) * 4;
        const [r, g, b] = pixelAt(buffer.pixels, index);
        total += 1;
        if (isCardPixel(r, g, b, buffer.background, buffer.greenBackground)) {
          cardPixels += 1;
        }
      }
    }
    return total > 0 && cardPixels / total > 0.42;
  });
  const tableauCounts = reconcileEmptyTopCounts(
    best.counts,
    topSlotsOccupied,
  );

  return {
    columns,
    topColumns,
    topSlotTop: slotTop,
    topSlotHeight: slotHeight,
    topSlotStep: slotStep,
    foundationsFirst: iosLayout,
    tableauTop: best.top,
    cardWidth,
    cardHeight: best.cardHeight,
    stackStep: best.stackStep,
    tableauCounts,
    columnBottoms: best.columnBottoms,
    countEvidence: [],
    topSlotsOccupied,
  };
}

function openingMicrosoftSnapshot(seed: number): PositionSnapshot {
  return GameState.fromMicrosoftDeal(seed).toSnapshot();
}

function isOpeningShape(counts: number[], occupied: boolean[]): boolean {
  const openingCounts = [7, 7, 7, 7, 6, 6, 6, 6];
  if (
    !occupied.every((value) => !value) ||
    counts.length !== openingCounts.length
  ) {
    return false;
  }
  const total = counts.reduce((sum, count) => sum + count, 0);
  const distance = counts.reduce(
    (sum, count, index) => sum + Math.abs(count - openingCounts[index]),
    0,
  );
  return total >= 51 && total <= 53 && distance <= 2;
}

export function reconcileEmptyTopCounts(
  counts: number[],
  occupied: boolean[],
): number[] {
  if (occupied.some(Boolean)) {
    return counts;
  }
  const openingCounts = [7, 7, 7, 7, 6, 6, 6, 6];
  const reconciled = [...counts];
  let excess = reconciled.reduce((sum, count) => sum + count, 0) - CARD_COUNT;
  while (excess > 0) {
    const preferred = reconciled
      .map((count, index) => ({
        index,
        difference: count - openingCounts[index],
        count,
      }))
      .filter((item) => item.count > 0 && item.difference > 0)
      .sort(
        (a, b) =>
          b.difference - a.difference ||
          b.count - a.count ||
          b.index - a.index,
      );
    const fallback = reconciled
      .map((count, index) => ({ index, count }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count || b.index - a.index);
    const candidate = preferred[0] ?? fallback[0];
    if (!candidate) {
      break;
    }
    reconciled[candidate.index] -= 1;
    excess -= 1;
  }
  return reconciled;
}

async function createLocalOcrWorker(
  progress: (update: ImageImportProgress) => void,
): Promise<Worker> {
  const base = document.baseURI;
  const workerPath = new URL("tesseract/worker.min.js", base).href;
  const langPath = new URL("tesseract/lang", base).href;
  const corePath = new URL("tesseract/core", base).href;

  progress({ label: "Loading local OCR engine", progress: 0.03 });
  return createWorker("eng", OEM.LSTM_ONLY, {
    workerPath,
    langPath,
    corePath,
    gzip: false,
    cacheMethod: "none",
    logger: (message) => {
      if (message.status === "loading language traineddata") {
        progress({
          label: "Loading local OCR language data",
          progress: 0.03 + message.progress * 0.09,
        });
      } else if (message.status === "initializing api") {
        progress({
          label: "Initializing local OCR engine",
          progress: 0.12 + message.progress * 0.04,
        });
      }
    },
  });
}

async function recognizeHeader(
  session: OcrSession,
): Promise<{ text: string; gameNumber: number | null }> {
  const headerHeight = Math.max(100, Math.round(session.sourceHeight * 0.3));
  const scale = Math.min(2.2, 2200 / session.sourceWidth);
  const canvas = makeCanvas(session.sourceWidth * scale, headerHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas image processing is not available in this browser.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    session.source,
    0,
    0,
    session.sourceWidth,
    headerHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  session.progress({ label: "Recognizing the game header", progress: 0.2 });
  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    tessedit_char_whitelist: "",
  });
  const result = await session.worker.recognize(canvas);
  let text = result.data.text.trim();
  let gameNumber = parseRecognizedGameNumber(text);

  if (gameNumber === null) {
    const fullScale = Math.min(1, 1800 / session.sourceWidth);
    const fullCanvas = makeCanvas(
      session.sourceWidth * fullScale,
      session.sourceHeight * fullScale,
    );
    const fullContext = fullCanvas.getContext("2d");
    if (fullContext) {
      fullContext.imageSmoothingEnabled = true;
      fullContext.imageSmoothingQuality = "high";
      fullContext.drawImage(
        session.source,
        0,
        0,
        fullCanvas.width,
        fullCanvas.height,
      );
      session.progress({
        label: "Looking for the game and deal number",
        progress: 0.28,
      });
      const fullResult = await session.worker.recognize(fullCanvas);
      text += `\n${fullResult.data.text.trim()}`;
      gameNumber = parseRecognizedGameNumber(text);
    }
  }

  return { text, gameNumber };
}

function sourceRectForCard(
  session: OcrSession,
  column: ColumnBox,
  cardIndex: number,
  geometry: BoardGeometry,
): { x: number; y: number; width: number; height: number } {
  const scaleX = session.sourceWidth / session.analysisWidth;
  const scaleY = session.sourceHeight / session.analysisHeight;
  const top = geometry.tableauTop + cardIndex * geometry.stackStep;
  return {
    x: (column.left + geometry.cardWidth * 0.025) * scaleX,
    y: (top + geometry.cardWidth * 0.025) * scaleY,
    width: geometry.cardWidth * (geometry.foundationsFirst ? 0.48 : 0.23) * scaleX,
    height: geometry.cardWidth * (geometry.foundationsFirst ? 0.42 : 0.23) * scaleY,
  };
}

function sourceRectForTopSlot(
  session: OcrSession,
  column: ColumnBox,
  geometry: BoardGeometry,
  index: number,
): { x: number; y: number; width: number; height: number } {
  const scaleX = session.sourceWidth / session.analysisWidth;
  const scaleY = session.sourceHeight / session.analysisHeight;
  const slotTop =
    geometry.topSlotTop + (index % FOUNDATION_COUNT) * geometry.topSlotStep;
  const landscape = geometry.topSlotStep > 0;
  return {
    x: (column.left + geometry.cardWidth * 0.025) * scaleX,
    y: (slotTop + geometry.cardWidth * 0.015) * scaleY,
    width: geometry.cardWidth * (landscape ? 0.55 : 0.42) * scaleX,
    height: geometry.cardWidth * (landscape ? 0.45 : 0.36) * scaleY,
  };
}

function extractRankGlyphMask(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
): Uint8Array | null {
  const canvas = makeCanvas(rect.width, rect.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.drawImage(
    session.source,
    rect.x,
    rect.y,
    Math.max(1, rect.width),
    Math.max(1, rect.height),
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const width = canvas.width;
  const height = canvas.height;
  const median = dominantNeutralLuminance(data);
  const light = median > 120;
  const raw = new Uint8Array(width * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const [r, g, b] = pixelAt(data, index);
      const luminance = (r + g + b) / 3;
      const red = r > 90 && r - g > 14 && r - b > 12;
      const foreground =
        !isLikelyGreen(r, g, b) &&
        (red || (light ? luminance < median - 25 : luminance > median + 30));
      if (foreground) {
        raw[y * width + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(raw.length);
  const keep = new Uint8Array(raw.length);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let keptPixels = 0;

  for (let start = 0; start < raw.length; start += 1) {
    if (raw[start] === 0 || visited[start] !== 0) {
      continue;
    }
    const queue = [start];
    const component: number[] = [];
    visited[start] = 1;
    let componentMinX = width;
    let componentMinY = height;
    let componentMaxX = -1;
    let componentMaxY = -1;

    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const point = queue[cursor];
      const x = point % width;
      const y = Math.floor(point / width);
      component.push(point);
      componentMinX = Math.min(componentMinX, x);
      componentMaxX = Math.max(componentMaxX, x);
      componentMinY = Math.min(componentMinY, y);
      componentMaxY = Math.max(componentMaxY, y);
      const neighbours = [
        point - 1,
        point + 1,
        point - width,
        point + width,
      ];
      for (const neighbour of neighbours) {
        if (
          neighbour >= 0 &&
          neighbour < raw.length &&
          raw[neighbour] !== 0 &&
          visited[neighbour] === 0
        ) {
          const neighbourX = neighbour % width;
          if (Math.abs(neighbourX - x) <= 1) {
            visited[neighbour] = 1;
            queue.push(neighbour);
          }
        }
      }
    }

    const componentWidth = componentMaxX - componentMinX + 1;
    const componentHeight = componentMaxY - componentMinY + 1;
    const thinBorder =
      (componentWidth > width * 0.8 &&
        componentHeight <= Math.max(2, height * 0.18)) ||
      (componentHeight > height * 0.8 &&
        componentWidth <= Math.max(2, width * 0.18));
    if (
      component.length >= 7 &&
      !thinBorder &&
      !(componentWidth > width * 0.9 && componentHeight > height * 0.9)
    ) {
      for (const point of component) {
        keep[point] = 1;
      }
      keptPixels += component.length;
      minX = Math.min(minX, componentMinX);
      minY = Math.min(minY, componentMinY);
      maxX = Math.max(maxX, componentMaxX);
      maxY = Math.max(maxY, componentMaxY);
    }
  }

  if (keptPixels < 5 || maxX < minX || maxY < minY) {
    return null;
  }

  const sourceWidth = maxX - minX + 1;
  const sourceHeight = maxY - minY + 1;
  const scale = Math.min(24 / sourceWidth, 24 / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const offsetX = (28 - drawWidth) / 2;
  const offsetY = (28 - drawHeight) / 2;
  const normalized = new Uint8Array(28 * 28);

  for (let y = 0; y < 28; y += 1) {
    for (let x = 0; x < 28; x += 1) {
      const sourceX = Math.round((x - offsetX) / scale + minX);
      const sourceY = Math.round((y - offsetY) / scale + minY);
      if (
        sourceX >= minX &&
        sourceX <= maxX &&
        sourceY >= minY &&
        sourceY <= maxY &&
        keep[sourceY * width + sourceX] !== 0
      ) {
        normalized[y * 28 + x] = 255;
      }
    }
  }
  return normalized;
}

function rankMaskScore(sample: Uint8Array, template: Uint8Array): number {
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < sample.length; index += 1) {
    const sampleInk = sample[index] !== 0;
    const templateInk = template[index] !== 0;
    if (sampleInk && templateInk) {
      intersection += 1;
    }
    if (sampleInk || templateInk) {
      union += 1;
    }
  }
  return union === 0 ? 0 : intersection / union;
}

function extractLargestSymbolMask(
  session: OcrSession,
  rect: { left: number; top: number; right: number; bottom: number },
): SymbolMask | null {
  const width = Math.max(1, Math.round(rect.right - rect.left));
  const height = Math.max(1, Math.round(rect.bottom - rect.top));
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.drawImage(
    session.source,
    rect.left,
    rect.top,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  const data = context.getImageData(0, 0, width, height).data;
  const median = dominantNeutralLuminance(data);
  const light = median > 120;
  const raw = new Uint8Array(width * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const [r, g, b] = pixelAt(data, index);
      const luminance = (r + g + b) / 3;
      const red = r > 90 && r - g > 15 && r - b > 12;
      const foreground =
        !isLikelyGreen(r, g, b) &&
        (red || (light ? luminance < median - 27 : luminance > median + 32));
      if (foreground) {
        raw[y * width + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(raw.length);
  let best: number[] = [];
  let bestArea = 0;
  let bestMinX = 0;
  let bestMinY = 0;
  let bestMaxX = -1;
  let bestMaxY = -1;
  let bestRed = 0;
  let bestBlack = 0;
  for (let start = 0; start < raw.length; start += 1) {
    if (raw[start] === 0 || visited[start] !== 0) {
      continue;
    }
    const queue = [start];
    const component: number[] = [];
    visited[start] = 1;
    let componentMinX = width;
    let componentMinY = height;
    let componentMaxX = -1;
    let componentMaxY = -1;
    let componentRed = 0;
    let componentBlack = 0;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const point = queue[cursor];
      const x = point % width;
      const y = Math.floor(point / width);
      component.push(point);
      const [r, g, b] = pixelAt(data, point * 4);
      if (r > 90 && r - g > 15 && r - b > 12) {
        componentRed += 1;
      } else {
        componentBlack += 1;
      }
      componentMinX = Math.min(componentMinX, x);
      componentMaxX = Math.max(componentMaxX, x);
      componentMinY = Math.min(componentMinY, y);
      componentMaxY = Math.max(componentMaxY, y);
      for (const neighbour of [
        point - 1,
        point + 1,
        point - width,
        point + width,
      ]) {
        if (
          neighbour >= 0 &&
          neighbour < raw.length &&
          raw[neighbour] !== 0 &&
          visited[neighbour] === 0 &&
          Math.abs((neighbour % width) - x) <= 1
        ) {
          visited[neighbour] = 1;
          queue.push(neighbour);
        }
      }
    }
    const componentWidth = componentMaxX - componentMinX + 1;
    const componentHeight = componentMaxY - componentMinY + 1;
    const thinBorder =
      (componentWidth > width * 0.8 &&
        componentHeight <= Math.max(2, height * 0.18)) ||
      (componentHeight > height * 0.8 &&
        componentWidth <= Math.max(2, width * 0.18));
    if (
      component.length >= 12 &&
      !thinBorder &&
      component.length <= raw.length * 0.98 &&
      componentWidth >= 3 &&
      componentHeight >= 3 &&
      component.length > bestArea
    ) {
      best = component;
      bestArea = component.length;
      bestMinX = componentMinX;
      bestMinY = componentMinY;
      bestMaxX = componentMaxX;
      bestMaxY = componentMaxY;
      bestRed = componentRed;
      bestBlack = componentBlack;
    }
  }

  if (best.length === 0) {
    return null;
  }
  const sourceWidth = bestMaxX - bestMinX + 1;
  const sourceHeight = bestMaxY - bestMinY + 1;
  const scale = Math.min(22 / sourceWidth, 22 / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const offsetX = (28 - drawWidth) / 2;
  const offsetY = (28 - drawHeight) / 2;
  const normalized = new Uint8Array(28 * 28);
  const componentPixels = new Set(best);
  for (let y = 0; y < 28; y += 1) {
    for (let x = 0; x < 28; x += 1) {
      const sourceX = Math.round((x - offsetX) / scale + bestMinX);
      const sourceY = Math.round((y - offsetY) / scale + bestMinY);
      if (
        sourceX >= bestMinX &&
        sourceX <= bestMaxX &&
        sourceY >= bestMinY &&
        sourceY <= bestMaxY &&
        componentPixels.has(sourceY * width + sourceX)
      ) {
        normalized[y * 28 + x] = 255;
      }
    }
  }
  return {
    mask: normalized,
    color: bestRed >= bestBlack ? "red" : "black",
  };
}

function classifySuitZones(
  session: OcrSession,
  zones: Array<{ left: number; right: number; top: number; bottom: number }>,
): SuitGuess {
  let bestSuit = -1;
  let bestScore = 0;
  const scores = Array<number>(SUITS.length).fill(0);
  const scaleX = session.sourceWidth / session.analysisWidth;
  const scaleY = session.sourceHeight / session.analysisHeight;
  for (const zone of zones) {
    const symbol = extractLargestSymbolMask(session, {
      left: zone.left * scaleX,
      right: zone.right * scaleX,
      top: zone.top * scaleY,
      bottom: zone.bottom * scaleY,
    });
    if (!symbol) {
      continue;
    }
    for (const template of getSuitTemplates()) {
      const templateIsRed = template.rank === 1 || template.rank === 2;
      if (
        (templateIsRed && symbol.color !== "red") ||
        (!templateIsRed && symbol.color !== "black")
      ) {
        continue;
      }
      const score = rankMaskScore(symbol.mask, template.pixels);
      scores[template.rank] = Math.max(scores[template.rank], score);
      if (score > bestScore) {
        bestScore = score;
        bestSuit = template.rank;
      }
    }
  }
  if (bestSuit < 0 || bestScore < 0.5) {
    return {
      suit: null,
      confidence: bestScore,
      raw: `suitTemplate:${bestScore.toFixed(2)}:${bestSuit}`,
      scores,
    };
  }
  return {
    suit: bestSuit,
    confidence: clamp(bestScore * 0.9, 0, 0.94),
    raw: `suitTemplate:${bestScore.toFixed(2)}:${bestSuit}`,
    scores,
  };
}

function classifySuitTemplate(
  session: OcrSession,
  column: ColumnBox,
  cardIndex: number,
  geometry: BoardGeometry,
): SuitGuess {
  const top = geometry.tableauTop + cardIndex * geometry.stackStep;
  const suitZone = {
      left: column.left + geometry.cardWidth * 0.64,
      right: column.right - geometry.cardWidth * 0.02,
      top: top + geometry.cardWidth * 0.025,
      bottom: Math.min(top + geometry.stackStep - 1, top + geometry.cardWidth * 0.3),
  };
  return classifySuitZones(
    session,
    geometry.foundationsFirst
      ? [suitZone]
      : [
          {
            left: column.left + geometry.cardWidth * 0.04,
            right: column.left + geometry.cardWidth * 0.24,
            top: top + geometry.cardWidth * 0.225,
            bottom: top + geometry.stackStep - 0.15,
          },
          suitZone,
        ],
  );
}

function classifyTopSlotSuit(
  session: OcrSession,
  column: ColumnBox,
  geometry: BoardGeometry,
  index: number,
): SuitGuess {
  const top =
    geometry.topSlotTop + (index % FOUNDATION_COUNT) * geometry.topSlotStep;
  return classifySuitZones(session, [
    {
      left: column.left + geometry.cardWidth * 0.04,
      right: column.left + geometry.cardWidth * 0.24,
      top: top + geometry.cardWidth * 0.225,
      bottom: top + geometry.cardWidth * 0.65,
    },
    {
      left: column.left + geometry.cardWidth * 0.55,
      right: column.right - geometry.cardWidth * 0.02,
      top: top + geometry.cardWidth * 0.025,
      bottom: top + geometry.cardWidth * 0.34,
    },
  ]);
}

function classifyRankTemplate(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
): RankGuess {
  const mask = extractRankGlyphMask(session, rect);
  if (!mask) {
    return { rank: null, confidence: 0, raw: "" };
  }
  let bestRank = -1;
  let bestScore = 0;
  let secondScore = 0;
  const scores = Array<number>(RANK_LABELS.length).fill(0);
  for (const template of getRankTemplates()) {
    const score = rankMaskScore(mask, template.pixels);
    scores[template.rank] = Math.max(scores[template.rank], score);
    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestRank = template.rank;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }
  const margin = bestScore - secondScore;
  if (bestRank < 0 || bestScore < 0.28) {
    return {
      rank: null,
      confidence: bestScore,
      raw: `template:${bestScore.toFixed(2)}:${bestRank}`,
      scores,
    };
  }
  return {
    rank: bestRank,
    confidence: clamp(bestScore * 0.7 + margin * 1.5, 0, 0.96),
    raw: `template:${bestScore.toFixed(2)}:${bestRank}`,
    scores,
  };
}

async function recognizeRankCrop(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
  preferTemplate = false,
): Promise<RankGuess> {
  const template = classifyRankTemplate(session, rect);
  if (preferTemplate) {
    return template;
  }
  if (template.rank !== null && template.confidence >= 0.55) {
    return template;
  }

  const canvas = makeCanvas(220, 220);
  const context = canvas.getContext("2d");
  if (!context) {
    return { rank: null, confidence: 0, raw: "", scores: template.scores };
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    session.source,
    rect.x,
    rect.y,
    Math.max(1, rect.width),
    Math.max(1, rect.height),
    28,
    20,
    164,
    180,
  );

  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.RAW_LINE,
    tessedit_char_whitelist: RANK_WHITELIST,
  });
  const result = await session.worker.recognize(canvas);
  const raw = result.data.text.trim();
  const label = normalizeRankText(raw);
  const confidence = Number(result.data.confidence ?? 0) / 100;
  const combinedScores = template.scores
    ? [...template.scores]
    : Array<number>(RANK_LABELS.length).fill(0);
  if (label !== null) {
    const rank = rankIndex(label);
    if (rank >= 0) {
      combinedScores[rank] = Math.max(combinedScores[rank], confidence);
    }
  }
  const templateScore = Number(template.raw.split(":")[1] ?? 0);
  if (
    template.rank !== null &&
    (label === null || confidence < 0.35) &&
    templateScore >= 0.28
  ) {
    return template;
  }
  return {
    rank: label === null ? null : rankIndex(label),
    confidence: Number.isFinite(confidence) ? confidence : 0,
    raw: `${raw}|${template.raw}`,
    scores: combinedScores,
  };
}

function dominantFaceColor(
  buffer: PixelBuffer,
  rect: { left: number; top: number; right: number; bottom: number },
): { r: number; g: number; b: number; light: boolean } {
  const luminances: number[] = [];
  const colors = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let y = rect.top; y < rect.bottom; y += 2) {
    for (let x = rect.left; x < rect.right; x += 2) {
      const index = (y * buffer.width + x) * 4;
      const [r, g, b] = pixelAt(buffer.pixels, index);
      const luminance = Math.round((r + g + b) / 3);
      luminances.push(luminance);
      const key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
      const existing = colors.get(key);
      if (existing) {
        existing.count += 1;
        existing.r += r;
        existing.g += g;
        existing.b += b;
      } else {
        colors.set(key, { count: 1, r, g, b });
      }
    }
  }
  let best = { count: 0, r: 255, g: 255, b: 255 };
  for (const color of colors.values()) {
    if (color.count > best.count) {
      best = color;
    }
  }
  luminances.sort((a, b) => a - b);
  const median = luminances[Math.floor(luminances.length / 2)] ?? 255;
  return {
    r: Math.round(best.r / Math.max(1, best.count)),
    g: Math.round(best.g / Math.max(1, best.count)),
    b: Math.round(best.b / Math.max(1, best.count)),
    light: median > 120,
  };
}

function inspectSuitZone(
  buffer: PixelBuffer,
  rect: { left: number; top: number; right: number; bottom: number },
): { red: number; black: number; topWidthRatio: number; aspect: number } {
  const face = dominantFaceColor(buffer, rect);
  const width = Math.max(1, rect.right - rect.left);
  const height = Math.max(1, rect.bottom - rect.top);
  const mask = new Uint8Array(width * height);
  let red = 0;
  let black = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((rect.top + y) * buffer.width + rect.left + x) * 4;
      const [r, g, b] = pixelAt(buffer.pixels, index);
      const luminance = (r + g + b) / 3;
      const isRed = r > 105 && r - g > 24 && r - b > 20;
      const contrast = Math.abs(luminance - (face.r + face.g + face.b) / 3);
      const isNeutralInk =
        Math.abs(r - g) < 44 &&
        Math.abs(g - b) < 44 &&
        contrast > (face.light ? 38 : 48);
      if (isRed) {
        mask[y * width + x] = 1;
        red += 1;
      } else if (isNeutralInk) {
        mask[y * width + x] = 2;
        black += 1;
      }
    }
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const rowWidths = new Uint16Array(height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) {
        continue;
      }
      rowWidths[y] += 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < 0) {
    return { red, black, topWidthRatio: 0, aspect: 0 };
  }

  const maxRowWidth = Math.max(...rowWidths);
  const topEnd = Math.min(height - 1, Math.floor(minY + (maxY - minY) * 0.25));
  let topWidth = 0;
  for (let y = minY; y <= topEnd; y += 1) {
    topWidth = Math.max(topWidth, rowWidths[y]);
  }
  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  return {
    red,
    black,
    topWidthRatio: maxRowWidth === 0 ? 0 : topWidth / maxRowWidth,
    aspect: boxHeight === 0 ? 0 : boxWidth / boxHeight,
  };
}

function classifySuit(
  session: OcrSession,
  column: ColumnBox,
  cardIndex: number,
  geometry: BoardGeometry,
): SuitGuess {
  const templateGuess = classifySuitTemplate(session, column, cardIndex, geometry);
  if (templateGuess.suit !== null) {
    return templateGuess;
  }

  const buffer = session.buffer;
  const top = geometry.tableauTop + cardIndex * geometry.stackStep;
  const inset = geometry.cardWidth * 0.025;
  const zones = [
    {
      left: Math.round(column.left + inset),
      right: Math.round(column.left + geometry.cardWidth * 0.25),
      top: Math.round(top + geometry.cardWidth * 0.13),
      bottom: Math.round(Math.min(top + geometry.stackStep - 1, top + geometry.cardWidth * 0.34)),
    },
    {
      left: Math.round(column.left + geometry.cardWidth * 0.62),
      right: Math.round(column.right - inset),
      top: Math.round(top + geometry.cardWidth * 0.02),
      bottom: Math.round(Math.min(top + geometry.stackStep - 1, top + geometry.cardWidth * 0.27)),
    },
  ];

  const inspected = zones
    .map((zone) => inspectSuitZone(buffer, zone))
    .filter((zone) => zone.red + zone.black >= 8);
  if (inspected.length === 0) {
    return { suit: null, confidence: 0, raw: templateGuess.raw };
  }

  const red = inspected.reduce((sum, zone) => sum + zone.red, 0);
  const black = inspected.reduce((sum, zone) => sum + zone.black, 0);
  if (red === 0 && black === 0) {
    return { suit: null, confidence: 0, raw: templateGuess.raw };
  }

  const redDominant = red > black * 1.25;
  const relevant = inspected.filter((zone) =>
    redDominant ? zone.red > 0 : zone.black > 0,
  );
  const featureZone = relevant.sort((a, b) => {
    const aStrength = redDominant ? a.red : a.black;
    const bStrength = redDominant ? b.red : b.black;
    return bStrength - aStrength;
  })[0];

  const coloredShape = featureZone.topWidthRatio > 0.5;
  const narrowShape = featureZone.aspect > 0 && featureZone.aspect < 0.78;
  if (redDominant) {
    const hearts = coloredShape || (!narrowShape && featureZone.aspect > 0.82);
    const confidence = clamp(featureZone.topWidthRatio > 0.35 ? 0.8 : 0.56, 0, 0.9);
    return {
      suit: hearts ? 2 : 1,
      confidence,
      raw: `${templateGuess.raw ?? ""}|shape`,
      scores: templateGuess.scores,
    };
  }
  const clubs = coloredShape || (!narrowShape && featureZone.aspect > 0.88);
  const confidence = clamp(featureZone.topWidthRatio > 0.35 ? 0.76 : 0.52, 0, 0.86);
  return {
    suit: clubs ? 0 : 3,
    confidence,
    raw: `${templateGuess.raw ?? ""}|shape`,
    scores: templateGuess.scores,
  };
}

async function recognizeTopRow(
  session: OcrSession,
  geometry: BoardGeometry,
): Promise<TopRowGuess> {
  const cards: Array<CardGuess | null> = geometry.columns.map((_column, index) => {
    if (!geometry.topSlotsOccupied[index]) {
      return null;
    }
    const isFoundation = geometry.foundationsFirst
      ? index < FOUNDATION_COUNT
      : index >= FREE_CELL_COUNT;
    const slotIndex = geometry.foundationsFirst
      ? index
      : isFoundation
        ? index - FREE_CELL_COUNT
        : index;
    return {
      rank: null,
      suit: null,
      confidence: 0,
      kind: isFoundation ? "foundation" : "freecell",
      index: slotIndex,
    };
  });

  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.RAW_LINE,
    tessedit_char_whitelist: RANK_WHITELIST,
  });
  for (let index = 0; index < geometry.columns.length; index += 1) {
    if (!geometry.topSlotsOccupied[index]) {
      continue;
    }
    const guess = cards[index];
    if (!guess) {
      continue;
    }
    const rank = await recognizeRankCrop(
      session,
      sourceRectForTopSlot(
        session,
        geometry.topColumns[index],
        geometry,
        index,
      ),
      true,
    );
    guess.rank = rank.rank;
    const isFoundation = geometry.foundationsFirst
      ? index < FOUNDATION_COUNT
      : index >= FREE_CELL_COUNT;
    if (!isFoundation) {
      const suit = classifyTopSlotSuit(
        session,
        geometry.topColumns[index],
        geometry,
        index,
      );
      guess.suit = suit.suit;
      guess.confidence = rank.confidence * 0.75 + suit.confidence * 0.25;
      guess.rankScores = rank.scores;
      guess.suitScores = suit.scores;
    } else {
      const slotIndex = geometry.foundationsFirst
        ? index
        : index - FREE_CELL_COUNT;
      guess.suit = MICROSOFT_FOUNDATION_ORDER[slotIndex];
      guess.confidence = rank.confidence;
      guess.rankScores = rank.scores;
    }
  }

  return {
    occupied: geometry.topSlotsOccupied,
    cards,
  };
}

async function recognizeTableauCards(
  session: OcrSession,
  geometry: BoardGeometry,
): Promise<CardGuess[]> {
  const guesses: CardGuess[] = [];
  const total = geometry.tableauCounts.reduce((sum, count) => sum + count, 0);
  let recognized = 0;
  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.RAW_LINE,
    tessedit_char_whitelist: RANK_WHITELIST,
  });

  for (let columnIndex = 0; columnIndex < geometry.columns.length; columnIndex += 1) {
    const column = geometry.columns[columnIndex];
    for (let cardIndex = 0; cardIndex < geometry.tableauCounts[columnIndex]; cardIndex += 1) {
      const rank = await recognizeRankCrop(
        session,
        sourceRectForCard(session, column, cardIndex, geometry),
        true,
      );
      const suit = classifySuit(session, column, cardIndex, geometry);
      guesses.push({
        rank: rank.rank,
        suit: suit.suit,
        confidence: rank.confidence * 0.75 + suit.confidence * 0.25,
        kind: "tableau",
        rankScores: rank.scores,
        suitScores: suit.scores,
        column: columnIndex,
        index: cardIndex,
      });
      recognized += rank.rank === null ? 0 : 1;
      session.progress({
        label: `Reading tableau cards (${recognized}/${total} ranks)`,
        progress: 0.3 + (guesses.length / Math.max(1, total)) * 0.55,
      });
    }
  }
  return guesses;
}

function refineIosTableauCounts(
  session: OcrSession,
  geometry: BoardGeometry,
): void {
  if (!geometry.foundationsFirst) {
    return;
  }
  const scores: Array<Array<{ rank: number | null; score: number }>> = [];
  const countByColumn: number[] = [];
  const refinedCounts = geometry.columns.map((column, columnIndex) => {
    const measuredCount = geometry.tableauCounts[columnIndex];
    if (column.score === 0) {
      scores.push([]);
      countByColumn.push(0);
      return 0;
    }
    const columnScores: Array<{ rank: number | null; score: number }> = [];
    scores.push(columnScores);
    let count = 0;
    for (let cardIndex = 0; cardIndex < 30; cardIndex += 1) {
      const guess = classifyRankTemplate(
        session,
        sourceRectForCard(session, column, cardIndex, geometry),
      );
      const score = Number(guess.raw.split(":")[1] ?? 0);
      columnScores.push({ rank: guess.rank, score });
      if (guess.rank === null || score < 0.68) {
        break;
      }
      count += 1;
    }
    countByColumn.push(count);
    return Math.max(measuredCount, count);
  });
  geometry.countEvidence = scores.map((columnScores, columnIndex) => ({
    includedScores:
      countByColumn[columnIndex] > 0
        ? columnScores
            .slice(0, countByColumn[columnIndex])
            .map((entry) => entry.score)
        : [],
    nextScore: columnScores[refinedCounts[columnIndex]]?.score ?? 0,
  }));
  geometry.tableauCounts = refinedCounts;
}

function reconcileTableauCardTotal(
  geometry: BoardGeometry,
  topRow: TopRowGuess,
): void {
  if (!geometry.foundationsFirst) {
    return;
  }
  let foundationCards = 0;
  let freeCellCards = 0;
  for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
    const card = topRow.cards[slot];
    if (card?.rank != null) {
      foundationCards += card.rank + 1;
    }
  }
  for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
    if (topRow.occupied[FOUNDATION_COUNT + cell]) {
      freeCellCards += 1;
    }
  }
  const target = CARD_COUNT - foundationCards - freeCellCards;
  let total = geometry.tableauCounts.reduce((sum, count) => sum + count, 0);
  while (total > target) {
    const candidate = geometry.columns
      .map((column, index) => ({
        column,
        index,
        evidence: geometry.countEvidence[index],
        score: geometry.countEvidence[index]?.includedScores.at(-1) ?? 1,
      }))
      .filter(({ column, index }) => column.score > 0 && geometry.tableauCounts[index] > 0)
      .sort((a, b) => a.score - b.score || b.column.score - a.column.score)[0];
    if (!candidate) {
      break;
    }
    geometry.tableauCounts[candidate.index] -= 1;
    total -= 1;
  }
  while (total < target) {
    const candidate = geometry.columns
      .map((column, index) => ({
        column,
        index,
        evidence: geometry.countEvidence[index],
        score: geometry.countEvidence[index]?.nextScore ?? 0,
      }))
      .filter(({ column }) => column.score > 0)
      .sort((a, b) => b.score - a.score || b.column.score - a.column.score)[0];
    if (!candidate || candidate.score <= 0) {
      break;
    }
    geometry.tableauCounts[candidate.index] += 1;
    total += 1;
  }
}

function deckForGame(gameNumber: number | null): Card[] {
  return gameNumber === null ? sortedDeck() : microsoftFreeCellDeck(gameNumber);
}

function assignUniqueRanks(
  guesses: CardGuess[],
  allowedRanks: number[],
): Map<CardGuess, number> | null {
  if (guesses.length > allowedRanks.length) {
    return null;
  }
  const memo = new Map<string, { score: number; ranks: number[] }>();

  const search = (
    index: number,
    usedMask: number,
  ): { score: number; ranks: number[] } => {
    if (index >= guesses.length) {
      return { score: 0, ranks: [] };
    }
    const key = `${index}:${usedMask}`;
    const cached = memo.get(key);
    if (cached) {
      return cached;
    }
    const guess = guesses[index];
    let best = { score: Number.NEGATIVE_INFINITY, ranks: [] as number[] };
    for (let bit = 0; bit < allowedRanks.length; bit += 1) {
      if ((usedMask & (1 << bit)) !== 0) {
        continue;
      }
      const rank = allowedRanks[bit];
      const candidate = search(index + 1, usedMask | (1 << bit));
      const score =
        candidate.score +
        (guess.rankScores?.[rank] ?? 0) +
        (guess.rank === rank ? 0.12 : 0);
      if (score > best.score) {
        best = { score, ranks: [rank, ...candidate.ranks] };
      }
    }
    memo.set(key, best);
    return best;
  };

  const result = search(0, 0);
  if (!Number.isFinite(result.score)) {
    return null;
  }
  return new Map(guesses.map((guess, index) => [guess, result.ranks[index]]));
}

function hungarianMax(weights: number[][]): number[] | null {
  const rowCount = weights.length;
  if (rowCount === 0) {
    return [];
  }
  const columnCount = weights[0].length;
  if (columnCount !== rowCount) {
    return null;
  }
  const maximum = Math.max(...weights.flat());
  const costs = weights.map((row) =>
    row.map((weight) => maximum - weight),
  );
  const u = Array<number>(rowCount + 1).fill(0);
  const v = Array<number>(columnCount + 1).fill(0);
  const p = Array<number>(columnCount + 1).fill(0);
  const way = Array<number>(columnCount + 1).fill(0);

  for (let row = 1; row <= rowCount; row += 1) {
    p[0] = row;
    let column0 = 0;
    const minimum = Array<number>(columnCount + 1).fill(Number.POSITIVE_INFINITY);
    const used = Array<boolean>(columnCount + 1).fill(false);
    do {
      used[column0] = true;
      const currentRow = p[column0];
      let delta = Number.POSITIVE_INFINITY;
      let column1 = 0;
      for (let column = 1; column <= columnCount; column += 1) {
        if (used[column]) {
          continue;
        }
        const reduced =
          costs[currentRow - 1][column - 1] -
          u[currentRow] -
          v[column];
        if (reduced < minimum[column]) {
          minimum[column] = reduced;
          way[column] = column0;
        }
        if (minimum[column] < delta) {
          delta = minimum[column];
          column1 = column;
        }
      }
      for (let column = 0; column <= columnCount; column += 1) {
        if (used[column]) {
          u[p[column]] += delta;
          v[column] -= delta;
        } else {
          minimum[column] -= delta;
        }
      }
      column0 = column1;
    } while (p[column0] !== 0);

    do {
      const column1 = way[column0];
      p[column0] = p[column1];
      column0 = column1;
    } while (column0 !== 0);
  }

  const assignment = Array<number>(rowCount).fill(-1);
  for (let column = 1; column <= columnCount; column += 1) {
    if (p[column] > 0) {
      assignment[p[column] - 1] = column - 1;
    }
  }
  return assignment.every((value) => value >= 0) ? assignment : null;
}

function assignCards(
  guesses: CardGuess[],
  topRow: TopRowGuess,
  deck: Card[],
  geometry: BoardGeometry,
): {
  snapshot: PositionSnapshot;
  recognizedCards: number;
  confidence: number;
  warnings: string[];
} {
  const remaining = new Set(deck);
  const warnings: string[] = [];
  const foundations = [0, 0, 0, 0];
  const freeCells: Array<Card | null> = Array(FREE_CELL_COUNT).fill(null);
  const byPosition = new Map<string, CardGuess>();
  for (const guess of guesses) {
    byPosition.set(`${guess.column}:${guess.index}`, guess);
  }

  for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
    const topIndex = geometry.foundationsFirst ? slot : FREE_CELL_COUNT + slot;
    const cardGuess = topRow.cards[topIndex];
    if (cardGuess?.rank == null) {
      continue;
    }
    const suit = MICROSOFT_FOUNDATION_ORDER[slot];
    const count = cardGuess.rank + 1;
    foundations[suit] = count;
    for (let rank = 0; rank < count; rank += 1) {
      remaining.delete(cardFromParts(rank, suit));
    }
  }

  const freeCellGuesses: CardGuess[] = [];
  for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
    const topIndex = geometry.foundationsFirst ? FOUNDATION_COUNT + cell : cell;
    const cardGuess = topRow.cards[topIndex];
    if (!cardGuess || !topRow.occupied[topIndex]) {
      continue;
    }
    freeCellGuesses.push({
      ...cardGuess,
      kind: "freecell",
      index: cell,
    });
  }

  const columnLengths = Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, columnIndex) => {
    let length = 0;
    while (byPosition.has(`${columnIndex}:${length}`)) {
      length += 1;
    }
    return length;
  });
  const columns: Card[][] = Array.from(
    { length: TABLEAU_COLUMN_COUNT },
    (_, columnIndex) => Array<Card>(columnLengths[columnIndex]).fill(-1),
  );

  const positionGuesses = [...guesses, ...freeCellGuesses];
  const placeGuess = (guess: CardGuess, card: Card): void => {
    if (
      guess.kind === "freecell" &&
      guess.index !== undefined
    ) {
      freeCells[guess.index] = card;
    } else if (
      guess.column !== undefined &&
      guess.index !== undefined
    ) {
      columns[guess.column][guess.index] = card;
    }
  };

  const assignmentCards = [...remaining];
  const weights = positionGuesses.map((guess) =>
    assignmentCards.map((card) => {
      const rank = card % 13;
      const suit = Math.floor(card / 13);
      const rankScore = guess.rankScores?.[rank] ?? 0;
      const suitScore = guess.suitScores?.[suit] ?? 0;
      return (
        rankScore * 1.8 +
        suitScore * 0.8 +
        (guess.rank === rank ? 0.05 : 0) +
        (guess.suit === suit ? 0.03 : 0)
      );
    }),
  );
  const deckAssignment = hungarianMax(weights);
  let assignedFromDeck = false;
  if (deckAssignment) {
    assignedFromDeck = true;
    for (let index = 0; index < positionGuesses.length; index += 1) {
      const guess = positionGuesses[index];
      const card = assignmentCards[deckAssignment[index]];
      if (card !== undefined && remaining.delete(card)) {
        placeGuess(guess, card);
      }
    }
  }

  for (let suit = 0; suit < 4 && !assignedFromDeck; suit += 1) {
    const group = positionGuesses.filter((guess) => guess.suit === suit);
    if (group.length === 0) {
      continue;
    }
    const allowedRanks = [
      ...new Set(
        [...remaining]
          .filter((card) => Math.floor(card / 13) === suit)
          .map((card) => card % 13),
      ),
    ];
    const assignment = assignUniqueRanks(group, allowedRanks);
    if (!assignment) {
      continue;
    }
    for (const [guess, rank] of assignment) {
      const card = cardFromParts(rank, suit);
      if (remaining.delete(card)) {
        placeGuess(guess, card);
      }
    }
  }

  const unresolved = positionGuesses.filter((guess) => {
    if (guess.kind === "freecell" && guess.index !== undefined) {
      return freeCells[guess.index] === null;
    }
    return (
      guess.column !== undefined &&
      guess.index !== undefined &&
      columns[guess.column][guess.index] === -1
    );
  });
  for (const guess of unresolved) {
    let bestCard: Card | undefined;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const candidate of remaining) {
      const suit = Math.floor(candidate / 13);
      const rank = candidate % 13;
      if (guess.suit !== null && suit !== guess.suit) {
        continue;
      }
      const score =
        (guess.rankScores?.[rank] ?? 0) +
        (guess.rank === rank ? 0.12 : 0) +
        (guess.suit === suit ? 0.04 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestCard = candidate;
      }
    }
    if (bestCard === undefined) {
      bestCard = [...remaining][0];
    }
    if (bestCard === undefined) {
      break;
    }
    remaining.delete(bestCard);
    placeGuess(guess, bestCard);
  }

  let recognizedCards = foundations.reduce((sum, count) => sum + count, 0);
  const uncertainCards: CardGuess[] = [];
  for (const guess of positionGuesses) {
    const card =
      guess.kind === "freecell" && guess.index !== undefined
        ? freeCells[guess.index] ?? -1
        : guess.column !== undefined && guess.index !== undefined
          ? columns[guess.column][guess.index]
          : -1;
    if (card < 0) {
      continue;
    }
    if (guess.rank === card % 13) {
      recognizedCards += 1;
    } else {
      uncertainCards.push(guess);
    }
  }

  if (remaining.size > 0) {
    warnings.push(
      `${remaining.size} card${remaining.size === 1 ? "" : "s"} could not be placed from the image.`,
    );
  }
  if (uncertainCards.length > 0) {
    warnings.push(
      `${uncertainCards.length} card label${uncertainCards.length === 1 ? " was" : "s were"} corrected using the suit and rank constraints; review the editor.`,
    );
  }

  const snapshot = { columns, freeCells, foundations };
  try {
    GameState.fromSnapshot(snapshot);
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `The detected position is incomplete: ${error.message}`
        : "The detected position is incomplete.",
    );
  }

  const confidenceValues = positionGuesses.map((guess) => guess.confidence);
  const averageConfidence =
    confidenceValues.length === 0
      ? 0.55
      : confidenceValues.reduce((sum, value) => sum + value, 0) /
        confidenceValues.length;
  return {
    snapshot,
    recognizedCards,
    confidence: clamp(averageConfidence, 0.25, 0.9),
    warnings,
  };
}

function classifyHeader(text: string, gameNumber: number | null): string {
  const lower = text.toLowerCase();
  if (/solitaire|casual games|microsoft/.test(lower) || gameNumber !== null) {
    return gameNumber === null
      ? "Microsoft Solitaire Collection FreeCell"
      : `Microsoft Solitaire Collection FreeCell #${gameNumber}`;
  }
  return "FreeCell";
}

export async function recognizeGameImage(
  file: File,
  progress: (update: ImageImportProgress) => void = () => {},
): Promise<ImageRecognitionResult> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Choose a PNG, JPEG, WebP, or another browser-supported image.");
  }

  progress({ label: "Decoding the screenshot", progress: 0.01 });
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const analysisWidth = Math.min(1000, bitmap.width);
  const analysisHeight = Math.round((bitmap.height * analysisWidth) / bitmap.width);
  const analysisCanvas = makeCanvas(analysisWidth, analysisHeight);
  const analysisContext = analysisCanvas.getContext("2d", { willReadFrequently: true });
  if (!analysisContext) {
    bitmap.close();
    throw new Error("Canvas image processing is not available in this browser.");
  }
  analysisContext.imageSmoothingEnabled = true;
  analysisContext.imageSmoothingQuality = "high";
  analysisContext.drawImage(bitmap, 0, 0, analysisWidth, analysisHeight);

  const buffer = getPixelBuffer(analysisCanvas);
  const geometry = detectBoardGeometry(buffer);
  const totalTableauCards = geometry.tableauCounts.reduce((sum, count) => sum + count, 0);
  const warnings: string[] = [];

  let worker: Worker | null = null;
  try {
    worker = await createLocalOcrWorker(progress);
    const session: OcrSession = {
      worker,
      buffer,
      source: bitmap,
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
      analysisWidth,
      analysisHeight,
      progress,
    };
    refineIosTableauCounts(session, geometry);
    progress({ label: "Recognizing the game and deal number", progress: 0.18 });
    const header = await recognizeHeader(session);
    const gameName = classifyHeader(header.text, header.gameNumber);

    if (
      header.gameNumber !== null &&
      isOpeningShape(geometry.tableauCounts, geometry.topSlotsOccupied)
    ) {
      progress({ label: "Matching the game's opening layout", progress: 0.82 });
      return {
        gameName,
        gameNumber: header.gameNumber,
        imageWidth: bitmap.width,
        imageHeight: bitmap.height,
        tableauCounts: geometry.tableauCounts,
        snapshot: openingMicrosoftSnapshot(header.gameNumber),
        confidence: 0.98,
        recognizedCards: 52,
        usedOpeningLayout: true,
        warnings: [],
      };
    }

    if (totalTableauCards > 52) {
      warnings.push("More than 52 tableau cards were detected; review the card counts.");
    }
    progress({ label: "Reading the visible cards", progress: 0.3 });
    const topRow = await recognizeTopRow(session, geometry);
    reconcileTableauCardTotal(geometry, topRow);
    const cardGuesses = await recognizeTableauCards(session, geometry);
    const assigned = assignCards(
      cardGuesses,
      topRow,
      deckForGame(header.gameNumber),
      geometry,
    );

    return {
      gameName,
      gameNumber: header.gameNumber,
      imageWidth: bitmap.width,
      imageHeight: bitmap.height,
      tableauCounts: geometry.tableauCounts,
      snapshot: cloneSnapshot(assigned.snapshot),
      confidence: assigned.confidence,
      recognizedCards: assigned.recognizedCards,
      usedOpeningLayout: false,
      warnings: [...warnings, ...assigned.warnings],
    };
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    bitmap.close();
  }
}
