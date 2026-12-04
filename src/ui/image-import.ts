import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import {
  CARD_COUNT,
  MICROSOFT_FREECELL_MAX_SEED,
  RANK_LABELS,
  SUITS,
  cardCode,
  microsoftFreeCellDeck,
  parseCard,
  sortedDeck,
  type Card,
} from "../solver/cards";
import { GameState, type PositionSnapshot } from "../solver/state";
import {
  detectImageSourceProfile,
  IMAGE_SOURCE_PROFILES,
  profileColumnLattice,
  type ImageSourceProfile,
  type ImageSourceTheme,
  type SourceProfileMatch,
} from "./image-source-profiles";
import { decodeRecognitionTemplateFile } from "../recognition/templates";
import { finalizeRecognition } from "../recognition/template-recognizer";
import { runTemplateRecognition } from "../recognition/template-recognizer-pool";
import {
  classifyCardCorners,
  type CardClassifierPrediction,
} from "./card-classifier-model";
import {
  CARD_MODEL_SUIT_LABELS,
  CARD_MODEL_INPUT_HEIGHT,
  CARD_MODEL_INPUT_SIZE,
  CARD_MODEL_INPUT_WIDTH,
  candidateTopK,
  cardModelCornerRect,
  isRedSuit,
} from "../recognition/card-model-geometry";
import {
  constrainSuitScoresToColor,
  fuseCandidateScores,
} from "../recognition/card-model-scoring";
import {
  decodeCardsGlobally,
  type CardDecoderDecision,
  type CardDecoderNode,
  type FoundationDecoderDecision,
  type FoundationDecoderObservation,
} from "../recognition/card-decoder";
import {
  classifyOcrTopCells,
  countOcrTableauRows,
  estimateOcrPairStackStep,
  groupOcrPairsIntoColumns,
  inferOcrTableauColumnLattice,
  type OcrCardPairMarker,
  type OcrTopCellClassification,
} from "./generic-ocr-layout";
import {
  applyProfileColumnFaceEvidence,
  estimateStackStepFromAlignedRows,
  estimateStackStepFromColumnPositions,
  registerProfileColumns,
  registerTableauTop,
  type LayoutPrior,
  type ObservedColumnAnchor,
} from "./card-localization";
import type { EditorPosition } from "./position-editor";
import { RANK_TEMPLATES } from "./rank-templates";
import { CLASSIC_RANK_TEMPLATES } from "./classic-rank-templates";
import { LIGHT_RANK_TEMPLATES } from "./light-rank-templates";
import { CLASSIC_SUIT_TEMPLATES } from "./classic-suit-templates";
import { SUIT_TEMPLATES } from "./suit-templates";
import {
  SOLITAIRE_MIDGAME_CARD_EXEMPLARS,
  SOLITAIRE_MIDGAME_RANK_TEMPLATES,
  SOLITAIRE_MIDGAME_SUIT_TEMPLATES,
} from "./solitaired-midgame-templates";
import { cardModelFeaturesFromRgb } from "../recognition/card-model-features";
import {
  type RecognitionDiagnosticsRecorder,
  type RecognitionDiagnosticsSnapshot,
  type RecognitionRect,
} from "./recognition-diagnostics";

const TABLEAU_COLUMN_COUNT = 8;
const FREE_CELL_COUNT = 4;
const FOUNDATION_COUNT = 4;
const CARD_ASPECT_RATIO = 1.4;
const STACK_STEP_RATIO = 0.395;
const IOS_CARD_ASPECT_RATIO = 1.4;
const IOS_STACK_STEP_RATIO = 0.5;
const SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE = 0.8;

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

export const IMAGE_WINDOW_IMPORT_GUIDANCE =
  "Import just the game window, not the whole screen.";

export interface ImageImportProgress {
  label: string;
  progress: number;
}

export interface ImageRecognitionOptions {
  /**
   * Optional opt-in diagnostics recorder used by the recognition benchmark
   * and development overlay. Normal imports do not collect or persist crops.
   */
  diagnostics?: RecognitionDiagnosticsRecorder;
}

/**
 * Preserve the specific recognition failure while giving every total import
 * failure the same actionable framing guidance.
 */
export function formatImageRecognitionError(
  error: unknown,
  fallback = "The screenshot could not be recognized.",
): string {
  const context =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : fallback;
  return context.includes(IMAGE_WINDOW_IMPORT_GUIDANCE)
    ? context
    : `${context} ${IMAGE_WINDOW_IMPORT_GUIDANCE}`;
}

export interface ImageRecognitionResult {
  gameName: string;
  gameNumber: number | null;
  imageWidth: number;
  imageHeight: number;
  tableauCounts: number[];
  snapshot: PositionSnapshot | null;
  reviewPosition: EditorPosition;
  isPartial: boolean;
  confidence: number;
  recognizedCards: number;
  usedOpeningLayout: boolean;
  sourceProfile: SourceProfileMatch;
  warnings: string[];
  diagnostics?: RecognitionDiagnosticsSnapshot;
}

export interface PartialReviewInput {
  deck: readonly Card[];
  columns: ReadonlyArray<readonly number[]>;
  freeCells: ReadonlyArray<Card | null>;
  knownFoundations: readonly number[];
  uncertainCards?: readonly Card[];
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
  compactColumns: boolean;
  foundationOrder: readonly number[];
  greenBackground: boolean;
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
  topSlotScores: number[];
  diagnosticNotes?: string[];
  localization?: LocalizedProfileTableau;
}

interface BoardGeometryHints {
  columns: ColumnBox[];
  cardWidth: number;
  tableauTop: number;
  stackStep: number;
  tableauCounts: number[];
}

interface LocalizedProfileTableau {
  columns: ColumnBox[];
  cardWidth: number;
  tableauTop: number;
  stackStep: number;
  cardHeight: number;
  columnAnchors: ObservedColumnAnchor[];
  rankAnchors: Array<{ column: number; top: number }>;
  columnConfidence: number;
  topConfidence: number;
  stackConfidence: number;
  usedProfilePrior: boolean;
  notes: string[];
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
  cropRect?: RecognitionRect;
}

interface RankTemplate {
  prefix?: string;
  rank: number;
  pixels: Uint8Array;
}

interface RankGlyphDetails {
  mask: Uint8Array;
  bounds: { x: number; y: number; width: number; height: number };
}

interface SymbolMask {
  mask: Uint8Array;
  color: "red" | "black";
}

interface RankCornerBlock {
  column: number;
  top: number;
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
  cropRect?: RecognitionRect;
}

interface TopRowGuess {
  occupied: boolean[];
  cards: Array<CardGuess | null>;
}

interface GenericOcrLayout {
  hints: BoardGeometryHints;
  topCells: OcrTopCellClassification;
  topRow: TopRowGuess | null;
  foundationOrder: readonly number[] | null;
  detectedPairs: number;
}

interface OcrSession {
  worker: Worker;
  buffer: PixelBuffer;
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  analysisWidth: number;
  analysisHeight: number;
  sourceProfile: ImageSourceProfile;
  progress: (update: ImageImportProgress) => void;
  diagnostics?: RecognitionDiagnosticsRecorder;
}

export function parseRecognizedGameNumber(text: string): number | null {
  const normalizeDigits = (value: string): string =>
    value
      .replace(/[Oo]/g, "0")
      .replace(/[Il|]/g, "1")
      .replace(/[Ss]/g, "5")
      .replace(/[Bb]/g, "8");

  const hashedMatch = text.match(/#\s*([0-9OoIlSsBb|]{1,12})/);
  const hashed =
    hashedMatch && /[0-9]/.test(hashedMatch[1])
      ? hashedMatch
      : null;
  const labelled = text.match(
    /\b(?:game|deal)\b\s*(?:(?:number|no\.?)\s*)?[:#]\s*[:#]?\s*(?:\r?\n\s*)?([0-9OoIlSsBb|]{1,12})/i,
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

/**
 * Build a complete 52-card editor position from an incomplete recognition.
 *
 * Recognized cards stay in their detected tableau/free-cell locations. Every
 * other card is staged in its suit foundation row so the user can drag it into
 * place. Cards that were not confidently identified, and staged cards beyond
 * the detected foundation prefix, are marked as unknown.
 */
export function buildPartialReviewPosition(
  input: PartialReviewInput,
): EditorPosition {
  const deck = [...new Set(input.deck)].filter(
    (card): card is Card =>
      Number.isInteger(card) && card >= 0 && card < CARD_COUNT,
  );
  const deckSet = new Set(deck);
  const uncertain = new Set(
    (input.uncertainCards ?? []).filter((card) => deckSet.has(card)),
  );
  const placed = new Set<Card>();

  const takePlacement = (card: number): Card | null => {
    if (
      !Number.isInteger(card) ||
      card < 0 ||
      card >= CARD_COUNT ||
      !deckSet.has(card as Card) ||
      placed.has(card as Card) ||
      uncertain.has(card as Card)
    ) {
      return null;
    }
    const validCard = card as Card;
    placed.add(validCard);
    return validCard;
  };

  const columns = Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, index) =>
    (input.columns[index] ?? [])
      .map(takePlacement)
      .filter((card): card is Card => card !== null),
  );
  const freeCells = Array.from({ length: FREE_CELL_COUNT }, (_, index) => {
    const card = input.freeCells[index];
    return card === null || card === undefined ? null : takePlacement(card);
  });

  const staged = deck
    .filter((card) => !placed.has(card))
    .sort((left, right) => left - right);
  const foundations = SUITS.map((_, suit) =>
    staged.filter((card) => Math.floor(card / 13) === suit),
  );

  const unknown = new Set<Card>();
  for (const card of uncertain) {
    unknown.add(card);
  }
  for (const card of staged) {
    const suit = Math.floor(card / 13);
    const rank = card % 13;
    if (rank >= (input.knownFoundations[suit] ?? 0)) {
      unknown.add(card);
    }
  }

  return {
    columns,
    freeCells,
    foundations,
    unknownCards: [...unknown].sort((left, right) => left - right),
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

const decodedRankTemplates = new Map<string, RankTemplate[]>();
const decodedSuitTemplates = new Map<string, RankTemplate[]>();

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function templatePrefixesForKey(key: string): string[] {
  return key.split("|");
}

function templatesForProfile(
  templates: Record<string, string[]>,
  profile: ImageSourceProfile,
  preferredOnly = false,
): Record<string, string[]> {
  const prefixes = profile.layout?.templatePrefixes;
  if (!prefixes || prefixes.length === 0) {
    return templates;
  }
  const allowed = new Set(prefixes);
  const entries = Object.entries(templates);
  const preferred = entries.filter(([key]) =>
    allowed.has(templatePrefixesForKey(key)[0]),
  );
  if (preferred.length === 0) {
    return templates;
  }
  if (preferredOnly) {
    return Object.fromEntries(preferred);
  }
  const preferredKeys = new Set(preferred.map(([key]) => key));
  return Object.fromEntries([
    ...preferred,
    ...entries.filter(([key]) => !preferredKeys.has(key)),
  ]);
}

function getRankTemplates(profile: ImageSourceProfile): RankTemplate[] {
  const cached = decodedRankTemplates.get(profile.id);
  if (cached) {
    return cached;
  }
  const decoded: RankTemplate[] = [];
  const baseTemplates = {
    ...RANK_TEMPLATES,
    ...SOLITAIRE_MIDGAME_RANK_TEMPLATES,
  };
  const templates =
    profile.id === "microsoft-solitaire-desktop"
      ? templatesForProfile(
          {
            ...baseTemplates,
            ...CLASSIC_RANK_TEMPLATES,
            ...LIGHT_RANK_TEMPLATES,
          },
          profile,
          false,
        )
      : templatesForProfile(
          baseTemplates,
          profile,
          profile.id === "solitaired",
        );
  for (const [key, values] of Object.entries(templates)) {
    const rankLabel = key.split("|")[1];
    const rank = rankIndex(rankLabel);
    if (rank < 0) {
      continue;
    }
    for (const value of values) {
      decoded.push({
        prefix: key.split("|")[0],
        rank,
        pixels: decodeBase64(value),
      });
    }
  }
  decodedRankTemplates.set(profile.id, decoded);
  return decoded;
}

function getSuitTemplates(profile: ImageSourceProfile): RankTemplate[] {
  const cached = decodedSuitTemplates.get(profile.id);
  if (cached) {
    return cached;
  }
  const decoded: RankTemplate[] = [];
  const baseTemplates = {
    ...SUIT_TEMPLATES,
    ...SOLITAIRE_MIDGAME_SUIT_TEMPLATES,
  };
  const templates =
    profile.id === "microsoft-solitaire-desktop"
      ? templatesForProfile(
          { ...baseTemplates, ...CLASSIC_SUIT_TEMPLATES },
          profile,
          false,
        )
      : templatesForProfile(
          baseTemplates,
          profile,
          profile.id === "solitaired",
        );
  for (const [key, values] of Object.entries(templates)) {
    const suitToken = key.split("|")[1];
    const suit = SUITS.indexOf(suitToken as (typeof SUITS)[number]);
    if (suit < 0) {
      continue;
    }
    for (const value of values) {
      decoded.push({ rank: suit, pixels: decodeBase64(value) });
    }
  }
  decodedSuitTemplates.set(profile.id, decoded);
  return decoded;
}

interface SolitaireExemplarMatch {
  card: Card;
  rank: number;
  suit: number;
  confidence: number;
  distance: number;
}

let decodedSolitaireExemplars:
  | Array<{ card: Card; rank: number; suit: number; features: Float32Array }>
  | null = null;

function getSolitaireExemplars(): Array<{
  card: Card;
  rank: number;
  suit: number;
  features: Float32Array;
}> {
  if (!decodedSolitaireExemplars) {
    decodedSolitaireExemplars = SOLITAIRE_MIDGAME_CARD_EXEMPLARS.map(
      (exemplar) => {
        const card = parseCard(exemplar.card);
        return {
          card,
          rank: card % 13,
          suit: Math.floor(card / 13),
          features: Float32Array.from(decodeBase64(exemplar.features), (value) =>
            value / 255,
          ),
        };
      },
    );
  }
  return decodedSolitaireExemplars;
}

function matchSolitaireCardExemplar(
  session: OcrSession,
  rect: RecognitionRect,
): SolitaireExemplarMatch | null {
  const canvas = makeCanvas(
    CARD_MODEL_INPUT_WIDTH,
    CARD_MODEL_INPUT_HEIGHT,
  );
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
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const rgb = new Float32Array(CARD_MODEL_INPUT_SIZE);
  for (
    let index = 0;
    index < CARD_MODEL_INPUT_WIDTH * CARD_MODEL_INPUT_HEIGHT;
    index += 1
  ) {
    rgb[index * 3] = pixels[index * 4] / 255;
    rgb[index * 3 + 1] = pixels[index * 4 + 1] / 255;
    rgb[index * 3 + 2] = pixels[index * 4 + 2] / 255;
  }
  const features = cardModelFeaturesFromRgb(rgb);
  let best:
    | {
        card: Card;
        rank: number;
        suit: number;
        distance: number;
      }
    | null = null;
  for (const exemplar of getSolitaireExemplars()) {
    let distance = 0;
    for (let index = 0; index < features.length; index += 1) {
      distance += Math.abs(features[index] - exemplar.features[index]);
    }
    distance /= Math.max(1, features.length);
    if (!best || distance < best.distance) {
      best = {
        card: exemplar.card,
        rank: exemplar.rank,
        suit: exemplar.suit,
        distance,
      };
    }
  }
  return best
    ? {
        ...best,
        confidence: clamp(1 - best.distance / 0.18, 0, 1),
      }
    : null;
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
  const neutralCardFace =
    average >= 132 &&
    maximum - minimum <= 108;
  return neutralCardFace ||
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

function estimateSourceTheme(buffer: PixelBuffer): ImageSourceTheme {
  if (buffer.greenBackground) {
    return "green";
  }
  let green = 0;
  let purple = 0;
  let dark = 0;
  let samples = 0;
  const startX = Math.floor(buffer.width * 0.05);
  const endX = Math.ceil(buffer.width * 0.95);
  const startY = Math.floor(buffer.height * 0.12);
  const endY = Math.ceil(buffer.height * 0.88);
  for (let y = startY; y < endY; y += 5) {
    for (let x = startX; x < endX; x += 5) {
      const index = (y * buffer.width + x) * 4;
      const [r, g, b] = pixelAt(buffer.pixels, index);
      samples += 1;
      if (g > 42 && g > r * 1.08 && g > b * 1.04) {
        green += 1;
      }
      if (
        b > 42 &&
        b > g * 1.18 &&
        r > g * 1.04 &&
        Math.max(r, g, b) - Math.min(r, g, b) > 24
      ) {
        purple += 1;
      }
      if ((r + g + b) / 3 < 72) {
        dark += 1;
      }
    }
  }
  if (samples === 0) {
    return "neutral";
  }
  if (green / samples >= 0.08) {
    return "green";
  }
  if (purple / samples >= 0.06) {
    return "purple";
  }
  if (dark / samples >= 0.55) {
    return "dark";
  }
  return "neutral";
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
    const occupied = buffer.greenBackground
      ? !isBackground(r, g, b, buffer.background, buffer.greenBackground)
      : isCardPixel(r, g, b, buffer.background, buffer.greenBackground);
    if (occupied) {
      cardPixels += 1;
    }
  }
  return total === 0 ? 0 : cardPixels / total;
}

function cardFaceDensityAt(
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

function rankCornerBlockTops(
  buffer: PixelBuffer,
  columns: ColumnBox[],
  top: number,
): RankCornerBlock[] {
  const blocks: RankCornerBlock[] = [];
  for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
    const column = columns[columnIndex];
    if (column.score === 0) {
      continue;
    }
    const startX = Math.round(column.left + column.width * 0.035);
    const endX = Math.round(column.left + column.width * 0.28);
    const startY = Math.max(0, Math.floor(top));
    const endY = Math.floor(buffer.height * 0.95);
    const width = endX - startX;
    const height = endY - startY;
    const mask = new Uint8Array(width * height);
    for (let y = startY; y < endY; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const index = (y * buffer.width + x) * 4;
        const [r, g, b] = pixelAt(buffer.pixels, index);
        const average = (r + g + b) / 3;
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const red = r > 88 && r - g > 18 && r - b > 15;
        const blue = b > 90 && b - r > 22 && b - g > 18;
        const dark = average < 108 && maximum - minimum < 90;
        if (red || blue || dark) {
          mask[(y - startY) * width + (x - startX)] = 1;
        }
      }
    }

    const visited = new Uint8Array(mask.length);
    for (let start = 0; start < mask.length; start += 1) {
      if (mask[start] === 0 || visited[start] !== 0) {
        continue;
      }
      const queue = [start];
      visited[start] = 1;
      let minX = width;
      let maxX = -1;
      let minY = height;
      let maxY = -1;
      let count = 0;
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const point = queue[cursor];
        const x = point % width;
        const y = Math.floor(point / width);
        count += 1;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) {
              continue;
            }
            const nextX = x + dx;
            const nextY = y + dy;
            if (
              nextX < 0 ||
              nextX >= width ||
              nextY < 0 ||
              nextY >= height
            ) {
              continue;
            }
            const next = nextY * width + nextX;
            if (mask[next] !== 0 && visited[next] === 0) {
              visited[next] = 1;
              queue.push(next);
            }
          }
        }
      }
      const blockWidth = maxX - minX + 1;
      const blockHeight = maxY - minY + 1;
      if (
        count >= 7 &&
        blockWidth >= 2 &&
        blockHeight >= 3 &&
        blockWidth <= column.width * 0.32 &&
        blockHeight <= column.width * 0.3
      ) {
        blocks.push({ column: columnIndex, top: startY + minY });
      }
    }
  }
  return blocks.sort((a, b) => a.top - b.top);
}

function detectDesktopTopSlots(
  buffer: PixelBuffer,
  top: number,
  height: number,
  cardWidth: number,
  expectedColumns: readonly ColumnBox[],
): { columns: ColumnBox[]; occupied: boolean[] } | null {
  const startY = Math.max(0, Math.round(top + height * 0.15));
  const endY = Math.min(buffer.height, Math.round(top + height * 0.75));
  const profile = new Uint16Array(buffer.width);
  let samples = 0;
  for (let y = startY; y < endY; y += 3) {
    samples += 1;
    for (let x = 0; x < buffer.width; x += 1) {
      const index = (y * buffer.width + x) * 4;
      const [r, g, b] = pixelAt(buffer.pixels, index);
      const average = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const occupied = buffer.greenBackground
        ? !isBackground(r, g, b, buffer.background, buffer.greenBackground)
        : average >= 190 && chroma <= 60;
      if (occupied) {
        profile[x] += 1;
      }
    }
  }
  if (samples === 0) {
    return null;
  }
  const threshold = Math.max(
    2,
    Math.floor(samples * (buffer.greenBackground ? 0.58 : 0.42)),
  );
  const runs: Array<{ left: number; right: number }> = [];
  let runStart = -1;
  for (let x = 0; x <= buffer.width; x += 1) {
    const active = x < buffer.width && profile[x] >= threshold;
    if (active && runStart < 0) {
      runStart = x;
    } else if (!active && runStart >= 0) {
      if (x - runStart >= cardWidth * 0.3) {
        runs.push({ left: runStart, right: x });
      }
      runStart = -1;
    }
  }
  if (runs.length === 0) {
    return null;
  }
  const columns = expectedColumns.map((column) => ({
    ...column,
    score: 0,
  }));
  const occupied = expectedColumns.map(() => false);
  runs.forEach((run) => {
    let bestSlot = -1;
    let bestOverlap = 0;
    expectedColumns.forEach((column, slot) => {
      const overlap =
        Math.min(run.right, column.right) - Math.max(run.left, column.left);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestSlot = slot;
      }
    });
    if (bestSlot >= 0 && bestOverlap >= cardWidth * 0.25) {
      const column = columns[bestSlot];
      column.score = 1;
      column.left = clamp(
        run.left,
        expectedColumns[bestSlot].left - cardWidth * 0.3,
        expectedColumns[bestSlot].left + cardWidth * 0.3,
      );
      column.right = column.left + column.width;
      occupied[bestSlot] = true;
    }
  });
  return occupied.some(Boolean) ? { columns, occupied } : null;
}

function inferTableauTopFromRankBlocks(
  buffer: PixelBuffer,
  blocks: RankCornerBlock[],
  columns: ColumnBox[],
  cardWidth: number,
): number | null {
  const visibleColumns = columns.filter((column) => column.score > 0).length;
  if (visibleColumns < 3) {
    return null;
  }
  const requiredDense = Math.min(6, visibleColumns);
  let best: { top: number; columns: number } | null = null;
  const clusters: Array<{ top: number; columns: number }> = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const start = blocks[index].top;
    const seen = new Set<number>();
    for (let cursor = index; cursor < blocks.length; cursor += 1) {
      const block = blocks[cursor];
      if (block.top > start + cardWidth * 0.32) {
        break;
      }
      seen.add(block.column);
    }
    if (
      seen.size >= 4 &&
      denseColumnCount(
        buffer,
        columns,
        Math.round(start + cardWidth * 0.35),
      ) >= requiredDense &&
      (!best || start < best.top)
    ) {
      best = { top: start, columns: seen.size };
    }
    if (seen.size >= 3) {
      clusters.push({ top: start, columns: seen.size });
    }
  }
  return best ? Math.max(0, best.top - cardWidth * 0.04) : null;
}

export function estimateStackStepFromRankBlockTops(
  blockTops: Array<number | RankCornerBlock>,
  cardWidth: number,
  imageHeight: number,
): number | null {
  if (blockTops.length < 3) {
    return null;
  }
  const profile = new Uint16Array(imageHeight + 1);
  for (const block of blockTops) {
    const top = typeof block === "number" ? block : block.top;
    if (top >= 0 && top < profile.length) {
      profile[top] += 1;
    }
  }
  const minimumStep = Math.max(8, Math.ceil(cardWidth * 0.18));
  const maximumStep = Math.max(minimumStep, Math.floor(cardWidth * 0.65));
  const scores = new Map<number, number>();
  for (let step = minimumStep; step <= maximumStep; step += 1) {
    let score = 0;
    for (let y = 0; y < profile.length - step; y += 1) {
      score += profile[y] * profile[y + step];
    }
    scores.set(step, score);
  }
  const ranked = [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1]);
  const strongest = ranked[0];
  if (!strongest) {
    return null;
  }

  for (let divisor = 2; divisor <= 4; divisor += 1) {
    const fundamental = Math.round(strongest[0] / divisor);
    const fundamentalScore = scores.get(fundamental) ?? 0;
    if (
      fundamental >= minimumStep &&
      Math.abs(strongest[0] - fundamental * divisor) <= 1 &&
      fundamentalScore >= strongest[1] * 0.55
    ) {
      return fundamental;
    }
  }
  return strongest[0];
}

export function countRankRowsFromBlocks(
  blocks: Array<number | RankCornerBlock>,
  columnCount: number,
  stackStep: number,
): number[] {
  const normalized = blocks
    .map((block) =>
      typeof block === "number"
        ? { column: 0, top: block }
        : block,
    )
    .filter(
      (block) =>
        block.column >= 0 &&
        block.column < columnCount &&
        stackStep > 0,
    );
  const rowsByColumn = Array.from({ length: columnCount }, () => new Set<number>());
  const firstTopByColumn = new Map<number, number>();
  for (const block of normalized) {
    if (!firstTopByColumn.has(block.column)) {
      firstTopByColumn.set(block.column, block.top);
    }
  }
  for (const block of normalized) {
    const firstTop = firstTopByColumn.get(block.column);
    if (firstTop === undefined) {
      continue;
    }
    const row = Math.round((block.top - firstTop) / stackStep);
    if (row >= 0 && row < 14) {
      rowsByColumn[block.column].add(row);
    }
  }
  return rowsByColumn.map((rows) => rows.size);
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

  if (sortedRuns.length === 1) {
    const run = sortedRuns[0];
    const cardWidth = run.width;
    const centeredLeft = (imageWidth - cardWidth) / 2;
    const pitchCandidates = [1.04, 1.1, 1.22, 1.32, 1.42, 1.55, 1.7]
      .map((factor) => cardWidth * factor);
    let pitch = pitchCandidates[0];
    let bestResidual = Number.POSITIVE_INFINITY;
    for (const candidate of pitchCandidates) {
      const slot = clamp(
        Math.round((run.left - centeredLeft) / candidate + 3.5),
        0,
        TABLEAU_COLUMN_COUNT - 1,
      );
      const residual = Math.abs(
        centeredLeft + (slot - 3.5) * candidate - run.left,
      );
      if (residual < bestResidual) {
        bestResidual = residual;
        pitch = candidate;
      }
    }
    const occupiedSlot = clamp(
      Math.round((run.left - centeredLeft) / pitch + 3.5),
      0,
      TABLEAU_COLUMN_COUNT - 1,
    );
    return Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, slot) => {
      if (slot === occupiedSlot) {
        return { ...run };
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

  const plausibleWidthRuns = sortedRuns.filter(
    (run) =>
      run.width >= imageWidth * 0.03 &&
      run.width <= imageWidth * 0.16,
  );
  const widthBasis = plausibleWidthRuns.length > 0 ? plausibleWidthRuns : sortedRuns;
  const widthClusters = widthBasis
    .map((seedRun) => {
      const matchingRuns = widthBasis.filter(
        (run) =>
          run.width >= seedRun.width * 0.92 &&
          run.width <= seedRun.width * 1.08,
      );
      return {
        width: median(matchingRuns.map((run) => run.width)),
        count: matchingRuns.length,
        score: matchingRuns.reduce((sum, run) => sum + run.score, 0),
      };
    })
    .sort((a, b) => b.count - a.count || b.score - a.score);
  const selectedWidth = widthClusters[0]?.width;
  const usableWidths = [...new Set(
    widthBasis
      .filter(
        (run) =>
          selectedWidth !== undefined &&
          run.width >= selectedWidth * 0.92 &&
          run.width <= selectedWidth * 1.08,
      )
      .map((run) => run.width),
  )]
    .filter((width) => width >= imageWidth * 0.02 && width <= imageWidth * 0.18)
    .sort((a, b) => a - b);
  if (usableWidths.length === 0) {
    throw new Error(
      "The tableau columns could not be aligned to an eight-column grid. Make sure the full game board is visible.",
    );
  }

  interface LatticeFit {
    cardWidth: number;
    pitch: number;
    baseLeft: number;
    occupiedSlots: number[];
    coverage: number;
    boundaryMatches: number;
    explainedRuns: number;
    score: number;
  }

  const bestFit = usableWidths.reduce<LatticeFit | null>((best, cardWidth) => {
    const minimumPitch = cardWidth * 1.025;
    const maximumPitch = cardWidth * 1.75;
    const latticeRuns = [...sortedRuns]
      .filter(
        (run) =>
          run.width >= cardWidth * 0.25 &&
          run.width <= cardWidth * TABLEAU_COLUMN_COUNT,
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, 16)
      .sort((a, b) => a.left - b.left);
    const pitchCandidates = new Map<number, number>();
    const addPitchCandidate = (pitch: number, support = 1): void => {
      if (pitch < minimumPitch || pitch > maximumPitch) {
        return;
      }
      const key = Math.round(pitch * 10);
      pitchCandidates.set(key, (pitchCandidates.get(key) ?? 0) + support);
    };
    for (const factor of [1.04, 1.07, 1.1, 1.15, 1.22, 1.32, 1.42, 1.55, 1.7]) {
      addPitchCandidate(cardWidth * factor, 2);
    }
    for (let first = 0; first < latticeRuns.length; first += 1) {
      for (let second = first + 1; second < latticeRuns.length; second += 1) {
        for (const firstEdge of [latticeRuns[first].left, latticeRuns[first].right]) {
          for (const secondEdge of [latticeRuns[second].left, latticeRuns[second].right]) {
            const gap = Math.abs(secondEdge - firstEdge);
            for (let slotsApart = 1; slotsApart < TABLEAU_COLUMN_COUNT; slotsApart += 1) {
              addPitchCandidate(gap / slotsApart);
            }
          }
        }
      }
    }
    for (const run of latticeRuns) {
      for (let columns = 2; columns <= TABLEAU_COLUMN_COUNT; columns += 1) {
        addPitchCandidate((run.width - cardWidth) / (columns - 1));
      }
    }

    const refinedPitchCandidates = [...pitchCandidates.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 48)
      .map(([key]) => key / 10);
    for (const pitch of refinedPitchCandidates) {
      const baseCandidates = new Set<number>([(imageWidth - cardWidth) / 2]);
      for (const run of latticeRuns) {
        for (let slot = 0; slot < TABLEAU_COLUMN_COUNT; slot += 1) {
          baseCandidates.add(run.left - slot * pitch);
          baseCandidates.add(run.right - cardWidth - slot * pitch);
        }
      }

      for (const baseLeft of baseCandidates) {
        if (
          baseLeft < -cardWidth * 0.3 ||
          baseLeft > imageWidth - cardWidth * 0.7
        ) {
          continue;
        }
        const expected = Array.from(
          { length: TABLEAU_COLUMN_COUNT },
          (_, slot) => ({
            left: baseLeft + slot * pitch,
            right: baseLeft + slot * pitch + cardWidth,
          }),
        );
        const singleRunSlots = new Map<ColumnBox, number>();
        for (const run of sortedRuns) {
          if (run.width > cardWidth * 1.2) {
            continue;
          }
          const runCenter = (run.left + run.right) / 2;
          let nearestSlot = 0;
          let nearestDistance = Number.POSITIVE_INFINITY;
          expected.forEach((column, slot) => {
            const distance = Math.abs(
              (column.left + column.right) / 2 - runCenter,
            );
            if (distance < nearestDistance) {
              nearestDistance = distance;
              nearestSlot = slot;
            }
          });
          singleRunSlots.set(run, nearestSlot);
        }
        const alignmentTolerance = Math.max(4, cardWidth * 0.2);
        let coverage = 0;
        let boundaryMatches = 0;
        const occupiedSlots: number[] = [];

        expected.forEach((column, slotIndex) => {
          let bestCoverage = 0;
          for (const run of sortedRuns) {
            const assignedSingleSlot = singleRunSlots.get(run);
            if (
              assignedSingleSlot !== undefined &&
              assignedSingleSlot !== slotIndex
            ) {
              continue;
            }
            const overlap = Math.max(
              0,
              Math.min(column.right, run.right) - Math.max(column.left, run.left),
            );
            bestCoverage += overlap / cardWidth;
          }
          bestCoverage = Math.min(1, bestCoverage);
          coverage += bestCoverage;
          if (bestCoverage >= 0.25) {
            occupiedSlots.push(slotIndex);
          }
          for (const edge of [column.left, column.right]) {
            if (
              sortedRuns.some(
                (run) =>
                  Math.abs(run.left - edge) <= alignmentTolerance ||
                  Math.abs(run.right - edge) <= alignmentTolerance,
              )
            ) {
              boundaryMatches += 1;
            }
          }
        });

        if (occupiedSlots.length === 0) {
          continue;
        }

        let explainedRuns = 0;
        for (const run of sortedRuns) {
          let explainedWidth = 0;
          for (const slot of expected) {
            explainedWidth += Math.max(
              0,
              Math.min(slot.right, run.right) - Math.max(slot.left, run.left),
            );
          }
          if (run.width > 0) {
            explainedRuns += Math.min(1, explainedWidth / run.width);
          }
        }

        const centerBias =
          sortedRuns.length === 1
            ? Math.abs(baseLeft - (imageWidth - cardWidth) / 2) * 4
            : 0;
        const score =
          occupiedSlots.length * 1_000_000 +
          Math.round(coverage * 100) * 1_000 +
          boundaryMatches * 1_000 +
          Math.round(explainedRuns * 1_000) -
          centerBias;
        if (!best || score > best.score) {
          best = {
            cardWidth,
            pitch,
            baseLeft,
            occupiedSlots,
            coverage,
            boundaryMatches,
            explainedRuns,
            score,
          };
        }
      }
    }
    return best;
  }, null);

  if (!bestFit) {
    throw new Error(
      "The tableau columns could not be aligned to an eight-column grid. Make sure the full game board is visible.",
    );
  }
  const fittedBySlot = new Map<number, ColumnBox>();
  const latticeAnchors: Array<{ slot: number; left: number }> = [];
  for (const slot of bestFit.occupiedSlots) {
    const expectedLeft = bestFit.baseLeft + slot * bestFit.pitch;
    const expectedRight = expectedLeft + bestFit.cardWidth;
    let sourceRun: ColumnBox | null = null;
    let bestCoverage = 0;
    for (const run of sortedRuns) {
      const overlap = Math.max(
        0,
        Math.min(expectedRight, run.right) - Math.max(expectedLeft, run.left),
      );
      bestCoverage += overlap;
      if (overlap > 0 && (!sourceRun || run.score > sourceRun.score)) {
        sourceRun = run;
      }
    }
    bestCoverage = Math.min(1, bestCoverage / bestFit.cardWidth);
    if (!sourceRun) {
      continue;
    }
    const singleColumnRun =
      sourceRun.width <= bestFit.cardWidth * 1.3 &&
      Math.abs(sourceRun.left - expectedLeft) <= bestFit.cardWidth * 0.25;
    const left = singleColumnRun ? sourceRun.left : expectedLeft;
    const width = singleColumnRun ? sourceRun.width : bestFit.cardWidth;
    if (singleColumnRun) {
      latticeAnchors.push({ slot, left: sourceRun.left });
    }
    fittedBySlot.set(slot, {
      left,
      right: left + width,
      width,
      score: Math.max(
        1,
        Math.round(sourceRun.score * (width / Math.max(1, sourceRun.width)) * Math.min(1, bestCoverage)),
      ),
    });
  }

  if (latticeAnchors.length >= 2) {
    const meanSlot =
      latticeAnchors.reduce((sum, anchor) => sum + anchor.slot, 0) /
      latticeAnchors.length;
    const meanLeft =
      latticeAnchors.reduce((sum, anchor) => sum + anchor.left, 0) /
      latticeAnchors.length;
    const numerator = latticeAnchors.reduce(
      (sum, anchor) =>
        sum + (anchor.slot - meanSlot) * (anchor.left - meanLeft),
      0,
    );
    const denominator = latticeAnchors.reduce(
      (sum, anchor) => sum + (anchor.slot - meanSlot) ** 2,
      0,
    );
    if (denominator > 0) {
      const pitch = numerator / denominator;
      const baseLeft = meanLeft - pitch * meanSlot;
      const residual = Math.max(
        ...latticeAnchors.map((anchor) =>
          Math.abs(baseLeft + pitch * anchor.slot - anchor.left),
        ),
      );
      if (
        pitch >= bestFit.cardWidth * 1.025 &&
        pitch <= bestFit.cardWidth * 1.75 &&
        residual <= bestFit.cardWidth * 0.18
      ) {
        bestFit.pitch = pitch;
        bestFit.baseLeft = baseLeft;
      }
    }
  }

  const inferredLeftForSlot = (slot: number): number => {
    const anchors = latticeAnchors
      .filter((anchor) => anchor.slot !== slot)
      .sort((a, b) => a.slot - b.slot);
    const lower = anchors.filter((anchor) => anchor.slot < slot).at(-1);
    const upper = anchors.find((anchor) => anchor.slot > slot);
    if (lower && upper) {
      const ratio = (slot - lower.slot) / (upper.slot - lower.slot);
      return lower.left + (upper.left - lower.left) * ratio;
    }
    if (anchors.length >= 2) {
      const first = lower ? anchors[anchors.length - 2] : anchors[0];
      const second = lower ? anchors[anchors.length - 1] : anchors[1];
      const slope = (second.left - first.left) / (second.slot - first.slot);
      return (lower?.left ?? upper?.left ?? bestFit.baseLeft) +
        slope * (slot - (lower?.slot ?? upper?.slot ?? 0));
    }
    return bestFit.baseLeft + slot * bestFit.pitch;
  };

  return Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, slot) => {
    const observedColumn = fittedBySlot.get(slot);
    if (observedColumn) {
      return observedColumn;
    }
    const left = inferredLeftForSlot(slot);
    return {
      left,
      right: left + bestFit.cardWidth,
      width: bestFit.cardWidth,
      score: 0,
    };
  });
}

function columnActivityProfile(
  buffer: PixelBuffer,
  startRatio = 0.08,
  endRatio = 0.92,
): Uint32Array {
  const startY = Math.floor(buffer.height * startRatio);
  const endY = Math.floor(buffer.height * endRatio);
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
  return columnPixels;
}

function detectColumnRuns(
  buffer: PixelBuffer,
  startRatio = 0.08,
  endRatio = 0.92,
): ColumnBox[] {
  const startY = Math.floor(buffer.height * startRatio);
  const endY = Math.floor(buffer.height * endRatio);
  const columnPixels = columnActivityProfile(buffer, startRatio, endRatio);
  const nonzeroActivity = Array.from(columnPixels).filter((count) => count > 0);
  const minimumCount = Math.max(
    8,
    Math.floor(((endY - startY) / 2) * 0.1),
    Math.floor(median(nonzeroActivity) * 0.8),
  );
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

  return runs;
}

function detectColumns(buffer: PixelBuffer): ColumnBox[] {
  const runs = detectColumnRuns(buffer);
  return inferTableauColumnGrid(runs, buffer.width);
}

function applyProfileColumnLayout(
  buffer: PixelBuffer,
  genericColumns: ColumnBox[],
  profile: ImageSourceProfile,
): ColumnBox[] {
  const observed = genericColumns
    .filter((column) => column.score > 0)
    .map((column) => ({
      left: column.left,
      width: column.width,
      column,
    }));
  if (observed.length < 2) {
    return genericColumns;
  }

  const profileColumns = profileColumnLattice(
    profile,
    buffer.width,
    observed,
  );
  if (!profileColumns) {
    return genericColumns;
  }

  const matchedColumns = profileColumns.filter((column) => column.score > 0);
  if (matchedColumns.length < Math.max(2, observed.length - 1)) {
    return genericColumns;
  }

  return profileColumns.map((column) => {
    if (column.score === 0) {
      return {
        left: column.left,
        right: column.left + column.width,
        width: column.width,
        score: 0,
      };
    }
    const detected = observed
      .map((candidate) => ({
        column: candidate.column,
        distance: Math.abs(candidate.left - column.left),
      }))
      .sort((left, right) => left.distance - right.distance)[0];
    if (
      detected &&
      detected.distance <= column.width * 0.55 &&
      detected.column
    ) {
      return { ...detected.column };
    }
    return {
      left: column.left,
      right: column.left + column.width,
      width: column.width,
      score: column.score > 0 ? 1 : 0,
    };
  });
}

/**
 * Find the first sustained card-face band in each predicted column. This
 * separates the tableau from empty/occupied cells above it and produces a
 * direct top-edge anchor that is more stable than a small rank glyph.
 */
function detectAlignedCardFaceTops(
  buffer: PixelBuffer,
  columns: readonly ColumnBox[],
  priorTop: number,
  cardWidth: number,
  cardHeight: number,
): Array<number | null> {
  const searchStart = Math.max(
    0,
    Math.round(priorTop - cardHeight * 1.22),
  );
  const searchEnd = Math.min(
    buffer.height - 2,
    Math.round(priorTop + cardHeight * 1.22),
  );
  const lookBehind = Math.max(3, Math.round(cardWidth * 0.12));
  const lookAhead = Math.max(6, Math.round(cardWidth * 0.32));
  const threshold = buffer.greenBackground ? 0.52 : 0.46;

  return columns.map((column) => {
    let best: { top: number; contrast: number } | null = null;
    for (let y = searchStart; y <= searchEnd; y += 1) {
      let ahead = 0;
      let aheadSamples = 0;
      for (let offset = 0; offset <= lookAhead; offset += 2) {
        aheadSamples += 1;
        if (cardFaceDensityAt(buffer, column, y + offset) >= threshold) {
          ahead += 1;
        }
      }
      if (ahead < aheadSamples * 0.72) {
        continue;
      }
      let behind = 0;
      let behindSamples = 0;
      for (let offset = 1; offset <= lookBehind; offset += 1) {
        behindSamples += 1;
        if (cardFaceDensityAt(buffer, column, y - offset) >= threshold) {
          behind += 1;
        }
      }
      const beforeDensity =
        behindSamples === 0 ? 0 : behind / behindSamples;
      if (beforeDensity > 0.45) {
        continue;
      }
      const contrast =
        (ahead / aheadSamples - beforeDensity) *
        (1 - Math.abs(y - priorTop) / (cardHeight * 1.5));
      if (!best || contrast > best.contrast) {
        best = { top: y, contrast };
      }
    }
    return best?.top ?? null;
  });
}

/**
 * Decode rank-row positions from the row-wise ink profile in the rank corner.
 * Unlike connected components, this remains stable when a card theme joins a
 * glyph to a border or adjacent shadow.
 */
function detectRankRowTopsFromInk(
  buffer: PixelBuffer,
  columns: readonly ColumnBox[],
  faceTops: ReadonlyArray<number | null>,
  cardWidth: number,
  cardHeight: number,
): number[][] {
  return columns.map((column, columnIndex) => {
    const faceTop = faceTops[columnIndex];
    if (faceTop === null) {
      return [];
    }
    const xStart = Math.round(column.left + column.width * 0.03);
    const xEnd = Math.round(column.left + column.width * 0.5);
    const sampleYStart = Math.round(faceTop + cardWidth * 0.28);
    const sampleYEnd = Math.round(faceTop + cardWidth * 0.72);
    const faceLuminances: number[] = [];
    for (let y = sampleYStart; y < sampleYEnd; y += 2) {
      for (let x = xStart; x < xEnd; x += 2) {
        const index = (y * buffer.width + x) * 4;
        const [r, g, b] = pixelAt(buffer.pixels, index);
        faceLuminances.push((r + g + b) / 3);
      }
    }
    const faceLuminance = median(faceLuminances);
    const lightFace = faceLuminance >= 125;
    const startY = Math.max(0, Math.round(faceTop - cardWidth * 0.06));
    const endY = Math.min(
      buffer.height - 1,
      Math.round(faceTop + cardHeight + 12 * cardWidth * 0.55),
    );
    const inkCounts = new Uint16Array(endY - startY + 1);
    for (let y = startY; y <= endY; y += 1) {
      let ink = 0;
      for (let x = xStart; x < xEnd; x += 1) {
        const index = (y * buffer.width + x) * 4;
        const [r, g, b] = pixelAt(buffer.pixels, index);
        const luminance = (r + g + b) / 3;
        const red = r > 84 && r - g > 16 && r - b > 14;
        const blue = b > 82 && b - r > 16 && b - g > 12;
        const inkPixel = lightFace
          ? luminance < faceLuminance - 35 || red || blue
          : luminance > faceLuminance + 42 || red || blue;
        if (inkPixel) {
          ink += 1;
        }
      }
      inkCounts[y - startY] = ink;
    }

    const threshold = Math.max(3, Math.round((xEnd - xStart) * 0.08));
    const rows: number[] = [];
    let activeStart = -1;
    let lastActive = -1;
    const flush = (): void => {
      if (activeStart < 0) {
        return;
      }
      const height = lastActive - activeStart + 1;
      if (height >= 4 && height <= cardWidth * 0.72) {
        rows.push(startY + activeStart);
      }
      activeStart = -1;
      lastActive = -1;
    };
    for (let offset = 0; offset < inkCounts.length; offset += 1) {
      if (inkCounts[offset] >= threshold) {
        if (activeStart < 0) {
          activeStart = offset;
        } else if (offset - lastActive > 3) {
          flush();
          activeStart = offset;
        }
        lastActive = offset;
      } else if (activeStart >= 0 && offset - lastActive > 3) {
        flush();
      }
    }
    flush();
    return rows;
  });
}

/**
 * Register the normalized app profile against card evidence in the actual
 * image. The profile remains the prior for empty columns, while visible card
 * runs refine translation, pitch, tableau top, and stack spacing for resized
 * windows, fixed window chrome, and browser zoom.
 */
function localizeProfileTableau(
  buffer: PixelBuffer,
  profile: ImageSourceProfile,
): LocalizedProfileTableau | null {
  const layout = profile.layout;
  if (!layout) {
    return null;
  }
  const prior: LayoutPrior = {
    imageWidth: buffer.width,
    cardWidth: buffer.width * layout.cardWidthRatio,
    columnPitch: buffer.width * layout.columnPitchRatio,
    baseLeft: buffer.width * layout.columnStartRatio,
    tableauTop: buffer.height * layout.tableauTopRatio,
    cardHeight:
      buffer.width * layout.cardWidthRatio * layout.cardAspectRatio,
    stackStep:
      buffer.width * layout.cardWidthRatio * layout.stackStepRatio,
  };

  const searchStart = Math.max(
    0,
    (prior.tableauTop - prior.cardWidth * 0.55) / buffer.height,
  );
  let runs: ColumnBox[] = [];
  try {
    runs = detectColumnRuns(buffer, searchStart, 0.94);
  } catch {
    runs = [];
  }
  const observedBySlot = new Map<number, ObservedColumnAnchor>();
  for (const run of runs) {
    if (
      run.width < prior.cardWidth * 0.5 ||
      run.width > prior.cardWidth * 1.45
    ) {
      continue;
    }
    const center = run.left + run.width / 2;
    const slot = Math.round(
      (center - (prior.baseLeft + prior.cardWidth / 2)) / prior.columnPitch,
    );
    if (slot < 0 || slot >= TABLEAU_COLUMN_COUNT) {
      continue;
    }
    const expectedCenter =
      prior.baseLeft + slot * prior.columnPitch + prior.cardWidth / 2;
    const distance = Math.abs(center - expectedCenter);
    if (distance > prior.columnPitch * 0.48) {
      continue;
    }
    const confidence = clamp(
      1 - distance / (prior.columnPitch * 0.48),
      0.25,
      0.98,
    );
    const anchor: ObservedColumnAnchor = {
      slot,
      left: run.left,
      width: run.width,
      weight: Math.max(1, run.score),
      confidence,
    };
    const previous = observedBySlot.get(slot);
    if (
      !previous ||
      anchor.weight * anchor.confidence >
        previous.weight * previous.confidence
    ) {
      observedBySlot.set(slot, anchor);
    }
  }

  const registered = registerProfileColumns(
    prior,
    [...observedBySlot.values()],
  );
  const cardWidth =
    registered.columns
      .map((column) => column.width)
      .sort((left, right) => left - right)
      .at(Math.floor(TABLEAU_COLUMN_COUNT / 2)) ?? prior.cardWidth;
  const cardHeight = cardWidth * layout.cardAspectRatio;
  const columnFaceEvidence = registered.columns.map((column) =>
    Math.max(
      ...([0.25, 0.45, 0.65].map((fraction) =>
        cardFaceDensityAt(
          buffer,
          column,
          Math.round(prior.tableauTop + cardHeight * fraction),
        ),
      )),
    ),
  );
  const columns = applyProfileColumnFaceEvidence(
    registered.columns,
    columnFaceEvidence,
    0.35,
  );
  const faceTopsByColumn = detectAlignedCardFaceTops(
    buffer,
    columns,
    prior.tableauTop,
    cardWidth,
    cardHeight,
  );
  const blocks = rankCornerBlockTops(
    buffer,
    columns,
    Math.max(0, prior.tableauTop - cardHeight * 1.12),
  );
  const inkPositionsByColumn = detectRankRowTopsFromInk(
    buffer,
    columns,
    faceTopsByColumn,
    cardWidth,
    cardHeight,
  );
  const positionsByColumn = Array.from(
    { length: TABLEAU_COLUMN_COUNT },
    (_, column) => {
      const inkPositions = inkPositionsByColumn[column];
      if (inkPositions.length >= 2) {
        return [...inkPositions].sort((left, right) => left - right);
      }
      return blocks
        .filter((block) => block.column === column)
        .map((block) => block.top)
        .sort((left, right) => left - right);
    },
  );
  const firstBlockTopsByColumn = positionsByColumn.map(
    (positions) => positions[0] ?? null,
  );
  const registrationTopsByColumn = firstBlockTopsByColumn.map(
    (top, column) => {
      const faceTop = faceTopsByColumn[column];
      return faceTop === null ? top : faceTop + cardWidth * 0.055;
    },
  );
  const topFit = registerTableauTop(
    registrationTopsByColumn,
    prior.tableauTop,
    cardWidth,
    cardHeight,
  );
  const pairwiseStackFit = estimateStackStepFromColumnPositions(
    positionsByColumn,
    cardWidth,
    cardWidth * layout.stackStepRatio,
  );
  const alignedStackFit = estimateStackStepFromAlignedRows(
    positionsByColumn,
    faceTopsByColumn,
    cardWidth,
    cardWidth * layout.stackStepRatio,
  );
  const observedStackFit =
    profile.orientation === "desktop" &&
    alignedStackFit.evidenceCount >= 4 &&
    alignedStackFit.confidence >= pairwiseStackFit.confidence
      ? alignedStackFit
      : pairwiseStackFit;
  const priorStackStep = cardWidth * layout.stackStepRatio;
  // Microsoft windows preserve the card aspect ratio even when they are
  // resized. A row-spacing estimate outside a small band around the
  // width-normalized profile prior is usually a multiple caused by a missed
  // or merged illustrated rank row, so retain the prior for count recovery.
  const stackFit =
    !isStackStepConsistentWithProfile(
      observedStackFit.step,
      cardWidth,
      layout.stackStepRatio,
    )
      ? {
          step: priorStackStep,
          evidenceCount: observedStackFit.evidenceCount,
          residual: observedStackFit.residual,
          usedPrior: true,
          confidence: Math.max(0.45, observedStackFit.confidence * 0.72),
        }
      : observedStackFit;
  const notes = [
    `Profile prior: ${profile.id}; ${registered.inlierCount} column anchors, ${topFit.supportingColumns} tableau-top anchors, ${stackFit.evidenceCount} stack-spacing observations.`,
    `First rank tops by column: ${firstBlockTopsByColumn
      .map((top, column) =>
        top === null ? `${column + 1}:--` : `${column + 1}:${Math.round(top)}`,
      )
      .join(" ")}.`,
    `Card-face tops by column: ${faceTopsByColumn
      .map((top, column) =>
        top === null ? `${column + 1}:--` : `${column + 1}:${Math.round(top)}`,
      )
      .join(" ")}.`,
    `Ink-row tops by column: ${inkPositionsByColumn
      .map((positions, column) =>
        `${column + 1}:${positions
          .slice(0, 8)
          .map((top) => Math.round(top))
          .join(",")}`,
      )
      .join(" ")}.`,
    `Registered tableau top ${Math.round(topFit.top)}, stack step ${Math.round(stackFit.step)}.`,
  ];
  if (registered.usedPrior) {
    notes.push("Column registration retained the profile prior.");
  }
  if (topFit.usedPrior) {
    notes.push("Tableau-top registration retained the profile prior.");
  }
  if (stackFit.usedPrior) {
    notes.push("Stack-spacing registration retained the profile prior.");
    if (observedStackFit.step !== stackFit.step) {
      notes.push(
        `Observed stack step ${Math.round(observedStackFit.step)} was outside the profile-scaled band; using ${Math.round(stackFit.step)}.`,
      );
    }
  }
  if (
    registered.inlierCount < 2 &&
    topFit.supportingColumns < 2 &&
    stackFit.evidenceCount < 2
  ) {
    return null;
  }

  return {
    columns,
    cardWidth,
    tableauTop: topFit.top,
    stackStep: stackFit.step,
    cardHeight,
    columnAnchors: registered.anchors,
    rankAnchors: blocks
      .filter((block) =>
        firstBlockTopsByColumn.includes(block.top),
      )
      .map((block) => ({ column: block.column, top: block.top })),
    columnConfidence: registered.confidence,
    topConfidence: topFit.confidence,
    stackConfidence: stackFit.confidence,
    usedProfilePrior:
      registered.usedPrior || topFit.usedPrior || stackFit.usedPrior,
    notes,
  };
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
  // Illustrated and low-contrast card themes can have stretches of face
  // artwork that resemble the tabletop. Keep scanning through those shallow
  // false gaps, but stop at the first sustained run of true background.
  const gapTolerance = Math.max(10, Math.round(cardHeight * 0.34));
  const occupiedThreshold = buffer.greenBackground ? 0.2 : 0.28;
  const finalY = Math.floor(buffer.height * 0.95);
  for (let y = top; y < finalY; y += 1) {
    const density = cardDensityAt(buffer, column, y);
    if (
      y > top + cardHeight * 0.45 &&
      density < occupiedThreshold
    ) {
      lowRows += 1;
    } else {
      lowRows = 0;
      bottom = y;
    }
    if (lowRows >= gapTolerance) {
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

function detectBoardGeometry(
  buffer: PixelBuffer,
  sourceProfile: ImageSourceProfile = IMAGE_SOURCE_PROFILES.generic,
  hints?: BoardGeometryHints,
): BoardGeometry {
  const localized =
    !hints &&
    sourceProfile.layout &&
    sourceProfile.id.startsWith("microsoft-solitaire-")
      ? localizeProfileTableau(buffer, sourceProfile)
      : null;
  let genericColumns: ColumnBox[];
  if (hints) {
    genericColumns = hints.columns;
  } else {
    try {
      genericColumns = detectColumns(buffer);
    } catch (error) {
      if (!localized) {
        throw error;
      }
      genericColumns = localized.columns;
    }
  }
  const fallbackProfileColumns = hints
    ? genericColumns
    : applyProfileColumnLayout(buffer, genericColumns, sourceProfile);
  let columns = localized?.columns ?? fallbackProfileColumns;
  const candidates = hints
    ? [hints.tableauTop]
    : bandStartCandidates(buffer, columns);
  const layout = sourceProfile.layout;
  if (layout && !hints) {
    const profileTop = Math.round(buffer.height * layout.tableauTopRatio);
    if (
      profileTop >= 0 &&
      profileTop < buffer.height &&
      !candidates.some((candidate) => Math.abs(candidate - profileTop) <= 2)
    ) {
      candidates.push(profileTop);
    }
  }
  if (
    localized &&
    !candidates.some(
      (candidate) => Math.abs(candidate - localized.tableauTop) <= 1,
    )
  ) {
    candidates.push(localized.tableauTop);
  }
  const evidenceTop = hints
    ? hints.tableauTop
    : localized
      ? localized.tableauTop
    : inferTableauTopFromRankBlocks(
        buffer,
        rankCornerBlockTops(buffer, columns, 0),
        columns,
        columns.reduce(
          (sum, column) => sum + column.width,
          0,
        ) / columns.length,
      );
  const bandCandidates = localized !== null
    ? candidates
    : evidenceTop === null
    ? candidates
    : candidates.filter(
        (candidate) => Math.abs(candidate - evidenceTop) <= columns[0].width * 0.5,
      );
  if (evidenceTop !== null && bandCandidates.length === 0) {
    bandCandidates.push(evidenceTop);
  }
  const cardWidths = columns.map((column) => column.width).sort((a, b) => a - b);
  let cardWidth =
    hints?.cardWidth ??
    localized?.cardWidth ??
    cardWidths[Math.floor(cardWidths.length / 2)];
  const pitches = columns
    .slice(1)
    .map((column, index) => column.left - columns[index].left)
    .filter((pitch) => pitch > 0)
    .sort((a, b) => a - b);
  const columnPitch = pitches[Math.floor(pitches.length / 2)] ?? cardWidth * 1.42;
  const tightColumns = layout?.compactColumns ?? columnPitch / cardWidth < 1.25;
  const topCellLayout =
    layout?.topCellLayout ??
    (hints
      ? "above-tableau"
      : tightColumns && buffer.height > buffer.width * 1.4
      ? "ios-portrait-row"
      : tightColumns && buffer.height < buffer.width * 0.6
        ? "ios-landscape-columns"
        : "above-tableau");
  const iosPortrait = topCellLayout === "ios-portrait-row";
  const iosLandscape = topCellLayout === "ios-landscape-columns";
  const tightDesktop = tightColumns && !iosPortrait && !iosLandscape;
  const cardAspectRatio =
    layout?.cardAspectRatio ??
    (tightColumns ? IOS_CARD_ASPECT_RATIO : CARD_ASPECT_RATIO);
  const stackStepRatio =
    layout?.stackStepRatio ??
    (tightColumns ? IOS_STACK_STEP_RATIO : STACK_STEP_RATIO);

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

  if (hints) {
    const cardHeight = cardWidth * cardAspectRatio;
    const counts = hints.tableauCounts
      .slice(0, TABLEAU_COLUMN_COUNT)
      .map((count) => clamp(count, 0, 30));
    best = {
      top: hints.tableauTop,
      totalCards: counts.reduce((sum, count) => sum + count, 0),
      counts,
      columnBottoms: counts.map((count) =>
        count === 0
          ? 0
          : hints.tableauTop + cardHeight + (count - 1) * hints.stackStep,
      ),
      cardHeight,
      stackStep: hints.stackStep,
    };
  } else if (!localized) {
    for (const top of bandCandidates) {
      const measured = measureBoardAt(
        buffer,
        columns,
        top,
        cardWidth,
        cardAspectRatio,
        stackStepRatio,
      );
      const totalCards = measured.tableauCounts.reduce(
        (sum, count) => sum + count,
        0,
      );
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
  } else {
    const hypotheses =
      localized &&
      fallbackProfileColumns.some(
        (column, index) =>
          Math.abs(column.left - localized.columns[index].left) >
            localized.cardWidth * 0.12 ||
          Math.abs(
            column.width - localized.columns[index].width,
          ) > localized.cardWidth * 0.2,
      )
        ? [localized.columns, fallbackProfileColumns]
        : [columns];
    let selectedColumns = columns;
    let selectedCardWidth = cardWidth;
    for (const hypothesisColumns of hypotheses) {
      const hypothesisWidths = hypothesisColumns
        .map((column) => column.width)
        .sort((left, right) => left - right);
      const hypothesisCardWidth =
        hypothesisColumns === localized?.columns
          ? localized.cardWidth
          : hypothesisWidths[Math.floor(hypothesisWidths.length / 2)];
      const hypothesisStepRatio =
        hypothesisColumns === localized?.columns
          ? localized.stackStep / Math.max(1, hypothesisCardWidth)
          : stackStepRatio;
      const hypothesisCandidates = [
        ...new Set([
          ...candidates,
          ...bandStartCandidates(buffer, hypothesisColumns),
        ]),
      ];
      if (
        localized &&
        !hypothesisCandidates.some(
          (candidate) =>
            Math.abs(candidate - localized.tableauTop) <= 1,
        )
      ) {
        hypothesisCandidates.push(localized.tableauTop);
      }
      const profileTop = layout
        ? Math.round(buffer.height * layout.tableauTopRatio)
        : -1;
      if (
        profileTop >= 0 &&
        !hypothesisCandidates.some(
          (candidate) => Math.abs(candidate - profileTop) <= 1,
        )
      ) {
        hypothesisCandidates.push(profileTop);
      }
      for (const top of hypothesisCandidates) {
        const measured = measureBoardAt(
          buffer,
          hypothesisColumns,
          top,
          hypothesisCardWidth,
          cardAspectRatio,
          hypothesisStepRatio,
        );
        const totalCards = measured.tableauCounts.reduce(
          (sum, count) => sum + count,
          0,
        );
        const occupiedColumns = hypothesisColumns.filter(
          (column, index) =>
            column.score > 0 || measured.tableauCounts[index] > 0,
        ).length;
        const score =
          Math.min(totalCards, 52) -
          Math.abs(totalCards - 52) * 4 -
          Math.max(0, totalCards - 52) * 20 -
          Math.max(0, Math.max(...measured.tableauCounts) - 13) * 20 +
          occupiedColumns * 2 -
          (localized
            ? Math.abs(top - localized.tableauTop) * 0.35
            : 0);
        const bestScore = best
          ? Math.min(best.totalCards, 52) -
            Math.abs(best.totalCards - 52) * 4 -
            Math.max(0, best.totalCards - 52) * 20 -
            Math.max(0, Math.max(...best.counts) - 13) * 20 +
            columns.filter(
              (column, index) =>
                column.score > 0 || best!.counts[index] > 0,
            ).length *
              2 -
            (localized
              ? Math.abs(best.top - localized.tableauTop) * 0.35
              : 0)
          : Number.NEGATIVE_INFINITY;
        if (!best || score > bestScore) {
          best = {
            top,
            totalCards,
            counts: measured.tableauCounts,
            columnBottoms: measured.columnBottoms,
            cardHeight: measured.cardHeight,
            stackStep: measured.stackStep,
          };
          selectedColumns = hypothesisColumns;
          selectedCardWidth = hypothesisCardWidth;
        }
      }
    }
    columns = selectedColumns;
    cardWidth = selectedCardWidth;
  }

  if (!best || best.totalCards === 0) {
    throw new Error(
      "The tableau cards were found, but their vertical positions could not be read.",
    );
  }

  const blockTops = hints
    ? []
    : rankCornerBlockTops(
        buffer,
        columns,
        Math.max(0, best.top - cardWidth * 0.15),
      );
  const estimatedStackStep = hints
    ? null
    : localized
      ? null
    : estimateStackStepFromRankBlockTops(
        blockTops,
        cardWidth,
        buffer.height,
      );
  if (estimatedStackStep !== null) {
    const candidateSteps = new Set<number>();
    for (let multiple = 1; multiple <= 4; multiple += 1) {
      const center = Math.round(estimatedStackStep * multiple);
      for (const offset of [-1, 0, 1]) {
        const candidate = center + offset;
        if (
          candidate >= estimatedStackStep &&
          candidate <= cardWidth * 0.65
        ) {
          candidateSteps.add(candidate);
        }
      }
    }
    let bestEstimatedMeasure:
      | Pick<
          BoardGeometry,
          "tableauCounts" | "columnBottoms" | "cardHeight" | "stackStep"
        >
      | null = null;
    let bestEstimatedTotal = 0;
    let bestEstimatedDistance = Number.POSITIVE_INFINITY;
    for (const candidateStep of candidateSteps) {
      const measured = measureBoardAt(
        buffer,
        columns,
        best.top,
        cardWidth,
        cardAspectRatio,
        candidateStep / cardWidth,
      );
      const totalCards = measured.tableauCounts.reduce(
        (sum, count) => sum + count,
        0,
      );
      if (
        totalCards > 52 ||
        Math.max(...measured.tableauCounts) > 13
      ) {
        continue;
      }
      const distance = Math.abs(candidateStep - estimatedStackStep);
      if (
        distance < bestEstimatedDistance ||
        (distance === bestEstimatedDistance &&
          totalCards > bestEstimatedTotal)
      ) {
        bestEstimatedTotal = totalCards;
        bestEstimatedDistance = distance;
        bestEstimatedMeasure = measured;
      }
    }
    if (bestEstimatedMeasure) {
      best = {
        ...best,
        totalCards: bestEstimatedTotal,
        counts: bestEstimatedMeasure.tableauCounts,
        columnBottoms: bestEstimatedMeasure.columnBottoms,
        cardHeight: bestEstimatedMeasure.cardHeight,
        stackStep: bestEstimatedMeasure.stackStep,
      };
    }
  }

  let slotTop = iosPortrait
    ? best.top - cardWidth * 0.95
    : iosLandscape
      ? best.top + cardWidth * 0.08
      : sourceProfile.id === "solitaired"
        ? best.top - best.cardHeight - cardWidth * 0.34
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
      : sourceProfile.id === "solitaired"
        ? solitairedTopCellColumns(cardWidth)
        : tightDesktop
        ? columns.map((column) => ({ ...column }))
        : buildTopColumns(columns, cardWidth);
  const measureTopSlotScores = (slotBase: number): number[] =>
    topColumns.map((column, index) => {
    if (slotBase < 0) {
      return 0;
    }
    const insetX = Math.round(column.width * 0.16);
    const startX = Math.round(column.left + insetX);
    const endX = Math.round(column.right - insetX);
    const rowOffset = iosLandscape ? (index % FOUNDATION_COUNT) * slotStep : 0;
    const startY = Math.round(slotBase + rowOffset + slotHeight * 0.2);
    const endY = Math.round(slotBase + rowOffset + slotHeight * 0.8);
    let cardPixels = 0;
    let total = 0;
    for (let y = startY; y < endY; y += 3) {
      for (let x = startX; x < endX; x += 3) {
        const index = (y * buffer.width + x) * 4;
        const [r, g, b] = pixelAt(buffer.pixels, index);
        const average = (r + g + b) / 3;
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const red = r > 88 && r - g > 18 && r - b > 15;
        const cardFace =
          (average >= 165 && maximum - minimum <= 80) ||
          (average < 80 && maximum - minimum <= 60) ||
          red;
        total += 1;
        if (
          !isBackground(r, g, b, buffer.background, buffer.greenBackground) &&
          cardFace
        ) {
          cardPixels += 1;
        }
      }
    }
    return total > 0 ? cardPixels / total : 0;
  });
  const minimumTopFaceEvidence =
    layout?.foundationsFirst || iosPortrait || iosLandscape
      ? 0.6
      : buffer.greenBackground
        ? 0.28
        : 0.35;
  let topSlotScores = measureTopSlotScores(slotTop);
  let topSlotsOccupied = topSlotScores.map(
    (score) => score > minimumTopFaceEvidence,
  );
  if (topSlotsOccupied.some(Boolean)) {
    const faceTops = detectAlignedCardFaceTops(
      buffer,
      topColumns,
      slotTop,
      cardWidth,
      slotHeight,
    );
    const bases = faceTops
      .map((top, index) => {
        if (top === null) {
          return null;
        }
        const rowOffset = iosLandscape
          ? (index % FOUNDATION_COUNT) * slotStep
          : 0;
        const base = top - rowOffset;
        return Math.abs(base - slotTop) <= slotHeight * 0.55
          ? base
          : null;
      })
      .filter((base): base is number => base !== null);
    if (bases.length >= 2) {
      slotTop = median(bases);
      topSlotScores = measureTopSlotScores(slotTop);
      topSlotsOccupied = topSlotScores.map(
        (score) => score > minimumTopFaceEvidence,
      );
    }
  }
  const tableauCounts =
    hints?.tableauCounts.slice(0, TABLEAU_COLUMN_COUNT) ??
    reconcileEmptyTopCounts(best.counts, topSlotsOccupied);

  return {
    columns,
    topColumns,
    topSlotTop: slotTop,
    topSlotHeight: slotHeight,
    topSlotStep: slotStep,
    foundationsFirst:
      layout?.foundationsFirst ?? (iosPortrait || iosLandscape),
    compactColumns: tightColumns,
    foundationOrder:
      layout?.foundationOrder ??
      (buffer.greenBackground && !(iosPortrait || iosLandscape)
        ? [0, 1, 2, 3]
        : MICROSOFT_FOUNDATION_ORDER),
    greenBackground: buffer.greenBackground,
    tableauTop: best.top,
    cardWidth,
    cardHeight: best.cardHeight,
    stackStep: best.stackStep,
    tableauCounts,
    columnBottoms: best.columnBottoms,
    countEvidence: [],
    topSlotsOccupied,
    topSlotScores,
    diagnosticNotes: [],
    localization: localized ?? undefined,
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

export function trustedFoundationRank(
  guess: { rank: number | null; confidence: number } | null | undefined,
  minimumConfidence = 0.5,
): number | null {
  return guess?.rank !== null &&
    guess?.rank !== undefined &&
    guess.confidence >= minimumConfidence
    ? guess.rank
    : null;
}

export function isStackStepConsistentWithProfile(
  observedStep: number,
  cardWidth: number,
  stackStepRatio: number,
): boolean {
  const priorStep = cardWidth * stackStepRatio;
  return (
    Math.abs(observedStep - priorStep) <=
    Math.max(1.5, priorStep * 0.09)
  );
}

export function shouldAllowNeuralSuitOverride(
  rankTemplateConfident: boolean,
  templateSuitTopScore: number,
  templateRank: number | null,
  neuralRank: number | null,
  minimumTemplateScore = 0.9,
): boolean {
  return (
    !rankTemplateConfident ||
    templateSuitTopScore < minimumTemplateScore ||
    (neuralRank !== null &&
      templateRank !== null &&
      neuralRank === templateRank)
  );
}

export function solitairedTopCellColumns(cardWidth: number): ColumnBox[] {
  return Array.from({ length: TABLEAU_COLUMN_COUNT }, (_value, index) => {
    const left = cardWidth * 0.05 + index * cardWidth * 1.17;
    return {
      left,
      right: left + cardWidth,
      width: cardWidth,
      score: 0,
    };
  });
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

function exactRankFromOcr(text: string): number | null {
  let compact = text
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
  if (!compact) {
    return null;
  }
  if (["10", "1O", "I0", "IO"].includes(compact)) {
    return 9;
  }
  if (compact.length !== 1) {
    return null;
  }
  if (compact === "T") {
    compact = "10";
  }
  const label = normalizeRankText(compact);
  const rank = label === null ? -1 : rankIndex(label);
  return rank >= 0 ? rank : null;
}

function rankPairBox(
  word: {
    bbox: { x0: number; y0: number; x1: number; y1: number };
  },
  canvasWidth: number,
  canvasHeight: number,
  session: OcrSession,
): { x: number; y: number; width: number; height: number } {
  const scaleX = session.analysisWidth / Math.max(1, canvasWidth);
  const scaleY = session.analysisHeight / Math.max(1, canvasHeight);
  return {
    x: ((word.bbox.x0 + word.bbox.x1) / 2) * scaleX,
    y: word.bbox.y0 * scaleY,
    width: Math.max(1, word.bbox.x1 - word.bbox.x0) * scaleX,
    height: Math.max(1, word.bbox.y1 - word.bbox.y0) * scaleY,
  };
}

function deduplicateOcrPairs(
  pairs: readonly OcrCardPairMarker[],
): OcrCardPairMarker[] {
  const ordered = [...pairs].sort(
    (left, right) =>
      right.rankConfidence +
      right.suitConfidence -
      (left.rankConfidence + left.suitConfidence),
  );
  const kept: OcrCardPairMarker[] = [];
  for (const pair of ordered) {
    const duplicate = kept.some(
      (existing) =>
        Math.abs(existing.x - pair.x) <= Math.max(existing.width, pair.width) * 0.7 &&
        Math.abs(existing.y - pair.y) <= Math.max(existing.height, pair.height) * 0.7,
    );
    if (!duplicate) {
      kept.push(pair);
    }
  }
  return kept.sort((left, right) => left.x - right.x || left.y - right.y);
}

function detectTemplateRankBoxes(buffer: PixelBuffer): Array<{
  x: number;
  y: number;
  width: number;
  height: number;
}> {
  const { width, height, pixels, background, greenBackground } = buffer;
  const ink = new Uint8Array(width * height);
  for (let y = Math.floor(height * 0.055); y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const [r, g, b] = pixelAt(pixels, index);
      if (isBackground(r, g, b, background, greenBackground)) {
        continue;
      }
      const average = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const red = r > 88 && r - g > 15 && r - b > 12;
      const darkInk = average < 145 && chroma < 92;
      if (red || darkInk) {
        ink[y * width + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(ink.length);
  const boxes: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> = [];
  for (let start = 0; start < ink.length; start += 1) {
    if (ink[start] === 0 || visited[start] !== 0) {
      continue;
    }
    const queue = [start];
    visited[start] = 1;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const point = queue[cursor];
      const x = point % width;
      const y = Math.floor(point / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      const neighbours = [
        point - 1,
        point + 1,
        point - width,
        point + width,
      ];
      for (const neighbour of neighbours) {
        if (
          neighbour >= 0 &&
          neighbour < ink.length &&
          ink[neighbour] !== 0 &&
          visited[neighbour] === 0 &&
          Math.abs((neighbour % width) - x) <= 1
        ) {
          visited[neighbour] = 1;
          queue.push(neighbour);
        }
      }
    }
    const boxWidth = maxX - minX + 1;
    const boxHeight = maxY - minY + 1;
    const aspect = boxWidth / Math.max(1, boxHeight);
    if (
      queue.length >= 5 &&
      boxWidth >= 2 &&
      boxHeight >= 3 &&
      boxWidth <= width * 0.055 &&
      boxHeight <= height * 0.06 &&
      aspect >= 0.16 &&
      aspect <= 3.8
    ) {
      boxes.push({
        x: minX,
        y: minY,
        width: boxWidth,
        height: boxHeight,
      });
    }
  }
  return boxes
    .sort((left, right) => right.width * right.height - left.width * left.height)
    .slice(0, 700);
}

function suitGuessForRankBox(
  session: OcrSession,
  box: { x: number; y: number; width: number; height: number },
): SuitGuess {
  let suit = classifySuitZones(session, [
    {
      left: box.x + box.width * 0.45,
      right: box.x + box.width * 4.4,
      top: box.y - box.height * 0.3,
      bottom: box.y + box.height * 1.45,
    },
  ]);
  if (suit.suit === null || suit.confidence < 0.45) {
    const below = classifySuitZones(session, [
      {
        left: box.x - box.width * 0.3,
        right: box.x + box.width * 2.2,
        top: box.y + box.height * 0.45,
        bottom: box.y + box.height * 2.45,
      },
    ]);
    if (below.confidence > suit.confidence) {
      suit = below;
    }
  }
  return suit;
}

function detectTemplateOcrPairs(session: OcrSession): OcrCardPairMarker[] {
  const scaleX = session.sourceWidth / session.analysisWidth;
  const scaleY = session.sourceHeight / session.analysisHeight;
  const pairs: OcrCardPairMarker[] = [];
  for (const box of detectTemplateRankBoxes(session.buffer)) {
    const rank = classifyRankTemplate(session, {
      x: Math.max(0, (box.x - 1) * scaleX),
      y: Math.max(0, (box.y - 1) * scaleY),
      width: (box.width + 2) * scaleX,
      height: (box.height + 2) * scaleY,
    });
    const templateScore = Number(rank.raw.split(":")[1] ?? 0);
    if (rank.rank === null || templateScore < 0.36) {
      continue;
    }
    const suit = suitGuessForRankBox(session, box);
    pairs.push({
      x: box.x + box.width / 2,
      y: box.y,
      width: box.width,
      height: box.height,
      rank: rank.rank,
      suit: suit.suit,
      rankConfidence: Math.max(rank.confidence, templateScore),
      suitConfidence: suit.confidence,
    });
  }
  return pairs;
}

/**
 * Locate visible rank/suit pairs over the complete screenshot. OCR provides
 * the rank boxes; the local glyph templates verify the adjacent suit. No image
 * data leaves the browser.
 */
async function detectGenericOcrPairs(
  session: OcrSession,
): Promise<OcrCardPairMarker[]> {
  const scale = Math.min(2.2, 2200 / session.sourceWidth);
  const canvas = makeCanvas(
    session.sourceWidth * scale,
    session.sourceHeight * scale,
  );
  const context = canvas.getContext("2d");
  if (!context) {
    return [];
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    session.source,
    0,
    0,
    session.sourceWidth,
    session.sourceHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  session.progress({
    label: "Locating visible card ranks with local OCR",
    progress: 0.32,
  });
  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    tessedit_char_whitelist: "",
  });
  const result = await session.worker.recognize(
    canvas,
    {},
    { text: true, tsv: true },
  );
  const words = (result.data.tsv ?? "")
    .split(/\r?\n/)
    .slice(1)
    .flatMap((line) => {
      const columns = line.split("\t");
      if (columns.length < 12 || columns[0] !== "5") {
        return [];
      }
      const text = columns.slice(11).join("\t").trim();
      if (!text) {
        return [];
      }
      const left = Number(columns[6]);
      const top = Number(columns[7]);
      const width = Number(columns[8]);
      const height = Number(columns[9]);
      const confidence = Number(columns[10]);
      if (![left, top, width, height, confidence].every(Number.isFinite)) {
        return [];
      }
      return [
        {
          text,
          confidence,
          bbox: { x0: left, y0: top, x1: left + width, y1: top + height },
        },
      ];
    });
  const candidates: OcrCardPairMarker[] = [];

  for (const word of words) {
    const rank = exactRankFromOcr(word.text);
    if (rank === null || !Number.isFinite(word.confidence)) {
      continue;
    }
    const box = rankPairBox(word, canvas.width, canvas.height, session);
    const rankConfidence = clamp(word.confidence / 100, 0, 1);
    if (
      rankConfidence < 0.28 ||
      box.y < session.analysisHeight * 0.055 ||
      box.y > session.analysisHeight * 0.97 ||
      box.width > session.analysisWidth * 0.08 ||
      box.height > session.analysisHeight * 0.08 ||
      box.height < Math.max(2, session.analysisHeight * 0.0025) ||
      box.width < Math.max(2, box.height * 0.12) ||
      box.width > box.height * 3.2
    ) {
      continue;
    }
    const suit = suitGuessForRankBox(session, box);
    candidates.push({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      rank,
      suit: suit.suit,
      rankConfidence,
      suitConfidence: suit.confidence,
    });
  }

  session.progress({
    label: "Matching rank and suit glyph templates",
    progress: 0.39,
  });
  const deduplicated = deduplicateOcrPairs([
    ...candidates,
    ...detectTemplateOcrPairs(session),
  ]);
  const withSuit = deduplicated.filter(
    (pair) =>
      pair.suit !== null &&
      pair.suitConfidence >= 0.34,
  );
  session.progress({
    label: "Matching card ranks and suits",
    progress: 0.42,
  });
  if (withSuit.length >= 6) {
    return withSuit;
  }
  return deduplicated.filter(
    (pair) => pair.suit !== null || pair.rankConfidence >= 0.55,
  );
}

function makeGenericOcrLayout(
  pairs: readonly OcrCardPairMarker[],
  session: OcrSession,
): GenericOcrLayout | null {
  if (pairs.length < 4) {
    return null;
  }
  const pairWidth = median(pairs.map((pair) => pair.width));
  const initialCardWidth = clamp(
    pairWidth * 4.2,
    session.analysisWidth * 0.025,
    session.analysisWidth * 0.17,
  );
  const stackStep = estimateOcrPairStackStep(
    pairs,
    initialCardWidth,
    session.analysisHeight,
  );
  if (stackStep === null || stackStep <= 0) {
    return null;
  }

  const groups = groupOcrPairsIntoColumns(
    pairs,
    stackStep,
    Math.max(stackStep * 1.35, pairWidth * 1.35),
  );
  const repeatedGroups = groups.filter(
    (group) =>
      group.pairs.length >= 2 &&
      group.pairs.at(-1)!.y - group.pairs[0].y >= stackStep * 0.7,
  );
  if (repeatedGroups.length === 0) {
    return null;
  }
  if (
    repeatedGroups.length === 1 &&
    repeatedGroups[0].pairs.length < 3
  ) {
    return null;
  }
  const tableauTop = Math.round(
    median(repeatedGroups.map((group) => group.pairs[0].y)),
  );
  const cardWidth = clamp(
    initialCardWidth,
    stackStep * 1.25,
    stackStep * 2.6,
  );
  const topCells = classifyOcrTopCells(pairs, groups, {
    cardWidth,
    stackStep,
    tableauTop,
  });
  const tableauGroups = groupOcrPairsIntoColumns(
    topCells.tableau,
    stackStep,
    Math.max(stackStep * 1.35, pairWidth * 1.35),
  )
    .filter(
      (group) =>
        group.pairs.some((pair) => pair.y >= tableauTop - stackStep * 0.25),
    );
  if (tableauGroups.length === 0) {
    return null;
  }

  const lattice = inferOcrTableauColumnLattice(
    tableauGroups.map((group) => ({
      x: group.x,
      pairWidth: group.width,
    })),
    session.analysisWidth,
  );
  if (!lattice) {
    return null;
  }

  const columns: ColumnBox[] = lattice.columns.map((column) => ({
    left: column.left,
    right: column.left + lattice.cardWidth,
    width: lattice.cardWidth,
    score: column.observed ? 1 : 0,
  }));
  const tableauPairs = topCells.tableau.filter(
    (pair) => pair.y >= tableauTop - stackStep * 0.25,
  );
  const tableauCounts = countOcrTableauRows(
    tableauPairs,
    lattice,
    tableauTop,
    stackStep,
  );
  if (tableauCounts.every((count) => count === 0)) {
    return null;
  }
  const total = tableauCounts.reduce((sum, count) => sum + count, 0);
  if (total > 52) {
    return null;
  }

  const topRow = genericTopRowFromOcr(topCells);
  return {
    hints: {
      columns,
      cardWidth: lattice.cardWidth,
      tableauTop,
      stackStep,
      tableauCounts,
    },
    topCells,
    topRow: topRow.topRow,
    foundationOrder: topRow.foundationOrder,
    detectedPairs: pairs.length,
  };
}

function genericTopRowFromOcr(
  classification: OcrTopCellClassification,
): {
  topRow: TopRowGuess | null;
  foundationOrder: readonly number[] | null;
} {
  const foundations = classification.foundations.filter(
    (cell) => cell.pair.suit !== null,
  );
  const freeCells = classification.freeCells.filter(
    (cell) => cell.pair.suit !== null,
  );
  if (foundations.length === 0 && freeCells.length === 0) {
    return { topRow: null, foundationOrder: null };
  }

  const detectedSuits = [
    ...new Set(
      foundations
        .sort((left, right) => left.pair.x - right.pair.x)
        .map((cell) => cell.pair.suit!)
        .filter((suit) => suit >= 0 && suit < SUITS.length),
    ),
  ];
  const foundationOrder = [
    ...detectedSuits,
    ...SUITS.map((_, suit) => suit).filter(
      (suit) => !detectedSuits.includes(suit),
    ),
  ];
  const occupied = Array<boolean>(8).fill(false);
  const cards: Array<CardGuess | null> = Array(8).fill(null);
  for (let index = 0; index < Math.min(4, freeCells.length); index += 1) {
    const cell = freeCells[index];
    occupied[index] = true;
    cards[index] = {
      rank: cell.pair.rank,
      suit: cell.pair.suit,
      confidence: cell.confidence,
      kind: "freecell",
      index,
      rankScores: Array<number>(RANK_LABELS.length).fill(0)
        .map((_, rank) => (rank === cell.pair.rank ? 1 : 0)),
      suitScores: Array<number>(SUITS.length).fill(0)
        .map((_, suit) => (suit === cell.pair.suit ? 1 : 0)),
    };
  }
  for (const cell of foundations) {
    const slot = foundationOrder.indexOf(cell.pair.suit!);
    if (slot < 0) {
      continue;
    }
    const index = FREE_CELL_COUNT + slot;
    occupied[index] = true;
    cards[index] = {
      rank: cell.pair.rank,
      suit: cell.pair.suit,
      confidence: cell.confidence,
      kind: "foundation",
      index: slot,
      rankScores: Array<number>(RANK_LABELS.length).fill(0)
        .map((_, rank) => (rank === cell.pair.rank ? 1 : 0)),
      suitScores: Array<number>(SUITS.length).fill(0)
        .map((_, suit) => (suit === cell.pair.suit ? 1 : 0)),
    };
  }
  return {
    topRow: { occupied, cards },
    foundationOrder,
  };
}

function applyGenericOcrLayout(
  geometry: BoardGeometry,
  layout: GenericOcrLayout,
): void {
  geometry.diagnosticNotes = [
    `Generic OCR fallback: ${layout.detectedPairs} rank/suit pair observations.`,
    `Generic lattice estimated card width ${Math.round(geometry.cardWidth)}, stack step ${Math.round(geometry.stackStep)}.`,
  ];
  if (layout.foundationOrder?.length === FOUNDATION_COUNT) {
    geometry.foundationOrder = [...layout.foundationOrder];
  }
  geometry.foundationsFirst = false;
  geometry.topSlotStep = 0;
  if (layout.topRow) {
    geometry.topSlotsOccupied = [...layout.topRow.occupied];
    geometry.topSlotScores = layout.topRow.cards.map(
      (card) => card?.confidence ?? 0,
    );
  }

  const foundationCells = layout.topCells.foundations
    .filter((cell) => cell.pair.suit !== null)
    .sort((left, right) => left.pair.x - right.pair.x);
  const freeCellCells = layout.topCells.freeCells
    .filter((cell) => cell.pair.suit !== null)
    .sort((left, right) => left.pair.x - right.pair.x);
  const positioned = [
    ...freeCellCells.slice(0, FREE_CELL_COUNT).map((cell, index) => ({
      cell,
      index,
    })),
    ...foundationCells.map((cell) => ({
      cell,
      index:
        FREE_CELL_COUNT +
        (layout.foundationOrder?.indexOf(cell.pair.suit!) ?? 0),
    })),
  ];
  if (positioned.length > 0) {
    geometry.topSlotTop = Math.min(
      ...positioned.map(({ cell }) => cell.pair.y),
    );
    geometry.topSlotHeight = Math.max(
      geometry.cardWidth,
      ...positioned.map(({ cell }) => cell.pair.height * 3),
    );
    for (const { cell, index } of positioned) {
      if (index < 0 || index >= geometry.topColumns.length) {
        continue;
      }
      const left = cell.pair.x - geometry.cardWidth * 0.15;
      geometry.topColumns[index] = {
        left,
        right: left + geometry.cardWidth,
        width: geometry.cardWidth,
        score: 1,
      };
    }
  }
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
  const wideRank =
    !geometry.foundationsFirst &&
    !geometry.greenBackground;
  return {
    x: (column.left + geometry.cardWidth * 0.025) * scaleX,
    y: (top + geometry.cardWidth * 0.025) * scaleY,
    width:
      geometry.cardWidth *
      (geometry.foundationsFirst ? 0.48 : wideRank ? 0.38 : 0.23) *
      scaleX,
    height:
      geometry.cardWidth *
      (geometry.foundationsFirst ? 0.42 : wideRank ? 0.32 : 0.23) *
      scaleY,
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
  const rankWidth = geometry.foundationsFirst
    ? landscape
      ? 0.55
      : 0.42
    : 0.23;
  const rankHeight = geometry.foundationsFirst
    ? landscape
      ? 0.45
      : 0.36
    : 0.23;
  return {
    x: (column.left + geometry.cardWidth * 0.025) * scaleX,
    y: (slotTop + geometry.cardWidth * 0.015) * scaleY,
    width: geometry.cardWidth * rankWidth * scaleX,
    height: geometry.cardWidth * rankHeight * scaleY,
  };
}

function scaleAnalysisRectToSource(
  session: OcrSession,
  rect: RecognitionRect,
): RecognitionRect {
  return {
    x: rect.x * (session.sourceWidth / session.analysisWidth),
    y: rect.y * (session.sourceHeight / session.analysisHeight),
    width: rect.width * (session.sourceWidth / session.analysisWidth),
    height: rect.height * (session.sourceHeight / session.analysisHeight),
  };
}

function recordGeometryDiagnostics(
  session: OcrSession,
  geometry: BoardGeometry,
): void {
  const diagnostics = session.diagnostics;
  if (!diagnostics) {
    return;
  }
  diagnostics.addGeometry({
    id: "tableau-columns",
    kind: "tableau-lattice",
    rects: geometry.columns.map((column, columnIndex) =>
      scaleAnalysisRectToSource(session, {
        x: column.left,
        y: geometry.tableauTop,
        width: geometry.cardWidth,
        height:
          geometry.cardHeight +
          Math.max(0, geometry.tableauCounts[columnIndex] - 1) *
            geometry.stackStep,
      }),
    ),
    notes: [
      `Detected tableau counts: ${geometry.tableauCounts.join(", ")}`,
      `Registered geometry: top ${Math.round(geometry.tableauTop)}, card ${Math.round(geometry.cardWidth)} x ${Math.round(geometry.cardHeight)}, stack ${Math.round(geometry.stackStep)}.`,
      ...(geometry.diagnosticNotes ?? []),
      ...(geometry.localization?.notes ?? []),
    ],
  });
  diagnostics.addGeometry({
    id: "top-cells",
    kind: "top-slot-lattice",
    rects: geometry.topColumns.map((column, index) => {
      const slotTop =
        geometry.topSlotTop +
        (index % FOUNDATION_COUNT) * geometry.topSlotStep;
      return scaleAnalysisRectToSource(session, {
        x: column.left,
        y: slotTop,
        width: geometry.cardWidth,
        height: geometry.topSlotHeight,
      });
    }),
    notes: [
      `Occupied top slots: ${geometry.topSlotsOccupied
        .map((occupied) => (occupied ? "1" : "0"))
        .join("")}`,
    ],
  });
  for (let index = 0; index < geometry.topColumns.length; index += 1) {
    const isFoundation = geometry.foundationsFirst
      ? index < FOUNDATION_COUNT
      : index >= FREE_CELL_COUNT;
    const slotTop =
      geometry.topSlotTop +
      (index % FOUNDATION_COUNT) * geometry.topSlotStep;
    const column = geometry.topColumns[index];
    const rect = scaleAnalysisRectToSource(session, {
      x: column.left,
      y: slotTop,
      width: geometry.cardWidth,
      height: geometry.topSlotHeight,
    });
    diagnostics.addAnchor({
      id: `${isFoundation ? "foundation" : "freecell"}-region-${index}`,
      kind: isFoundation ? "foundation-region" : "free-cell-region",
      rect,
      confidence: geometry.topSlotsOccupied[index]
        ? Math.max(0.7, geometry.topSlotScores[index])
        : 0.52,
      method: "profile-prior+card-face-region-evidence",
      notes: [
        geometry.topSlotsOccupied[index]
          ? "Occupied card face registered in this region."
          : "Rounded top-cell region registered from the layout prior.",
      ],
    });
  }
  const localization = geometry.localization;
  if (!localization) {
    return;
  }
  const markerSize = Math.max(4, geometry.cardWidth * 0.08);
  for (const column of geometry.columns) {
    const centerX = column.left + column.width / 2;
    diagnostics.addAnchor({
      id: `tableau-column-${Math.round(centerX)}`,
      kind: "column-center",
      rect: scaleAnalysisRectToSource(session, {
        x: centerX - markerSize / 2,
        y: geometry.tableauTop + geometry.cardHeight * 0.5 - markerSize / 2,
        width: markerSize,
        height: markerSize,
      }),
      confidence: localization.columnConfidence,
      method: localization.usedProfilePrior
        ? "profile-prior+robust-column-registration"
        : "robust-column-registration",
      notes: [
        `Observed-column anchors: ${localization.columnAnchors.length}`,
      ],
    });
  }
  diagnostics.addAnchor({
    id: "tableau-top",
    kind: "tableau-top",
    rect: scaleAnalysisRectToSource(session, {
      x: geometry.columns[0].left,
      y: geometry.tableauTop,
      width: geometry.columns[7].right - geometry.columns[0].left,
      height: Math.max(2, markerSize * 0.4),
    }),
    confidence: localization.topConfidence,
    method: "profile-prior+aligned-rank-top-registration",
    notes: [
      `Tableau-top anchors: ${localization.rankAnchors.length}`,
      `Stack-step confidence: ${localization.stackConfidence.toFixed(2)}`,
    ],
  });
  for (const [columnIndex, count] of geometry.tableauCounts.entries()) {
    if (count === 0) {
      continue;
    }
    const column = geometry.columns[columnIndex];
    const stackCenter =
      geometry.tableauTop +
      geometry.cardHeight * 0.5 +
      Math.max(0, count - 1) * geometry.stackStep * 0.5;
    diagnostics.addAnchor({
      id: `stack-center-${columnIndex}`,
      kind: "stack-center",
      rect: scaleAnalysisRectToSource(session, {
        x: column.left + column.width / 2 - markerSize / 2,
        y: stackCenter - markerSize / 2,
        width: markerSize,
        height: markerSize,
      }),
      confidence: localization.stackConfidence,
      method: "per-column-rank-spacing-registration",
      notes: [`Visible tableau cards: ${count}`],
    });
  }
}

function diagnosticCardLabel(
  rank: number | null,
  suit: number | null,
): string | null {
  if (rank === null) {
    return null;
  }
  return `${RANK_LABELS[rank]}${suit === null ? "" : SUITS[suit]}`;
}

function extractRankGlyphMask(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
): RankGlyphDetails | null {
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
  return {
    mask: normalized,
    bounds: {
      x: minX,
      y: minY,
      width: sourceWidth,
      height: sourceHeight,
    },
  };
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

function rankTopBarWidth(mask: Uint8Array): number {
  let widest = 0;
  for (let y = 0; y < 8; y += 1) {
    let count = 0;
    for (let x = 0; x < 28; x += 1) {
      if (mask[y * 28 + x] !== 0) {
        count += 1;
      }
    }
    widest = Math.max(widest, count);
  }
  return widest / 28;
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
  const maximumSymbolFraction =
    session.sourceProfile.layout?.templatePrefixes.includes("ios")
      ? 0.82
      : 0.45;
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
      component.length >= 6 &&
      !thinBorder &&
      component.length <= raw.length * maximumSymbolFraction &&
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
  minimumScore = 0.5,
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
    for (const template of getSuitTemplates(session.sourceProfile)) {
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
  if (bestSuit < 0 || bestScore < minimumScore) {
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

function majoritySuitGuess(guesses: readonly SuitGuess[]): SuitGuess | null {
  const valid = guesses.filter(
    (guess): guess is SuitGuess & { suit: number } => guess.suit !== null,
  );
  const counts = new Map<number, number>();
  for (const guess of valid) {
    counts.set(guess.suit, (counts.get(guess.suit) ?? 0) + 1);
  }
  const majority = [...counts.entries()].find(([, count]) => count >= 2)?.[0];
  if (majority === undefined) {
    return null;
  }
  const scores = Array<number>(SUITS.length).fill(0);
  for (const guess of valid) {
    (guess.scores ?? []).forEach((score, suit) => {
      scores[suit] = Math.max(scores[suit], score);
    });
  }
  scores[majority] = Math.max(scores[majority], 0.7);
  return {
    suit: majority,
    confidence: Math.max(
      0.6,
      ...valid
        .filter((guess) => guess.suit === majority)
        .map((guess) => guess.confidence),
    ),
    raw: `vote:${valid.map((guess) => SUITS[guess.suit]).join(",")}`,
    scores,
  };
}

function classifySuitTemplate(
  session: OcrSession,
  column: ColumnBox,
  cardIndex: number,
  geometry: BoardGeometry,
  rank: number | null,
): SuitGuess {
  const top = geometry.tableauTop + cardIndex * geometry.stackStep;
  const faceOrTen = rank !== null && rank >= 9;
  const nearRankStart = rank === 9 ? 0.32 : faceOrTen ? 0.18 : 0.22;
  const nearRankSuitZone = {
    left: column.left + geometry.cardWidth * nearRankStart,
    right: column.left + geometry.cardWidth * (nearRankStart + 0.16),
    top: top + geometry.cardWidth * 0.02,
    bottom: top + geometry.cardWidth * 0.3,
  };
  const suitZone = {
      left: column.left + geometry.cardWidth * 0.64,
      right: column.right - geometry.cardWidth * 0.02,
      top: top + geometry.cardWidth * 0.025,
      bottom: top + geometry.cardWidth * 0.34,
  };
  if (!geometry.foundationsFirst) {
    if (session.sourceProfile.id === "microsoft-solitaire-desktop") {
      const pipGuess = classifySuitZones(session, [
        {
          left: column.left + geometry.cardWidth * 0.25,
          right: column.right - geometry.cardWidth * 0.02,
          top: top + geometry.cardWidth * 0.02,
          bottom: Math.min(
            top + geometry.stackStep - 1,
            top + geometry.cardWidth * 0.42,
          ),
        },
      ], 0.35);
      const vote = majoritySuitGuess([
        pipGuess,
        classifySuitZones(session, [
          {
            left: column.left + geometry.cardWidth * 0.02,
            right: column.left + geometry.cardWidth * 0.3,
            top: top + geometry.cardWidth * 0.22,
            bottom: top + geometry.cardWidth * 0.5,
          },
        ], 0.35),
        classifySuitZones(session, [nearRankSuitZone], 0.35),
        classifySuitZones(session, [suitZone], 0.35),
      ]);
      if (vote !== null) {
        return vote;
      }
    }
    const nearRank = classifySuitZones(session, [nearRankSuitZone]);
    if (
      faceOrTen &&
      nearRank.suit !== null &&
      nearRank.confidence >= 0.55
    ) {
      return nearRank;
    }
    if (!faceOrTen) {
      const upperRight = classifySuitZones(session, [suitZone]);
      if (upperRight.suit !== null) {
        return upperRight;
      }
    }
  }
  return classifySuitZones(
    session,
    geometry.foundationsFirst
      ? [suitZone]
      : [
          nearRankSuitZone,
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
  _rank: number | null,
): SuitGuess {
  const top =
    geometry.topSlotTop + (index % FOUNDATION_COUNT) * geometry.topSlotStep;
  const nearRankZone = {
    left: column.left + geometry.cardWidth * 0.18,
    right: column.left + geometry.cardWidth * 0.5,
    top: top + geometry.cardWidth * 0.02,
    bottom: top + geometry.cardWidth * 0.3,
  };
  if (!geometry.foundationsFirst) {
    if (session.sourceProfile.id === "microsoft-solitaire-desktop") {
      const bodyPip = classifySuitZones(session, [
        {
          left: column.left + geometry.cardWidth * 0.28,
          right: column.right - geometry.cardWidth * 0.05,
          top: top + geometry.cardWidth * 0.18,
          bottom: top + geometry.cardWidth * 0.85,
        },
      ]);
      if (bodyPip.suit !== null && bodyPip.confidence >= 0.5) {
        return bodyPip;
      }
      const corner = classifySuitZones(session, [
        {
          left: column.left + geometry.cardWidth * 0.02,
          right: column.left + geometry.cardWidth * 0.3,
          top: top + geometry.cardWidth * 0.16,
          bottom: top + geometry.cardWidth * 0.45,
        },
      ]);
      if (corner.suit !== null && corner.confidence >= 0.5) {
        return corner;
      }
    }
    const nearRank = classifySuitZones(session, [nearRankZone]);
    if (nearRank.suit !== null && nearRank.confidence >= 0.55) {
      return nearRank;
    }
  }
  return classifySuitZones(session, [
    nearRankZone,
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

function classifyTopRankCropSuitShape(
  session: OcrSession,
  cropRect: RecognitionRect,
): SuitGuess {
  const scaleX = session.sourceWidth / session.analysisWidth;
  const scaleY = session.sourceHeight / session.analysisHeight;
  const inspected = inspectSuitZone(session.buffer, {
    left: Math.round(
      (cropRect.x + cropRect.width * 0.48) / scaleX,
    ),
    right: Math.round(
      (cropRect.x + cropRect.width * 0.96) / scaleX,
    ),
    top: Math.round((cropRect.y + cropRect.height * 0.08) / scaleY),
    bottom: Math.round(
      (cropRect.y + cropRect.height * 0.9) / scaleY,
    ),
  });
  if (inspected.red + inspected.black < 5) {
    return { suit: null, confidence: 0, raw: "top-shape:none" };
  }
  const redDominant = inspected.red > inspected.black;
  const coloredShape = inspected.topWidthRatio > 0.5;
  const narrowShape = inspected.aspect > 0 && inspected.aspect < 0.78;
  const suit = redDominant
    ? coloredShape || (!narrowShape && inspected.aspect > 0.82)
      ? 2
      : 1
    : coloredShape || (!narrowShape && inspected.aspect > 0.88)
      ? 0
      : 3;
  return {
    suit,
    confidence: clamp(
      0.45 + (redDominant ? inspected.red : inspected.black) * 0.03,
      0,
      0.82,
    ),
    raw: `top-shape:${redDominant ? "red" : "black"}:${Math.round(inspected.aspect * 100)}:${Math.round(inspected.topWidthRatio * 100)}`,
  };
}

function classifyRankTemplate(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
  templatePrefixes?: readonly string[],
): RankGuess {
  const glyph = extractRankGlyphMask(session, rect);
  if (!glyph) {
    return { rank: null, confidence: 0, raw: "" };
  }
  const { mask } = glyph;
  let bestRank = -1;
  let bestScore = 0;
  let secondScore = 0;
  const scores = Array<number>(RANK_LABELS.length).fill(0);
  const preferredPrefixes = templatePrefixes
    ? new Set(templatePrefixes)
    : null;
  const templates = getRankTemplates(session.sourceProfile);
  const matchingTemplates = preferredPrefixes
    ? templates.filter(
        (template) =>
          template.prefix !== undefined &&
          preferredPrefixes.has(template.prefix),
      )
    : templates;
  for (const template of matchingTemplates) {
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
  const sevenRank = rankIndex("7");
  const jackRank = rankIndex("J");
  const topBarWidth = rankTopBarWidth(mask);
  const iosTheme =
    session.sourceProfile.layout?.templatePrefixes.includes("ios") ?? false;
  if (iosTheme) {
    if (bestRank === jackRank && topBarWidth >= 0.36) {
      bestRank = sevenRank;
    } else if (bestRank === sevenRank && topBarWidth < 0.3) {
      bestRank = jackRank;
    }
  }
  return {
    rank: bestRank,
    confidence: clamp(bestScore * 0.7 + margin * 1.5, 0, 0.96),
    raw: `template:${bestScore.toFixed(2)}:${bestRank}`,
    scores,
  };
}

/**
 * Refine the predicted corner crop in original source pixels. The search
 * window tolerates window-chrome offsets, then the glyph bounding box sets a
 * consistent local translation and scale before OCR/template matching.
 */
function refineRankCropRect(
  session: OcrSession,
  rect: RecognitionRect,
): RecognitionRect {
  const paddingX = Math.max(2, rect.width * 0.3);
  const paddingY = Math.max(2, rect.height * 0.24);
  const expanded: RecognitionRect = {
    x: Math.max(0, rect.x - paddingX),
    y: Math.max(0, rect.y - paddingY),
    width: Math.min(session.sourceWidth, rect.x + rect.width + paddingX) -
      Math.max(0, rect.x - paddingX),
    height: Math.min(session.sourceHeight, rect.y + rect.height + paddingY) -
      Math.max(0, rect.y - paddingY),
  };
  const glyph = extractRankGlyphMask(session, expanded);
  if (!glyph) {
    return rect;
  }
  const glyphWidth = glyph.bounds.width;
  const glyphHeight = glyph.bounds.height;
  if (
    glyphWidth < rect.width * 0.16 ||
    glyphHeight < rect.height * 0.16 ||
    glyphWidth > expanded.width * 0.92 ||
    glyphHeight > expanded.height * 0.94
  ) {
    return rect;
  }
  const glyphX = expanded.x + glyph.bounds.x;
  const glyphY = expanded.y + glyph.bounds.y;
  const marginX = Math.max(2, glyphWidth * 0.22);
  const marginY = Math.max(2, glyphHeight * 0.24);
  const x = Math.max(0, glyphX - marginX);
  const y = Math.max(0, glyphY - marginY);
  return {
    x,
    y,
    width: Math.min(session.sourceWidth - x, glyphWidth + marginX * 2),
    height: Math.min(session.sourceHeight - y, glyphHeight + marginY * 2),
  };
}

async function recognizeRankCrop(
  session: OcrSession,
  rect: { x: number; y: number; width: number; height: number },
  preferTemplate = false,
  templatePrefixes?: readonly string[],
): Promise<RankGuess> {
  const initialTemplate = classifyRankTemplate(
    session,
    rect,
    templatePrefixes,
  );
  let workingRect = rect;
  let template = initialTemplate;
  if (preferTemplate) {
    const refinedRect = refineRankCropRect(session, rect);
    const refinedTemplate = classifyRankTemplate(
      session,
      refinedRect,
      templatePrefixes,
    );
    const initialScore = Number(initialTemplate.raw.split(":")[1] ?? 0);
    const refinedScore = Number(refinedTemplate.raw.split(":")[1] ?? 0);
    if (refinedScore > initialScore) {
      template = refinedTemplate;
      workingRect = refinedRect;
    }
    return { ...template, cropRect: workingRect };
  }
  if (template.rank !== null && template.confidence >= 0.55) {
    return { ...template, cropRect: workingRect };
  }
  const refinedRect = refineRankCropRect(session, rect);
  const refinedTemplate = classifyRankTemplate(
    session,
    refinedRect,
    templatePrefixes,
  );
  const initialScore = Number(initialTemplate.raw.split(":")[1] ?? 0);
  const refinedScore = Number(refinedTemplate.raw.split(":")[1] ?? 0);
  if (refinedScore > initialScore + 0.02) {
    template = refinedTemplate;
    workingRect = refinedRect;
  }

  const canvas = makeCanvas(220, 220);
  const context = canvas.getContext("2d");
  if (!context) {
    return {
      rank: null,
      confidence: 0,
      raw: "",
      scores: template.scores,
      cropRect: workingRect,
    };
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    session.source,
    workingRect.x,
    workingRect.y,
    Math.max(1, workingRect.width),
    Math.max(1, workingRect.height),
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
    return { ...template, cropRect: workingRect };
  }
  return {
    rank: label === null ? null : rankIndex(label),
    confidence: Number.isFinite(confidence) ? confidence : 0,
    raw: `${raw}|${template.raw}`,
    scores: combinedScores,
    cropRect: workingRect,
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
  rank: number | null = null,
): SuitGuess {
  const templateGuess = classifySuitTemplate(
    session,
    column,
    cardIndex,
    geometry,
    rank,
  );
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
  const openingCounts = [7, 7, 7, 7, 6, 6, 6, 6];
  const tableauTotal = geometry.tableauCounts.reduce(
    (sum, count) => sum + count,
    0,
  );
  const openingDistance = geometry.tableauCounts.reduce(
    (sum, count, index) =>
      sum + Math.abs(count - (openingCounts[index] ?? 0)),
    0,
  );
  if (
    tableauTotal >= 51 &&
    tableauTotal <= 53 &&
    openingDistance <= 2 &&
    geometry.topSlotsOccupied.every((occupied) => !occupied)
  ) {
    geometry.topSlotsOccupied.fill(false);
    geometry.topSlotScores.fill(0);
    return {
      occupied: [...geometry.topSlotsOccupied],
      cards: geometry.columns.map(() => null),
    };
  }
  const faceEvidence = [...geometry.topSlotScores];
  if (!geometry.foundationsFirst) {
    const detected =
      session.buffer.greenBackground &&
      session.sourceProfile.id !== "solitaired"
      ? detectDesktopTopSlots(
          session.buffer,
          geometry.topSlotTop,
          geometry.topSlotHeight,
          geometry.cardWidth,
          geometry.topColumns,
        )
      : null;
    geometry.topSlotsOccupied.fill(false);
    geometry.topSlotScores.fill(0);
    if (!session.buffer.greenBackground && geometry.compactColumns) {
      return {
        occupied: geometry.topSlotsOccupied,
        cards: geometry.columns.map(() => null),
      };
    }
    if (detected) {
      for (let index = 0; index < geometry.columns.length; index += 1) {
        const column = detected.columns[index];
        if (column) {
          geometry.topColumns[index] = column;
          geometry.topSlotsOccupied[index] = detected.occupied[index] ?? false;
          faceEvidence[index] = detected.occupied[index] ? 1 : 0;
        }
      }
    }
  }
  const cards: Array<CardGuess | null> = geometry.columns.map(() => null);
  const topCropRects = geometry.columns.map((_column, index) =>
    sourceRectForTopSlot(
      session,
      geometry.topColumns[index],
      geometry,
      index,
    ),
  );
  const topCornerRects = geometry.columns.map((_column, index) => {
    const slotTop =
      geometry.topSlotTop +
      (index % FOUNDATION_COUNT) * geometry.topSlotStep;
    return scaleAnalysisRectToSource(
      session,
      cardModelCornerRect(
        geometry.topColumns[index].left,
        slotTop,
        geometry.cardWidth,
        geometry.cardWidth * 0.3,
      ),
    );
  });
  let neuralPredictions: CardClassifierPrediction[] | null = null;
  try {
    neuralPredictions = await classifyCardCorners(
      session.source,
      topCornerRects,
      {
        colorRowsRatio:
          session.sourceProfile.id === "microsoft-solitaire-desktop"
            ? 0.62
            : 1,
      },
    );
  } catch {
    // Template and OCR classification remain the fallback for top cells.
  }

  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.RAW_LINE,
    tessedit_char_whitelist: RANK_WHITELIST,
  });
  for (let index = 0; index < geometry.columns.length; index += 1) {
    const cropRect = topCropRects[index];
    const rank = await recognizeRankCrop(
      session,
      cropRect,
      false,
      session.sourceProfile.id === "solitaired"
        ? ["top133459", "top133640"]
        : undefined,
    );
    const neural = neuralPredictions?.[index] ?? null;
    const exemplar =
      session.sourceProfile.id === "solitaired"
        ? matchSolitaireCardExemplar(session, topCornerRects[index])
        : null;
    const templateScore = Number(
      rank.raw.split("template:")[1]?.split(":")[0] ?? 0,
    );
    const minimumFaceEvidence = geometry.foundationsFirst
      ? 0.6
      : geometry.greenBackground
        ? 0.28
        : 0.35;
    const templateOccupied =
      rank.rank !== null &&
      templateScore >= 0.4 &&
      rank.confidence >= 0.5 &&
      (faceEvidence[index] ?? 0) >= minimumFaceEvidence;
    const neuralOccupied =
      neural !== null &&
      neural.rankConfidence >= 0.6 &&
      neural.suitConfidence >= 0.55 &&
      (faceEvidence[index] ?? 0) >= minimumFaceEvidence;
    const occupied =
      templateOccupied ||
      neuralOccupied ||
      (exemplar !== null &&
        exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE);
    geometry.topSlotsOccupied[index] = occupied;
    geometry.topSlotScores[index] = occupied
      ? Math.max(
          templateScore,
          rank.confidence,
          neural?.rankConfidence ?? 0,
          exemplar?.confidence ?? 0,
        )
      : Math.min(templateScore, rank.confidence);
    if (!occupied) {
      continue;
    }
    const isFoundation = geometry.foundationsFirst
      ? index < FOUNDATION_COUNT
      : index >= FREE_CELL_COUNT;
    const slotIndex = geometry.foundationsFirst
      ? index
      : isFoundation
        ? index - FREE_CELL_COUNT
        : index;
    const rankTemplateScore =
      rank.rank === null ? 0 : (rank.scores?.[rank.rank] ?? 0);
    const rankTemplateConfident =
      rank.rank !== null &&
      rankTemplateScore >=
        (session.sourceProfile.id === "solitaired" ? 0.3 : 0.72) &&
      rank.confidence >=
        (session.sourceProfile.id === "solitaired" ? 0.3 : 0.55);
    const fusedRank =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
        ? exemplar.rank
        : rankTemplateConfident
        ? rank.rank
        : rank.rank !== null && rank.confidence >= 0.5
          ? rank.rank
        : neural && neural.rankConfidence >= 0.55
          ? neural.rank
          : rank.rank ?? neural?.rank ?? null;
    if (fusedRank === null) {
      geometry.topSlotsOccupied[index] = false;
      continue;
    }
    const rankScores =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
        ? Array.from({ length: RANK_LABELS.length }, (_value, rankIndex) =>
            rankIndex === exemplar.rank ? 1 : 0,
          )
        : fuseCandidateScores(
            rank.scores,
            neural?.rankScores,
            rankTemplateConfident ? 0.15 : 0.85,
            RANK_LABELS.length,
          );
    const guess: CardGuess = {
      rank: fusedRank,
      suit: null,
      confidence: Math.max(
        rank.confidence,
        neural?.rankConfidence ?? 0,
        exemplar?.confidence ?? 0,
      ),
      kind: isFoundation ? "foundation" : "freecell",
      index: slotIndex,
      rankScores,
      cropRect: rank.cropRect ?? cropRect,
    };
    const suit = classifyTopSlotSuit(
      session,
      geometry.topColumns[index],
      geometry,
      index,
      fusedRank,
    );
    if (!isFoundation) {
      const scaleX = session.sourceWidth / session.analysisWidth;
      const scaleY = session.sourceHeight / session.analysisHeight;
      const rankCropSuit = classifySuitZones(session, [
        {
          left: (cropRect.x + cropRect.width * 0.5) / scaleX,
          right: (cropRect.x + cropRect.width) / scaleX,
          top: (cropRect.y + cropRect.height * 0.1) / scaleY,
          bottom: (cropRect.y + cropRect.height * 0.9) / scaleY,
        },
      ], session.sourceProfile.id === "microsoft-solitaire-desktop" ? 0.4 : 0.5);
      const rankCropShapeSuit = classifyTopRankCropSuitShape(
        session,
        cropRect,
      );
      const suitVotes = [
        rankCropShapeSuit.suit,
        rankCropSuit.suit,
        neural?.suit ?? null,
      ].filter((candidate): candidate is number => candidate !== null);
      const suitVoteCounts = new Map<number, number>();
      for (const vote of suitVotes) {
        suitVoteCounts.set(vote, (suitVoteCounts.get(vote) ?? 0) + 1);
      }
      const majoritySuit =
        session.sourceProfile.id === "microsoft-solitaire-desktop"
          ? [...suitVoteCounts.entries()].find(
              ([, count]) => count >= 2,
            )?.[0]
          : undefined;
      const chosenSuit =
        majoritySuit ??
        (exemplar !== null &&
        exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
          ? exemplar.suit
          : rankCropShapeSuit.suit !== null &&
        rankCropShapeSuit.confidence >= 0.5
          ? rankCropShapeSuit.suit
          : rankCropSuit.suit !== null && rankCropSuit.confidence >= 0.45
          ? rankCropSuit.suit
          : suit.suit !== null && suit.confidence >= 0.5
          ? suit.suit
          : neural && neural.suitConfidence >= 0.7
          ? neural.suit
          : suit.suit);
      guess.suit = chosenSuit;
      guess.confidence = Math.max(
        rank.confidence,
        neural?.rankConfidence ?? 0,
      ) * 0.75 +
        Math.max(suit.confidence, neural?.suitConfidence ?? 0) * 0.25;
      guess.rankScores = rankScores;
      guess.suitScores =
        exemplar !== null &&
        exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE &&
        chosenSuit === exemplar.suit
          ? Array.from({ length: SUITS.length }, (_value, suitIndex) =>
              suitIndex === chosenSuit ? 1 : 0,
            )
          : rankCropShapeSuit.suit !== null &&
        chosenSuit === rankCropShapeSuit.suit
          ? Array.from({ length: SUITS.length }, (_value, suitIndex) =>
              suitIndex === chosenSuit ? 1 : 0,
            )
          : rankCropSuit.suit !== null &&
        chosenSuit === rankCropSuit.suit
          ? rankCropSuit.scores
          : chosenSuit !== null &&
        chosenSuit === suit.suit &&
        suit.scores
          ? suit.scores
          : neural?.suitScores ?? suit.scores;
    } else {
      guess.suit = geometry.foundationOrder[slotIndex];
      guess.suitScores = neural
        ? constrainSuitScoresToColor(
            neural.rawSuitScores,
            isRedSuit(guess.suit) ? "red" : "black",
          )
        : suit.scores;
    }
    cards[index] = guess;
    session.diagnostics?.addCrop({
      id: `top-rank-${index}`,
      kind: occupied ? "top-rank" : "top-slot",
      rect: rank.cropRect ?? cropRect,
      slot: index,
      prediction: {
        card: diagnosticCardLabel(guess.rank, guess.suit),
        rank: guess.rank === null ? null : RANK_LABELS[guess.rank],
        suit: guess.suit === null ? null : SUITS[guess.suit],
        confidence: guess.confidence,
        raw: [
          rank.raw,
          neural
            ? `onnx:${neural.modelVersion}:${neural.executionProvider}:${neural.rankTopK.map((candidate) => `${candidate.label}=${candidate.score.toFixed(3)}`).join(",")}|${neural.suitTopK.map((candidate) => `${candidate.label}=${candidate.score.toFixed(3)}`).join(",")}`
            : "",
          exemplar
            ? `exemplar:${exemplar.card}:${exemplar.distance.toFixed(3)}:${exemplar.confidence.toFixed(3)}`
            : "",
        ]
          .filter(Boolean)
          .join("|"),
        rankScores: guess.rankScores,
        suitScores: guess.suitScores,
      },
      notes: occupied
        ? [
            isFoundation
              ? "Classified as a foundation slot."
              : "Classified as a free cell.",
            `Card-face evidence: ${(faceEvidence[index] ?? 0).toFixed(3)}.`,
            `ONNX corner crop: ${topCornerRects[index].x.toFixed(1)},${topCornerRects[index].y.toFixed(1)},${topCornerRects[index].width.toFixed(1)},${topCornerRects[index].height.toFixed(1)}.`,
          ]
        : [
            "No occupied card was detected in this top slot.",
            `Card-face evidence: ${(faceEvidence[index] ?? 0).toFixed(3)}.`,
          ],
    });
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
  const crops: Array<{
    columnIndex: number;
    cardIndex: number;
    cropRect: RecognitionRect;
    cornerRect: RecognitionRect;
  }> = [];
  for (
    let columnIndex = 0;
    columnIndex < geometry.columns.length;
    columnIndex += 1
  ) {
    const column = geometry.columns[columnIndex];
    for (
      let cardIndex = 0;
      cardIndex < geometry.tableauCounts[columnIndex];
      cardIndex += 1
    ) {
      const cropRect = sourceRectForCard(
        session,
        column,
        cardIndex,
        geometry,
      );
      const top = geometry.tableauTop + cardIndex * geometry.stackStep;
      crops.push({
        columnIndex,
        cardIndex,
        cropRect,
        cornerRect: scaleAnalysisRectToSource(
          session,
          cardModelCornerRect(
            column.left,
            top,
            geometry.cardWidth,
            geometry.stackStep,
          ),
        ),
      });
    }
  }
  session.progress({
    label: "Classifying visible card corners",
    progress: 0.29,
  });
  let neuralPredictions: CardClassifierPrediction[] | null = null;
  try {
    neuralPredictions = await classifyCardCorners(
      session.source,
      crops.map((crop) => crop.cornerRect),
      {
        colorRowsRatio:
          session.sourceProfile.id === "microsoft-solitaire-desktop"
            ? 0.62
            : 1,
      },
    );
  } catch (error) {
    session.diagnostics?.addCrop({
      id: "onnx-card-classifier",
      kind: "tableau-rank",
      rect: crops[0]?.cornerRect ?? { x: 0, y: 0, width: 1, height: 1 },
      prediction: {
        card: null,
        rank: null,
        suit: null,
        confidence: 0,
        raw: error instanceof Error ? error.message : String(error),
      },
      notes: ["The local ONNX classifier failed; OCR/template fallback remains active."],
    });
  }
  await session.worker.setParameters({
    tessedit_pageseg_mode: PSM.RAW_LINE,
    tessedit_char_whitelist: RANK_WHITELIST,
  });

  for (let cropIndex = 0; cropIndex < crops.length; cropIndex += 1) {
    const {
      columnIndex,
      cardIndex,
      cropRect,
    } = crops[cropIndex];
    const column = geometry.columns[columnIndex];
    const rank = await recognizeRankCrop(session, cropRect, false);
    const suit = classifySuit(
      session,
      column,
      cardIndex,
      geometry,
      rank.rank,
    );
    let neural = neuralPredictions?.[cropIndex] ?? null;
    const templateSuitScores = suit.scores ?? [];
    let templateSuitBest = -1;
    if (templateSuitScores.length > 0) {
      templateSuitBest = 0;
      for (let index = 1; index < templateSuitScores.length; index += 1) {
        if (templateSuitScores[index] > templateSuitScores[templateSuitBest]) {
          templateSuitBest = index;
        }
      }
    }
    const templateSuitTopScore =
      templateSuitBest >= 0 ? templateSuitScores[templateSuitBest] ?? 0 : 0;
    if (neural && templateSuitBest >= 0 && templateSuitTopScore >= 0.6) {
      const color = isRedSuit(templateSuitBest) ? "red" : "black";
      const constrained = constrainSuitScoresToColor(
        neural.rawSuitScores,
        color,
      );
      const constrainedTopK = candidateTopK(
        constrained,
        CARD_MODEL_SUIT_LABELS,
        3,
      );
      neural = {
        ...neural,
        color,
        suit: constrainedTopK[0].index,
        suitConfidence: constrainedTopK[0].score,
        suitScores: constrained,
        suitTopK: constrainedTopK,
      };
    }
    const exemplar =
      session.sourceProfile.id === "solitaired"
        ? matchSolitaireCardExemplar(
            session,
            crops[cropIndex].cornerRect,
          )
        : null;
    const rankTemplateScore =
      rank.rank === null ? 0 : (rank.scores?.[rank.rank] ?? 0);
    const suitTemplateScore =
      suit.suit === null ? 0 : (suit.scores?.[suit.suit] ?? 0);
    const rankTemplateConfident =
      rank.rank !== null &&
      rankTemplateScore >= 0.72 &&
      rank.confidence >= 0.55;
    const rankTemplateRawScore = Number(
      rank.raw.split("template:")[1]?.split(":")[0] ?? 0,
    );
    const neuralRankDominant =
      session.sourceProfile.id === "microsoft-solitaire-desktop" &&
      neural !== null &&
      neural.rankConfidence >= 0.9 &&
      neural.rankConfidence > rankTemplateRawScore + 0.25;
    const suitTemplateConfident =
      suit.suit !== null &&
      suitTemplateScore >= 0.6 &&
      suit.confidence >= 0.5;
    const rankScores =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
        ? Array.from({ length: RANK_LABELS.length }, (_value, rankIndex) =>
            rankIndex === exemplar.rank ? 1 : 0,
          )
        : fuseCandidateScores(
            rank.scores,
            neural?.rankScores,
            rankTemplateConfident ? 0.08 : 0.9,
            RANK_LABELS.length,
          );
    const suitScores =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
        ? Array.from({ length: SUITS.length }, (_value, suitIndex) =>
            suitIndex === exemplar.suit ? 1 : 0,
          )
        : fuseCandidateScores(
            suit.scores,
            neural?.suitScores,
            suitTemplateConfident ? 0.08 : 0.9,
            SUITS.length,
          );
    const neuralRank = neural?.rank ?? null;
    const neuralSuit = neural?.suit ?? null;
    const bestRank = rankScores.reduce(
      (best, score, index) => (score > rankScores[best] ? index : best),
      0,
    );
    const bestSuit = suitScores.reduce(
      (best, score, index) => (score > suitScores[best] ? index : best),
      0,
    );
    const fusedRank =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
      ? exemplar.rank
      : rankTemplateConfident
      ? neuralRankDominant
        ? neural?.rank ?? rank.rank
        : rank.rank
      : neuralRank ?? rank.rank ?? bestRank;
    const allowNeuralSuitOverride = shouldAllowNeuralSuitOverride(
      rankTemplateConfident,
      templateSuitTopScore,
      rank.rank,
      neuralRank,
      session.sourceProfile.id === "microsoft-solitaire-desktop"
        ? 0.75
        : 0.9,
    ) &&
      !(
        suit.raw?.startsWith("vote:") &&
        (suit.suit === 0 || suit.suit === 3)
      );
    const fusedSuit =
      exemplar !== null &&
      exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
      ? exemplar.suit
      : suitTemplateConfident && neural
      ? (neuralSuit !== null &&
          neural.suitConfidence >= 0.75 &&
          allowNeuralSuitOverride)
        ? neuralSuit
        : suit.suit
      : neuralSuit ?? suit.suit ?? bestSuit;
    const guess: CardGuess = {
      rank: fusedRank,
      suit: fusedSuit,
      confidence:
        exemplar !== null &&
        exemplar.confidence >= SOLITAIRE_EXEMPLAR_MIN_CONFIDENCE
        ? exemplar.confidence
        : neural
        ? rankTemplateConfident && suitTemplateConfident
          ? (rank.confidence + suit.confidence) / 2
          : Math.max(
              rankTemplateConfident
                ? rank.confidence
                : neural.rankConfidence,
              suitTemplateConfident
                ? suit.confidence
                : neural.suitConfidence,
            )
        : rank.confidence * 0.75 + suit.confidence * 0.25,
      kind: "tableau",
      rankScores,
      suitScores,
      column: columnIndex,
      index: cardIndex,
      cropRect: rank.cropRect ?? cropRect,
    };
    guesses.push(guess);
    session.diagnostics?.addCrop({
      id: `tableau-rank-${columnIndex}-${cardIndex}`,
      kind: "tableau-rank",
      rect: rank.cropRect ?? cropRect,
      column: columnIndex,
      row: cardIndex,
      prediction: {
        card: diagnosticCardLabel(guess.rank, guess.suit),
        rank: guess.rank === null ? null : RANK_LABELS[guess.rank],
        suit: guess.suit === null ? null : SUITS[guess.suit],
        confidence: guess.confidence,
        raw: [
          rank.raw,
          suit.raw,
          neural
            ? `onnx:${neural.modelVersion}:${neural.executionProvider}:${neural.rankTopK.map((candidate) => `${candidate.label}=${candidate.score.toFixed(3)}`).join(",")}|${neural.suitTopK.map((candidate) => `${candidate.label}=${candidate.score.toFixed(3)}`).join(",")}`
            : "",
          exemplar
            ? `exemplar:${cardCode(exemplar.card)}:${exemplar.distance.toFixed(3)}:${exemplar.confidence.toFixed(3)}`
            : "",
        ]
          .filter(Boolean)
          .join("|"),
        rankScores: guess.rankScores,
        suitScores: guess.suitScores,
      },
      notes: neural
        ? [
            `ONNX color constraint: ${neural.color}.`,
            `ONNX corner crop: ${crops[cropIndex].cornerRect.x.toFixed(1)},${crops[cropIndex].cornerRect.y.toFixed(1)},${crops[cropIndex].cornerRect.width.toFixed(1)},${crops[cropIndex].cornerRect.height.toFixed(1)}.`,
            `Rank candidates: ${neural.rankTopK.map((candidate) => candidate.label).join(", ")}.`,
            `Suit candidates: ${neural.suitTopK.map((candidate) => candidate.label).join(", ")}.`,
          ]
        : ["ONNX classifier unavailable; template and OCR fallback used."],
    });
    recognized += guess.rank === null ? 0 : 1;
    session.progress({
      label: `Reading tableau cards (${recognized}/${total} ranks)`,
      progress: 0.3 + (guesses.length / Math.max(1, total)) * 0.55,
    });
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
    for (let cardIndex = 0; cardIndex < 13; cardIndex += 1) {
      const guess = classifyRankTemplate(
        session,
        sourceRectForCard(session, column, cardIndex, geometry),
      );
      const score = Number(guess.raw.split(":")[1] ?? 0);
      columnScores.push({ rank: guess.rank, score });
      if (guess.rank !== null && score >= 0.8) {
        count = cardIndex + 1;
      } else {
        break;
      }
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
  let foundationCards = 0;
  let freeCellCards = 0;
  for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
    const topIndex = geometry.foundationsFirst
      ? slot
      : FREE_CELL_COUNT + slot;
    const card = topRow.cards[topIndex];
    const rank = trustedFoundationRank(card);
    if (rank !== null) {
      foundationCards += rank + 1;
    }
  }
  for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
    const topIndex = geometry.foundationsFirst
      ? FOUNDATION_COUNT + cell
      : cell;
    if (topRow.occupied[topIndex]) {
      freeCellCards += 1;
    }
  }
  const target = CARD_COUNT - foundationCards - freeCellCards;
  let total = geometry.tableauCounts.reduce((sum, count) => sum + count, 0);
  if (geometry.localization && Math.abs(target - total) > 2) {
    return;
  }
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

function assignCards(
  guesses: CardGuess[],
  topRow: TopRowGuess,
  deck: Card[],
  geometry: BoardGeometry,
): {
  snapshot: PositionSnapshot | null;
  reviewPosition: EditorPosition;
  complete: boolean;
  recognizedCards: number;
  confidence: number;
  warnings: string[];
  decisions: CardDecoderDecision[];
  foundationDecisions: FoundationDecoderDecision[];
} {
  const warnings: string[] = [];
  const byPosition = new Map<string, CardGuess>();
  for (const guess of guesses) {
    byPosition.set(`${guess.column}:${guess.index}`, guess);
  }

  const foundationNodes: FoundationDecoderObservation[] = [];
  for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
    const topIndex = geometry.foundationsFirst ? slot : FREE_CELL_COUNT + slot;
    const cardGuess = topRow.cards[topIndex];
    if (cardGuess?.rank == null) {
      continue;
    }
    const suit = geometry.foundationOrder[slot];
    foundationNodes.push({
      id: `foundation-${slot}`,
      slot,
      suit,
      observedRank: cardGuess.rank,
      observedSuit: suit,
      rankScores: cardGuess.rankScores,
      suitScores: cardGuess.suitScores,
      confidence: cardGuess.confidence,
    });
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

  const decoderNodes: CardDecoderNode[] = [
    ...guesses.map((guess): CardDecoderNode => ({
      id: `tableau-${guess.column}-${guess.index}`,
      kind: "tableau",
      column: guess.column,
      row: guess.index,
      observedRank: guess.rank,
      observedSuit: guess.suit,
      rankScores: guess.rankScores,
      suitScores: guess.suitScores,
      confidence: guess.confidence,
    })),
    ...freeCellGuesses.map((guess): CardDecoderNode => ({
      id: `freecell-${guess.index}`,
      kind: "freecell",
      slot: guess.index,
      observedRank: guess.rank,
      observedSuit: guess.suit,
      rankScores: guess.rankScores,
      suitScores: guess.suitScores,
      confidence: guess.confidence,
    })),
  ];
  let decoded = decodeCardsGlobally({
    deck,
    nodes: decoderNodes,
    foundationNodes,
  });
  const directOpeningCards = guesses.map((guess) =>
    guess.rank !== null && guess.suit !== null
      ? cardFromParts(guess.rank, guess.suit)
      : null,
  );
  if (
    topRow.occupied.every((occupied) => !occupied) &&
    directOpeningCards.length === CARD_COUNT &&
    directOpeningCards.every(
      (card): card is Card => card !== null && deck.includes(card),
    ) &&
    new Set(directOpeningCards).size === CARD_COUNT
  ) {
    decoded = {
      ...decoded,
      placements: guesses.map((guess, index) => ({
        id: `tableau-${guess.column}-${guess.index}`,
        kind: "tableau",
        column: guess.column,
        row: guess.index,
        proposedCard: directOpeningCards[index]!,
        selectedCard: directOpeningCards[index]!,
        confidence: guess.confidence,
        margin: 1,
        status: "accepted",
        reason: "accepted from a unique one-of-each-card opening assignment",
        alternatives: [],
      })),
      foundations: [],
      foundationCounts: [0, 0, 0, 0],
      unknownCards: [],
      complete: true,
      score: 1,
      warnings: [],
    };
  }
  const foundations = [...decoded.foundationCounts];
  const freeCells: Array<Card | null> = Array(FREE_CELL_COUNT).fill(null);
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

  const acceptedPlacements = decoded.placements.filter(
    (decision) => decision.status === "accepted",
  );
  for (const decision of acceptedPlacements) {
    if (decision.kind === "freecell" && decision.slot !== undefined) {
      freeCells[decision.slot] = decision.selectedCard!;
    } else if (
      decision.kind === "tableau" &&
      decision.column !== undefined &&
      decision.row !== undefined
    ) {
      columns[decision.column][decision.row] = decision.selectedCard!;
    }
  }

  const acceptedCardValues = new Set<Card>(
    acceptedPlacements.flatMap((decision) =>
      decision.selectedCard === null ? [] : [decision.selectedCard],
    ),
  );
  const acceptedFoundationCounts = decoded.foundations
    .filter((decision) => decision.status === "accepted")
    .reduce(
      (counts, decision) => {
        counts[decision.suit] = Math.max(
          counts[decision.suit],
          decision.selectedTopRank + 1,
        );
        return counts;
      },
      [0, 0, 0, 0],
    );
  for (let suit = 0; suit < 4; suit += 1) {
    for (let rank = 0; rank < foundations[suit]; rank += 1) {
      acceptedCardValues.add(cardFromParts(rank, suit));
    }
  }
  const remainingCards = deck.filter((card) => !acceptedCardValues.has(card));
  const recognizedCards =
    acceptedFoundationCounts.reduce((sum, count) => sum + count, 0) +
    acceptedPlacements.length;

  if (remainingCards.length > 0) {
    warnings.push(
      `${remainingCards.length} card${remainingCards.length === 1 ? "" : "s"} could not be placed from the image.`,
    );
  }
  warnings.push(...decoded.warnings);

  const snapshot = { columns, freeCells, foundations };
  let structurallyComplete = false;
  try {
    GameState.fromSnapshot(snapshot);
    structurallyComplete = remainingCards.length === 0;
  } catch (error) {
    warnings.push(
      error instanceof Error
        ? `The detected position is incomplete: ${error.message}`
        : "The detected position is incomplete.",
    );
  }

  const uncertainCardValues = decoded.unknownCards.filter(
    (card) =>
      !acceptedPlacements.some(
        (decision) => decision.selectedCard === card,
      ),
  );
  const complete =
    decoded.complete &&
    structurallyComplete &&
    recognizedCards === CARD_COUNT;
  const reviewPosition = buildPartialReviewPosition({
    deck,
    columns,
    freeCells,
    knownFoundations: foundations,
    uncertainCards: uncertainCardValues,
  });
  const unknownCount = reviewPosition.unknownCards?.length ?? 0;
  if (!complete) {
    warnings.push(
      unknownCount > 0
        ? `${unknownCount} unresolved card${unknownCount === 1 ? " is" : "s are"} staged as unknown in the foundations for review.`
        : "Some unresolved card positions need review; use the foundation staging area to complete the position.",
    );
  }

  const confidenceValues = [
    ...decoded.placements.map((decision) => decision.confidence),
    ...decoded.foundations.map((decision) => decision.confidence),
  ];
  const averageConfidence =
    confidenceValues.length === 0
      ? 0.55
      : confidenceValues.reduce((sum, value) => sum + value, 0) /
        confidenceValues.length;
  return {
    snapshot: complete ? snapshot : null,
    reviewPosition,
    complete,
    recognizedCards,
    confidence: clamp(averageConfidence, 0.25, 0.9),
    warnings,
    decisions: decoded.placements,
    foundationDecisions: decoded.foundations,
  };
}

function recordCardDecoderDiagnostics(
  session: OcrSession,
  guesses: readonly CardGuess[],
  topRow: TopRowGuess,
  geometry: BoardGeometry,
  placements: readonly CardDecoderDecision[],
  foundations: readonly FoundationDecoderDecision[],
): void {
  if (!session.diagnostics) {
    return;
  }
  const allDecisionCrops: Array<{
    id: string;
    kind: "tableau-rank" | "top-rank";
    rect: RecognitionRect;
    column?: number;
    row?: number;
    slot?: number;
    decision:
      | CardDecoderDecision
      | FoundationDecoderDecision;
    proposedRank: number | null;
    proposedSuit: number | null;
  }> = [];
  const guessById = new Map<string, CardGuess>();
  for (const guess of guesses) {
    guessById.set(`tableau-${guess.column}-${guess.index}`, guess);
  }
  for (const decision of placements) {
    const guess = guessById.get(decision.id);
    if (!guess?.cropRect) {
      continue;
    }
    allDecisionCrops.push({
      id: decision.id,
      kind: "tableau-rank",
      rect: guess.cropRect,
      column: decision.column,
      row: decision.row,
      slot: decision.slot,
      decision,
      proposedRank:
        decision.proposedCard === null
          ? null
          : decision.proposedCard % 13,
      proposedSuit:
        decision.proposedCard === null
          ? null
          : Math.floor(decision.proposedCard / 13),
    });
  }
  for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
    const topIndex = geometry.foundationsFirst ? FOUNDATION_COUNT + cell : cell;
    const guess = topRow.cards[topIndex];
    const decision = placements.find(
      (candidate) => candidate.id === `freecell-${cell}`,
    );
    if (!guess?.cropRect || !decision) {
      continue;
    }
    allDecisionCrops.push({
      id: decision.id,
      kind: "top-rank",
      rect: guess.cropRect,
      slot: cell,
      decision,
      proposedRank:
        decision.proposedCard === null
          ? null
          : decision.proposedCard % 13,
      proposedSuit:
        decision.proposedCard === null
          ? null
          : Math.floor(decision.proposedCard / 13),
    });
  }
  for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
    const topIndex = geometry.foundationsFirst ? slot : FREE_CELL_COUNT + slot;
    const guess = topRow.cards[topIndex];
    const decision = foundations.find(
      (candidate) => candidate.id === `foundation-${slot}`,
    );
    if (!guess?.cropRect || !decision) {
      continue;
    }
    allDecisionCrops.push({
      id: decision.id,
      kind: "top-rank",
      rect: guess.cropRect,
      slot,
      decision,
      proposedRank: decision.selectedTopRank,
      proposedSuit: decision.suit,
    });
  }

  for (const crop of allDecisionCrops) {
    const candidates =
      "alternatives" in crop.decision
        ? crop.decision.alternatives.map((candidate) => ({
            card:
              "card" in candidate
                ? diagnosticCardLabel(
                    candidate.card % 13,
                    Math.floor(candidate.card / 13),
                  ) ?? "unknown"
                : diagnosticCardLabel(
                    candidate.rank,
                    crop.decision.suit ?? crop.proposedSuit,
                  ) ?? "unknown",
            score: candidate.score,
            status:
              "rank" in candidate
                ? crop.decision.status
                : candidate.status,
            reason:
              "rank" in candidate
                ? crop.decision.status === "accepted"
                  ? "selected foundation top rank"
                  : "foundation top rank left unknown for review"
                : candidate.reason,
          }))
        : [];
    session.diagnostics.addCrop({
      id: `decode-${crop.id}`,
      kind: crop.kind,
      rect: crop.rect,
      column: crop.column,
      row: crop.row,
      slot: crop.slot,
      prediction: {
        card: diagnosticCardLabel(crop.proposedRank, crop.proposedSuit),
        rank:
          crop.proposedRank === null
            ? null
            : RANK_LABELS[crop.proposedRank],
        suit:
          crop.proposedSuit === null ? null : SUITS[crop.proposedSuit],
        confidence: crop.decision.confidence,
        raw: "global-constrained-decoder",
        decision: {
          status: crop.decision.status,
          reason: crop.decision.reason,
          confidence: crop.decision.confidence,
          margin: crop.decision.margin,
        },
        candidates,
      },
      notes: [
        crop.decision.reason,
        ...candidates
          .slice(0, 4)
          .map(
            (candidate) =>
              `${candidate.card} (${candidate.score.toFixed(3)}): ${candidate.reason}`,
          ),
      ],
    });
  }
}

function classifyHeader(
  text: string,
  gameNumber: number | null,
  sourceProfile: ImageSourceProfile,
): string {
  if (sourceProfile.id !== "generic") {
    return gameNumber === null
      ? sourceProfile.appName
      : `${sourceProfile.appName} #${gameNumber}`;
  }
  const lower = text.toLowerCase();
  if (/solitaired/.test(lower)) {
    return gameNumber === null
      ? "Solitaired FreeCell"
      : `Solitaired FreeCell #${gameNumber}`;
  }
  if (/freecell\.game|freecell game/.test(lower)) {
    return gameNumber === null
      ? "Freecell.game FreeCell"
      : `Freecell.game FreeCell #${gameNumber}`;
  }
  if (/casual games|microsoft/.test(lower) || gameNumber !== null) {
    return gameNumber === null
      ? "Microsoft Solitaire Collection FreeCell"
      : `Microsoft Solitaire Collection FreeCell #${gameNumber}`;
  }
  return "FreeCell";
}

export async function recognizeGameImage(
  file: File,
  progress: (update: ImageImportProgress) => void = () => {},
  options: ImageRecognitionOptions = {},
): Promise<ImageRecognitionResult> {
  try {
    // The template path is the primary recognizer. The detailed OCR pipeline
    // remains available as a fallback and whenever diagnostics were requested.
    if (!options.diagnostics) {
      const templateResult = await recognizeGameImageWithTemplates(file, progress);
      if (templateResult) {
        return templateResult;
      }
      progress({
        label: "Retrying with the detailed recognizer",
        progress: 0.2,
      });
    }
    return await recognizeGameImageInternal(file, progress, options);
  } catch (error) {
    throw new Error(formatImageRecognitionError(error), { cause: error });
  }
}

/**
 * Lightweight template-matching recognizer. It runs entirely in Web Workers:
 * geometry comes from board templates derived from known screenshots, cards are
 * matched against reference strips extracted from those same screenshots, and
 * FreeCell deck constraints resolve or flag uncertain results.
 */
async function recognizeGameImageWithTemplates(
  file: File,
  progress: (update: ImageImportProgress) => void,
): Promise<ImageRecognitionResult | null> {
  if (typeof Worker === "undefined" || typeof createImageBitmap === "undefined") {
    return null;
  }
  try {
    progress({ label: "Identifying the board template", progress: 0.08 });
    const templateUrl = new URL(
      "recognition/templates/ms-solitaire.v1.json",
      document.baseURI,
    ).href;
    const run = await runTemplateRecognition(file, templateUrl);
    if (run.analysis.templateConfidence < 0.45) {
      return null;
    }
    const response = await fetch(templateUrl, { cache: "force-cache" });
    if (!response.ok) {
      return null;
    }
    const templates = decodeRecognitionTemplateFile(
      await response.json(),
    ).templates;
    const template = templates.find(
      (candidate) => candidate.id === run.analysis.templateId,
    );
    if (!template) {
      return null;
    }
    progress({ label: "Validating the deck", progress: 0.9 });
    const recognition = finalizeRecognition(
      template,
      run.analysis.templateConfidence,
      run.analysis.specs,
      run.candidates,
    );
    const columns = recognition.tableaus.map((column) =>
      column.map(parseCard),
    );
    const freeCells = recognition.freeCells.map((token) =>
      token === null ? null : parseCard(token),
    );
    const foundations = recognition.foundations.map((pile) =>
      pile.map(parseCard),
    );
    const deck = [
      ...columns.flat(),
      ...freeCells.filter((card): card is Card => card !== null),
      ...foundations.flat(),
    ];
    if (deck.length < 40) {
      return null;
    }
    const uncertainCards: Card[] = [];
    for (const entry of recognition.uncertain) {
      const token = entry.split(" ")[0];
      if (/^(10|[A2-9JQK])[CDHS]$/.test(token)) {
        uncertainCards.push(parseCard(token));
      }
    }
    let snapshot: PositionSnapshot | null = null;
    try {
      snapshot = GameState.fromSnapshot({
        columns,
        freeCells,
        foundations: foundations.map((pile) => pile.length),
      }).toSnapshot();
    } catch {
      snapshot = null;
    }
    const reviewPosition = buildPartialReviewPosition({
      deck: [...new Set(deck)],
      columns,
      freeCells,
      knownFoundations: foundations.map((pile) => pile.length),
      // If the deck resolved to a legal position, keep every recognized card
      // in the review board; uncertain labels are reported as warnings.
      uncertainCards: snapshot === null ? uncertainCards : [],
    });
    const profile = IMAGE_SOURCE_PROFILES["microsoft-solitaire-desktop"];
    const sourceProfile: SourceProfileMatch = {
      profile,
      confidence: Math.max(0.6, recognition.templateConfidence),
      method: "theme-and-aspect",
      reason: `Matched the board template ${recognition.templateLabel}.`,
    };
    const warnings = [...recognition.warnings];
    if (snapshot === null) {
      warnings.push(
        "The recognized deck did not resolve to a complete, legal position.",
      );
    }
    progress({ label: "Recognized the board", progress: 1 });
    return {
      gameName: "Microsoft Solitaire Collection FreeCell",
      gameNumber: null,
      imageWidth: run.analysis.width,
      imageHeight: run.analysis.height,
      tableauCounts: recognition.tableaus.map((column) => column.length),
      snapshot,
      reviewPosition,
      isPartial: snapshot === null,
      confidence: recognition.templateConfidence,
      recognizedCards: deck.length,
      usedOpeningLayout: false,
      sourceProfile,
      warnings,
    };
  } catch {
    return null;
  }
}

async function recognizeGameImageInternal(
  file: File,
  progress: (update: ImageImportProgress) => void,
  options: ImageRecognitionOptions,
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
  options.diagnostics?.setImage({
    width: bitmap.width,
    height: bitmap.height,
    analysisWidth,
    analysisHeight,
  });
  const warnings: string[] = [];

  let worker: Worker | null = null;
  try {
    progress({ label: "Recognizing the FreeCell app", progress: 0.03 });
    let sourceProfile = detectImageSourceProfile({
      width: bitmap.width,
      height: bitmap.height,
      headerText: "",
      theme: estimateSourceTheme(buffer),
      greenBackground: buffer.greenBackground,
    });
    worker = await createLocalOcrWorker(progress);
    const session: OcrSession = {
      worker,
      buffer,
      source: bitmap,
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
      analysisWidth,
      analysisHeight,
      sourceProfile: sourceProfile.profile,
      progress,
      diagnostics: options.diagnostics,
    };
    progress({ label: "Recognizing the game header", progress: 0.18 });
    const header = await recognizeHeader(session);
    progress({ label: "Matching the app layout profile", progress: 0.29 });
    sourceProfile = detectImageSourceProfile({
      width: bitmap.width,
      height: bitmap.height,
      headerText: header.text,
      theme: estimateSourceTheme(buffer),
      greenBackground: buffer.greenBackground,
    });
    session.sourceProfile = sourceProfile.profile;
    options.diagnostics?.setSourceProfile({
      id: sourceProfile.profile.id,
      confidence: sourceProfile.confidence,
      method: sourceProfile.method,
      reason: sourceProfile.reason,
    });
    let genericLayout: GenericOcrLayout | null = null;
    if (sourceProfile.profile.id === "generic") {
      progress({
        label: "Finding card positions from OCR",
        progress: 0.31,
      });
      const pairs = await detectGenericOcrPairs(session);
      genericLayout = makeGenericOcrLayout(pairs, session);
    }
    let usedGenericOcrLayout = false;
    let geometry: BoardGeometry;
    if (genericLayout) {
      try {
        geometry = detectBoardGeometry(
          buffer,
          sourceProfile.profile,
          genericLayout.hints,
        );
        applyGenericOcrLayout(geometry, genericLayout);
        usedGenericOcrLayout = true;
      } catch {
        geometry = detectBoardGeometry(buffer, sourceProfile.profile);
      }
    } else {
      geometry = detectBoardGeometry(buffer, sourceProfile.profile);
    }
    const totalTableauCards = geometry.tableauCounts.reduce(
      (sum, count) => sum + count,
      0,
    );
    refineIosTableauCounts(session, geometry);
    recordGeometryDiagnostics(session, geometry);
    const gameName = classifyHeader(
      header.text,
      header.gameNumber,
      sourceProfile.profile,
    );

    if (
      header.gameNumber !== null &&
      isOpeningShape(geometry.tableauCounts, geometry.topSlotsOccupied)
    ) {
      progress({ label: "Matching the game's opening layout", progress: 0.82 });
      const snapshot = openingMicrosoftSnapshot(header.gameNumber);
      return {
        gameName,
        gameNumber: header.gameNumber,
        imageWidth: bitmap.width,
        imageHeight: bitmap.height,
        tableauCounts: geometry.tableauCounts,
        snapshot,
        reviewPosition: buildPartialReviewPosition({
          deck: deckForGame(header.gameNumber),
          columns: snapshot.columns,
          freeCells: snapshot.freeCells,
          knownFoundations: snapshot.foundations,
        }),
        isPartial: false,
        confidence: 0.98,
        recognizedCards: 52,
        usedOpeningLayout: true,
        sourceProfile,
        warnings: [],
        diagnostics: options.diagnostics?.snapshot(),
      };
    }

    if (totalTableauCards > 52) {
      warnings.push("More than 52 tableau cards were detected; review the card counts.");
    }
    progress({ label: "Reading the visible cards", progress: 0.3 });
    const topRow =
      usedGenericOcrLayout && genericLayout?.topRow
        ? genericLayout.topRow
        : await recognizeTopRow(session, geometry);
    reconcileTableauCardTotal(geometry, topRow);
    const cardGuesses = await recognizeTableauCards(session, geometry);
    const deck = deckForGame(header.gameNumber);
    let assigned: ReturnType<typeof assignCards>;
    try {
      assigned = assignCards(cardGuesses, topRow, deck, geometry);
    } catch (error) {
      const fallbackColumns: Card[][] = Array.from(
        { length: TABLEAU_COLUMN_COUNT },
        () => [],
      );
      const guessesByColumn = new Map<number, CardGuess[]>();
      for (const guess of cardGuesses) {
        if (guess.column === undefined || guess.rank === null || guess.suit === null) {
          continue;
        }
        const column = guessesByColumn.get(guess.column) ?? [];
        column.push(guess);
        guessesByColumn.set(guess.column, column);
      }
      for (const [columnIndex, columnGuesses] of guessesByColumn) {
        fallbackColumns[columnIndex] = columnGuesses
          .sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
          .map((guess) => cardFromParts(guess.rank!, guess.suit!));
      }

      const fallbackFreeCells: Array<Card | null> = Array(FREE_CELL_COUNT).fill(null);
      for (let cell = 0; cell < FREE_CELL_COUNT; cell += 1) {
        const topIndex = geometry.foundationsFirst ? FOUNDATION_COUNT + cell : cell;
        const guess = topRow.cards[topIndex];
        if (
          topRow.occupied[topIndex] &&
          guess?.rank !== null &&
          guess?.rank !== undefined &&
          guess.suit !== null &&
          guess.suit !== undefined
        ) {
          fallbackFreeCells[cell] = cardFromParts(guess.rank, guess.suit);
        }
      }

      const fallbackFoundations = [0, 0, 0, 0];
      for (let slot = 0; slot < FOUNDATION_COUNT; slot += 1) {
        const topIndex = geometry.foundationsFirst ? slot : FREE_CELL_COUNT + slot;
        const guess = topRow.cards[topIndex];
        const rank = trustedFoundationRank(guess);
        if (rank !== null) {
          fallbackFoundations[geometry.foundationOrder[slot]] = rank + 1;
        }
      }

      const reviewPosition = buildPartialReviewPosition({
        deck,
        columns: fallbackColumns,
        freeCells: fallbackFreeCells,
        knownFoundations: fallbackFoundations,
      });
      const recognizedCards =
        fallbackFoundations.reduce((sum, count) => sum + count, 0) +
        reviewPosition.columns.flat().length +
        reviewPosition.freeCells.filter((card) => card !== null).length;
      assigned = {
        snapshot: null,
        reviewPosition,
        complete: false,
        recognizedCards,
        confidence: 0.35,
        warnings: [
          error instanceof Error
            ? `Card assignment was incomplete: ${error.message}`
            : "Card assignment was incomplete.",
          "Unresolved cards are staged as unknown in the foundations for review.",
        ],
        decisions: [],
        foundationDecisions: [],
      };
    }
    recordCardDecoderDiagnostics(
      session,
      cardGuesses,
      topRow,
      geometry,
      assigned.decisions,
      assigned.foundationDecisions,
    );
    const detectedAnyCards =
      cardGuesses.length > 0 || topRow.occupied.some(Boolean);
    if (assigned.recognizedCards === 0 && !detectedAnyCards) {
      throw new Error(
        "The game board could not be recognized. Import just the game window, not the whole screen.",
      );
    }

    return {
      gameName,
      gameNumber: header.gameNumber,
      imageWidth: bitmap.width,
      imageHeight: bitmap.height,
      tableauCounts: geometry.tableauCounts,
      snapshot: assigned.snapshot ? cloneSnapshot(assigned.snapshot) : null,
      reviewPosition: assigned.reviewPosition,
      isPartial: !assigned.complete,
      confidence: assigned.confidence,
      recognizedCards: assigned.recognizedCards,
      usedOpeningLayout: false,
      sourceProfile,
      warnings: [...warnings, ...assigned.warnings],
      diagnostics: options.diagnostics?.snapshot(),
    };
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    bitmap.close();
  }
}
