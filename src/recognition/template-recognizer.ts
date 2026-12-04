import {
  SUITS,
  cardCode,
  parseCard,
  type Card,
} from "../solver/cards";
import type { DecodedTemplate } from "./templates";

export const TEMPLATE_RECOGNIZER_VERSION = "freecell-template-recognizer/v1" as const;

export interface RecognizedCard {
  code: string;
  score: number;
  margin: number;
  uncertain: boolean;
}

export interface TemplateRecognition {
  templateId: string;
  templateLabel: string;
  templateConfidence: number;
  tableaus: string[][];
  freeCells: Array<string | null>;
  /** Indexed C, D, H, S. */
  foundations: string[][];
  cardScores: RecognizedCard[][];
  uncertain: string[];
  warnings: string[];
}

export interface TemplateRecognizerInput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  templates: readonly DecodedTemplate[];
}

interface Column {
  left: number;
  width: number;
}

interface BoardGeometry {
  felt: [number, number, number];
  threshold: number;
  toolbarBottom: number;
  columns: Column[];
  cardWidth: number;
  cardHeight: number;
  tableauTop: number;
  topRowTop: number;
  bottomLimit: number;
}

export interface Candidate {
  code: string;
  score: number;
}

interface Position {
  kind: "tableau" | "freecell" | "foundation";
  column: number;
  index: number;
  slot: number;
  candidates: Candidate[];
}

const MICROSOFT_FOUNDATION_ORDER = [2, 0, 1, 3] as const;
const FACE_THRESHOLD = 110;
const MATCH_SCORE_FLOOR = 0.35;
const UNCERTAIN_SCORE = 0.45;
const UNCERTAIN_MARGIN = 0.015;

export function recognizeWithTemplates(
  input: TemplateRecognizerInput,
): TemplateRecognition {
  if (input.templates.length === 0) {
    throw new Error("No recognition templates are available.");
  }
  const selected = selectTemplate(input);
  const specs = extractPositionSpecs(input, selected.geometry, selected.template);
  const vectors = buildPositionVectors(
    input,
    selected.geometry,
    selected.template,
    specs,
  );
  const candidates = vectors.map((position) =>
    matchPositionVectors(position, selected.template),
  );
  return finalizeRecognition(
    selected.template,
    selected.score,
    specs,
    candidates,
  );
}

export function geometryFromTemplate(
  template: DecodedTemplate,
  width: number,
  height: number,
  felt: [number, number, number],
): BoardGeometry {
  const cardWidth = Math.max(
    8,
    Math.round(template.cardWidthRatio * width),
  );
  const cardHeight = Math.max(
    8,
    Math.round(cardWidth * template.geometry.tableau.cardAspect),
  );
  const leftRatios = template.geometry.columns.leftRatios;
  const columns = Array.from({ length: 8 }, (_, slot) => ({
    left:
      leftRatios && leftRatios.length === 8
        ? Math.round(leftRatios[slot] * width)
        : Math.round(
            (template.geometry.columns.startRatio +
              slot * template.geometry.columns.pitchRatio) *
              width,
          ),
    width: cardWidth,
  }));
  return {
    felt,
    threshold: FACE_THRESHOLD,
    toolbarBottom: 0,
    columns,
    cardWidth,
    cardHeight,
    tableauTop: Math.round(template.geometry.tableau.topRatio * width),
    topRowTop: Math.round(template.geometry.topRow.topRatio * width),
    bottomLimit: Math.round(height * 0.9),
  };
}

export function measureGeometry(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): BoardGeometry {
  const felt = borderModalColor(data, width, height);
  const threshold = FACE_THRESHOLD;
  const columns = detectColumns(data, width, height, felt);
  // Runs include the card border/shadow; the pitch gives the true card width.
  const pitch = (columns[7].left - columns[0].left) / 7;
  const cardWidth = Math.max(8, Math.round(pitch * 0.702));
  const cardHeight = Math.round(cardWidth * 1.4);
  const detected = detectBoardAnchors(
    data,
    width,
    height,
    felt,
    columns,
    cardHeight,
  );
  const toolbarBottom = detectToolbarBottom(data, width, height, felt);
  const tableauTop = detected.tableauTop ?? Math.round(height * 0.31);
  const topRowTop =
    detected.topRowTop ??
    tableauTop - cardHeight - Math.round(width * 0.015);
  return {
    felt,
    threshold,
    toolbarBottom,
    columns,
    cardWidth,
    cardHeight,
    tableauTop,
    topRowTop,
    bottomLimit: Math.round(height * 0.9),
  };
}

function borderModalColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number] {
  const buckets = new Map<number, number>();
  const left = Math.max(1, Math.round(width * 0.01));
  const right = Math.max(2, Math.round(width * 0.035));
  const top = Math.round(height * 0.12);
  const bottom = Math.round(height * 0.42);
  for (let y = top; y < bottom; y += 2) {
    for (let x = left; x < right; x += 2) {
      const offset = (y * width + x) * 4;
      const key =
        ((data[offset] >> 4) << 8) |
        ((data[offset + 1] >> 4) << 4) |
        (data[offset + 2] >> 4);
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

function feltDistance(
  data: Uint8ClampedArray,
  offset: number,
  felt: readonly number[],
): number {
  return (
    Math.abs(data[offset] - felt[0]) +
    Math.abs(data[offset + 1] - felt[1]) +
    Math.abs(data[offset + 2] - felt[2])
  );
}

function faceFraction(
  data: Uint8ClampedArray,
  width: number,
  felt: readonly number[],
  left: number,
  right: number,
  y: number,
  background: readonly number[] = felt,
): number {
  let hits = 0;
  let samples = 0;
  for (let x = left; x < right; x += 2) {
    samples += 1;
    if (feltDistance(data, (y * width + x) * 4, background) > FACE_THRESHOLD) {
      hits += 1;
    }
  }
  return samples === 0 ? 0 : hits / samples;
}

/**
 * Fraction of a row that looks like a card face: a bright, low-saturation
 * surface (light themes) or a very dark, neutral surface (dark themes). Coloured
 * chrome such as the green toolbar and its buttons is rejected.
 */
function cardLikeFraction(
  data: Uint8ClampedArray,
  width: number,
  left: number,
  right: number,
  y: number,
): number {
  let hits = 0;
  let samples = 0;
  for (let x = left; x < right; x += 2) {
    samples += 1;
    const offset = (y * width + x) * 4;
    const red = data[offset];
    const green = data[offset + 1];
    const blue = data[offset + 2];
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const chroma = max - min;
    const luma = 0.299 * red + 0.587 * green + 0.114 * blue;
    if (
      (luma > 170 && chroma < 45) ||
      (luma < 55 && chroma < 25)
    ) {
      hits += 1;
    }
  }
  return samples === 0 ? 0 : hits / samples;
}

/**
 * Bottom of the title bar + toolbar: the first run of rows that are almost
 * entirely felt. Toolbar buttons and text keep earlier rows busy even when the
 * toolbar background itself matches the felt colour.
 */
function detectToolbarBottom(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  felt: readonly number[],
): number {
  let quiet = 0;
  for (let y = 1; y < Math.round(height * 0.3); y += 1) {
    let feltHits = 0;
    let samples = 0;
    for (let x = 0; x < width; x += 4) {
      samples += 1;
      if (feltDistance(data, (y * width + x) * 4, felt) <= FACE_THRESHOLD) {
        feltHits += 1;
      }
    }
    if (feltHits / samples > 0.92) {
      quiet += 1;
      if (quiet >= 5) {
        return y - quiet + 1;
      }
    } else {
      quiet = 0;
    }
  }
  return Math.round(height * 0.1);
}

interface CardRun {
  top: number;
  bottom: number;
}

/** Runs of rows where at least six columns show a card face. */
function detectBoardAnchors(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  felt: readonly number[],
  columns: readonly Column[],
  cardHeight: number,
): { tableauTop: number | null; topRowTop: number | null } {
  const minimumRun = Math.max(6, Math.round(cardHeight * 0.2));
  const limit = Math.round(height * 0.86);
  const runs: CardRun[] = [];
  let start = -1;
  let gap = 0;
  for (let y = 0; y < limit; y += 1) {
    let active = 0;
    for (const column of columns) {
      if (
        faceFraction(
          data,
          width,
          felt,
          column.left,
          column.left + column.width,
          y,
        ) > 0.4
      ) {
        active += 1;
      }
    }
    if (active >= 6) {
      if (start < 0) {
        start = y;
      }
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      // Card boundaries can dip for a row or two; do not split the board there.
      if (gap > 3) {
        if (y - gap - start >= minimumRun) {
          runs.push({ top: start, bottom: y - gap });
        }
        start = -1;
        gap = 0;
      }
    }
  }
  if (start >= 0 && limit - start >= minimumRun) {
    runs.push({ top: start, bottom: limit });
  }
  if (runs.length === 0) {
    return { tableauTop: null, topRowTop: null };
  }
  const tableau = runs[runs.length - 1];
  const previous = runs.length > 1 ? runs[runs.length - 2] : null;
  const topRowTop =
    previous && tableau.top - previous.bottom < cardHeight * 0.6
      ? previous.top
      : null;
  return { tableauTop: tableau.top, topRowTop };
}

/**
 * Finds the first sustained card band near an expected anchor. Used to correct
 * a template's width-scaled anchors for window chrome that does not scale with
 * the cards.
 */
function refineCardBandTop(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  felt: readonly number[],
  columns: readonly Column[],
  expected: number,
  cardHeight: number,
  span: number,
  minimumColumns: number,
): number | null {
  const minimumRun = Math.max(6, Math.round(cardHeight * 0.15));
  const from = Math.max(0, Math.round(expected - span));
  const to = Math.min(Math.round(height * 0.92), Math.round(expected + span));
  let start = -1;
  let gap = 0;
  for (let y = from; y < to; y += 1) {
    let active = 0;
    for (const column of columns) {
      if (
        faceFraction(
          data,
          width,
          felt,
          column.left,
          column.left + column.width,
          y,
        ) > 0.4
      ) {
        active += 1;
      }
    }
    if (active >= minimumColumns) {
      if (start < 0) {
        start = y;
      }
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > 3) {
        if (y - gap - start >= minimumRun) {
          return start;
        }
        start = -1;
        gap = 0;
      }
    }
  }
  if (start >= 0 && to - start >= minimumRun) {
    return start;
  }
  return null;
}

/** Finds the top-row band near an expected anchor using card colours. */
function refineTopRowTop(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  columns: readonly Column[],
  expected: number,
  cardHeight: number,
  span: number,
  minimumY: number,
): number | null {
  const minimumRun = Math.max(6, Math.round(cardHeight * 0.5));
  const from = Math.max(minimumY + 2, Math.round(expected - span));
  const to = Math.min(
    Math.round(height * 0.6),
    Math.round(expected + span),
  );
  let start = -1;
  let gap = 0;
  const runs: number[] = [];
  for (let y = from; y < to; y += 1) {
    let active = 0;
    for (const column of columns) {
      if (
        cardLikeFraction(
          data,
          width,
          column.left,
          column.left + column.width,
          y,
        ) > 0.35
      ) {
        active += 1;
      }
    }
    if (active >= 1) {
      if (start < 0) {
        start = y;
      }
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > 3) {
        if (y - gap - start >= minimumRun) {
          runs.push(start);
        }
        start = -1;
        gap = 0;
      }
    }
  }
  if (start >= 0 && to - start >= minimumRun) {
    runs.push(start);
  }
  if (runs.length === 0) {
    return null;
  }
  // Prefer the band closest to where the template says the top row should be.
  runs.sort(
    (left, right) =>
      Math.abs(left - expected) - Math.abs(right - expected),
  );
  return runs[0];
}

function detectColumns(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  felt: readonly number[],
): Column[] {
  const from = Math.round(height * 0.3);
  const to = Math.round(height * 0.86);
  const profile = new Uint32Array(width);
  let rows = 0;
  for (let y = from; y < to; y += 2) {
    rows += 1;
    for (let x = 0; x < width; x += 1) {
      if (feltDistance(data, (y * width + x) * 4, felt) > FACE_THRESHOLD) {
        profile[x] += 1;
      }
    }
  }
  const threshold = Math.max(3, Math.floor(rows * 0.35));
  const runs: Array<{ left: number; right: number }> = [];
  let start = -1;
  for (let x = 0; x <= width; x += 1) {
    const active = x < width && profile[x] >= threshold;
    if (active && start < 0) {
      start = x;
    } else if (!active && start >= 0) {
      runs.push({ left: start, right: x });
      start = -1;
    }
  }
  const proportional = proportionalColumns(width);
  const expectedWidth = proportional[0].width;
  const cardRuns = runs.filter(
    (run) =>
      run.right - run.left >= expectedWidth * 0.5 &&
      run.right - run.left <= expectedWidth * 1.6,
  );
  if (cardRuns.length < 4) {
    return proportional;
  }
  return fitColumnLattice(cardRuns, width);
}

function proportionalColumns(width: number): Column[] {
  const cardWidth = Math.round(width * 0.0762);
  const pitch = width * 0.1085;
  const start = width * 0.0806;
  return Array.from({ length: 8 }, (_, slot) => ({
    left: Math.round(start + slot * pitch),
    width: cardWidth,
  }));
}

function fitColumnLattice(
  runs: ReadonlyArray<{ left: number; right: number }>,
  width: number,
): Column[] {
  const measuredWidth =
    [...runs]
      .map((run) => run.right - run.left)
      .sort((a, b) => a - b)[Math.floor(runs.length / 2)] ??
    Math.round(width * 0.0762);
  const pitches: number[] = [];
  for (let first = 0; first < runs.length; first += 1) {
    for (let second = first + 1; second < runs.length; second += 1) {
      const gap = Math.abs(runs[second].left - runs[first].left);
      for (let slots = 1; slots <= 4; slots += 1) {
        const candidate = gap / slots;
        if (
          candidate >= measuredWidth * 0.9 &&
          candidate <= measuredWidth * 1.9
        ) {
          pitches.push(candidate);
        }
      }
    }
  }
  const pitch =
    pitches.sort((a, b) => a - b)[Math.floor(pitches.length / 2)] ??
    width * 0.1085;
  let bestStart = runs[0].left;
  let bestResidual = Number.POSITIVE_INFINITY;
  for (const run of runs) {
    for (let slot = 0; slot < 8; slot += 1) {
      const candidate = run.left - slot * pitch;
      let residual = 0;
      for (const observed of runs) {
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

export function cardColumnBottom(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  felt: readonly number[],
  column: Column,
  tableauTop: number,
  cardHeight: number,
  bottomLimit: number,
): number {
  const sampleX = Math.min(
    width - 1,
    column.left + Math.round(column.width / 2),
  );
  const sampleY = Math.min(height - 1, Math.round(height * 0.88));
  const sampleOffset = (sampleY * width + sampleX) * 4;
  const localFelt =
    feltDistance(data, sampleOffset, felt) < 80
      ? [
          data[sampleOffset],
          data[sampleOffset + 1],
          data[sampleOffset + 2],
        ]
      : felt;
  let bottom = -1;
  let gap = 0;
  for (let y = tableauTop; y < bottomLimit; y += 1) {
    if (
      faceFraction(
        data,
        width,
        felt,
        column.left,
        column.left + column.width,
        y,
        localFelt,
      ) > 0.6
    ) {
      bottom = y;
      gap = 0;
    } else if (bottom >= 0) {
      gap += 1;
      // The board ends at the first real felt gap; anything below is chrome.
      if (gap > cardHeight * 0.4) {
        break;
      }
    }
  }
  if (bottom < 0) {
    return -1;
  }
  return bottom;
}

function normalizeStrip(
  data: Uint8ClampedArray,
  width: number,
  left: number,
  top: number,
  sampleWidth: number,
  sampleHeight: number,
  targetWidth: number,
  targetHeight: number,
): Float32Array {
  const grayscale = new Float32Array(sampleWidth * sampleHeight);
  for (let y = 0; y < sampleHeight; y += 1) {
    for (let x = 0; x < sampleWidth; x += 1) {
      const offset =
        (Math.min(top + y, Number.MAX_SAFE_INTEGER) * width +
          Math.min(left + x, width - 1)) *
        4;
      grayscale[y * sampleWidth + x] =
        0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    }
  }
  const vector = new Float32Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = ((y + 0.5) * sampleHeight) / targetHeight - 0.5;
    const y0 = Math.floor(sourceY);
    const y1 = y0 + 1;
    const fy = sourceY - y0;
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = ((x + 0.5) * sampleWidth) / targetWidth - 0.5;
      const x0 = Math.floor(sourceX);
      const x1 = x0 + 1;
      const fx = sourceX - x0;
      const sample = (yy: number, xx: number) =>
        grayscale[
          Math.max(0, Math.min(sampleHeight - 1, yy)) * sampleWidth +
            Math.max(0, Math.min(sampleWidth - 1, xx))
        ];
      vector[y * targetWidth + x] =
        sample(y0, x0) * (1 - fx) * (1 - fy) +
        sample(y0, x1) * fx * (1 - fy) +
        sample(y1, x0) * (1 - fx) * fy +
        sample(y1, x1) * fx * fy;
    }
  }
  // Slight blur so decoder-specific JPEG chroma upsampling does not dominate.
  const blurred = new Float32Array(vector.length);
  for (let y = 0; y < targetHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const yy = Math.max(0, Math.min(targetHeight - 1, y + dy));
          const xx = Math.max(0, Math.min(targetWidth - 1, x + dx));
          sum += vector[yy * targetWidth + xx];
          count += 1;
        }
      }
      blurred[y * targetWidth + x] = sum / count;
    }
  }
  vector.set(blurred);
  let mean = 0;
  for (const value of vector) {
    mean += value;
  }
  mean /= vector.length;
  let variance = 0;
  for (const value of vector) {
    variance += (value - mean) * (value - mean);
  }
  const deviation = Math.sqrt(variance / vector.length) || 1;
  for (let index = 0; index < vector.length; index += 1) {
    vector[index] = (vector[index] - mean) / deviation;
  }
  return vector;
}

function correlation(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    sum += a[index] * b[index];
  }
  return sum / length;
}

function stripVector(
  input: TemplateRecognizerInput,
  geometry: BoardGeometry,
  template: DecodedTemplate,
  left: number,
  top: number,
  step: number,
): Float32Array {
  return normalizeStrip(
    input.data,
    input.width,
    left,
    top,
    Math.max(4, Math.round(geometry.cardWidth * 0.6)),
    Math.max(4, Math.round(step)),
    template.referenceWidth,
    template.referenceHeight,
  );
}

interface RankedTemplate {
  template: DecodedTemplate;
  score: number;
  matchScore: number;
  appearanceScore: number;
}

function appearanceScore(
  geometry: BoardGeometry,
  width: number,
  height: number,
  template: DecodedTemplate,
): number {
  const feltDistanceSum =
    Math.abs(geometry.felt[0] - template.appearance.felt[0]) +
    Math.abs(geometry.felt[1] - template.appearance.felt[1]) +
    Math.abs(geometry.felt[2] - template.appearance.felt[2]);
  const feltScore = Math.max(0, 1 - feltDistanceSum / 180);
  const widthRatio = geometry.cardWidth / width;
  const widthScore = Math.max(
    0,
    1 - Math.abs(widthRatio - template.cardWidthRatio) / 0.03,
  );
  const aspect = width / height;
  const aspectScore = Math.max(
    0,
    1 - Math.abs(aspect - template.aspect) / 0.35,
  );
  return 0.45 * feltScore + 0.35 * widthScore + 0.2 * aspectScore;
}

function matchScore(
  input: TemplateRecognizerInput,
  geometry: BoardGeometry,
  template: DecodedTemplate,
): number {
  const step =
    geometry.cardWidth * template.geometry.tableau.stackStepRatio;
  const sampleCounts = [0, 1, 2, 3, 4, 5, 6, 7];
  let total = 0;
  let samples = 0;
  for (const column of sampleCounts) {
    const top = geometry.tableauTop;
    const vector = stripVector(
      input,
      geometry,
      template,
      geometry.columns[column].left,
      top,
      step,
    );
    let best = -1;
    for (const reference of template.references.values()) {
      best = Math.max(best, correlation(vector, reference));
    }
    total += Math.max(0, best);
    samples += 1;
  }
  return samples === 0 ? 0 : total / samples;
}

function rankTemplates(
  input: TemplateRecognizerInput,
  geometry: BoardGeometry,
): RankedTemplate[] {
  const ranked = input.templates.map((template) => {
    const appearance = appearanceScore(
      geometry,
      input.width,
      input.height,
      template,
    );
    const match = appearance > 0.2 ? matchScore(input, geometry, template) : 0;
    // Prefer templates that actually saw every card over ones filled from
    // another screenshot when the match scores are otherwise close.
    const completeness = template.references.size / 52;
    return {
      template,
      score: 0.65 * match + 0.35 * appearance + 0.02 * completeness,
      matchScore: match,
      appearanceScore: appearance,
    };
  });
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export interface PositionSpec {
  kind: "tableau" | "freecell" | "foundation";
  column: number;
  index: number;
  slot: number;
  left: number;
  top: number;
  step: number;
}

export interface VectorsOnly {
  /** The card strip sampled at a few small vertical offsets. */
  vectors: Float32Array[];
}

export interface PositionVectors extends PositionSpec, VectorsOnly {}

export function selectTemplate(input: TemplateRecognizerInput): {
  template: DecodedTemplate;
  score: number;
  geometry: BoardGeometry;
} {
  const provisional = measureGeometry(input.data, input.width, input.height);
  const ranked = rankTemplates(input, provisional);
  const selected = ranked[0];
  if (!selected) {
    throw new Error("No recognition template could be applied to this image.");
  }
  const geometry = geometryFromTemplate(
    selected.template,
    input.width,
    input.height,
    provisional.felt,
  );
  // Template anchors are width ratios, but window chrome can shift the board a
  // few pixels vertically at other window sizes. Refine against the image when
  // the detector finds clear evidence.
  // Refine the template's width-scaled anchors against the actual card bands.
  // The whole board can shift vertically (window chrome does not scale with the
  // cards), so correct the top row locally and keep the template's relative
  // tableau offset.
  geometry.toolbarBottom = provisional.toolbarBottom;
  const anchors = detectBoardAnchors(
    input.data,
    input.width,
    input.height,
    provisional.felt,
    geometry.columns,
    geometry.cardHeight,
  );
  if (anchors.topRowTop !== null) {
    geometry.topRowTop = anchors.topRowTop;
  } else {
    const refinedTopRow = refineTopRowTop(
      input.data,
      input.width,
      input.height,
      geometry.columns,
      geometry.topRowTop,
      geometry.cardHeight,
      geometry.cardHeight * 0.6,
      provisional.toolbarBottom,
    );
    if (refinedTopRow !== null) {
      geometry.topRowTop = refinedTopRow;
    }
  }
  if (anchors.tableauTop !== null) {
    geometry.tableauTop = anchors.tableauTop;
  } else {
    const refinedTableau = refineCardBandTop(
      input.data,
      input.width,
      input.height,
      provisional.felt,
      geometry.columns,
      geometry.tableauTop,
      geometry.cardHeight,
      geometry.cardHeight * 0.6,
      6,
    );
    if (refinedTableau !== null) {
      geometry.tableauTop = refinedTableau;
    }
  }
  return { template: selected.template, score: selected.score, geometry };
}

export function extractPositionSpecs(
  input: TemplateRecognizerInput,
  geometry: BoardGeometry,
  template: DecodedTemplate,
): PositionSpec[] {
  const specs: PositionSpec[] = [];
  // Keep the step fractional and round each card top: rounding the step first
  // accumulates drift down a seven-card column.
  const baseStep = Math.max(
    4,
    geometry.cardWidth * template.geometry.tableau.stackStepRatio,
  );
  const bottoms = geometry.columns.map((column) =>
    cardColumnBottom(
      input.data,
      input.width,
      input.height,
      geometry.felt,
      column,
      geometry.tableauTop,
      geometry.cardHeight,
      geometry.bottomLimit,
    ),
  );
  const countFor = (bottom: number, step: number): number =>
    bottom < 0
      ? 0
      : Math.max(
          1,
          Math.min(
            15,
            Math.round(
              (bottom - geometry.tableauTop - geometry.cardHeight) / step,
            ) + 1,
          ),
        );
  const step = baseStep;
  for (let column = 0; column < 8; column += 1) {
    const count = countFor(bottoms[column], step);
    for (let index = 0; index < count; index += 1) {
      specs.push({
        kind: "tableau",
        column,
        index,
        slot: 0,
        left: geometry.columns[column].left,
        top: geometry.tableauTop + Math.round(index * step),
        step,
      });
    }
  }
  // Free-cell and foundation cards can sit at slightly different heights, so
  // locate each top-row slot's own card edge instead of using one y for all.
  const expectedTop = geometry.topRowTop;
  const windowStart = Math.max(
    0,
    expectedTop - Math.round(geometry.cardHeight * 0.25),
  );
  const windowEnd = Math.min(
    geometry.tableauTop,
    expectedTop + Math.round(geometry.cardHeight * 0.4),
  );
  const minimumRun = Math.max(4, Math.round(geometry.cardHeight * 0.2));
  const topSlotTop = (slot: number): number | null => {
    const left = geometry.columns[slot].left;
    let run = 0;
    for (let y = windowStart; y < windowEnd; y += 1) {
      if (
        faceFraction(
          input.data,
          input.width,
          geometry.felt,
          left,
          left + geometry.cardWidth,
          y,
        ) > 0.45
      ) {
        run += 1;
        if (run >= minimumRun) {
          return y - run + 1;
        }
      } else {
        run = 0;
      }
    }
    return null;
  };
  for (let slot = 0; slot < 4; slot += 1) {
    const top = topSlotTop(slot);
    if (top !== null) {
      specs.push({
        kind: "freecell",
        column: 0,
        index: 0,
        slot,
        left: geometry.columns[slot].left,
        top,
        step,
      });
    }
  }
  for (let slot = 0; slot < 4; slot += 1) {
    const top = topSlotTop(slot + 4);
    if (top !== null) {
      specs.push({
        kind: "foundation",
        column: 0,
        index: 0,
        slot,
        left: geometry.columns[slot + 4].left,
        top,
        step,
      });
    }
  }
  return specs;
}

export function buildPositionVectors(
  input: TemplateRecognizerInput,
  geometry: BoardGeometry,
  template: DecodedTemplate,
  specs: readonly PositionSpec[],
): PositionVectors[] {
  return specs.map((spec) => ({
    ...spec,
    vectors: [0, -1, 1].map((dy) =>
      stripVector(input, geometry, template, spec.left, spec.top + dy, spec.step),
    ),
  }));
}

export function matchPositionVectors(
  position: VectorsOnly,
  template: DecodedTemplate,
): Candidate[] {
  // Pick ONE vertical alignment for the whole card, then score every reference
  // at that alignment. Letting each reference choose its own shift would let a
  // wrong suit win by sliding onto its glyph.
  let bestIndex = 0;
  let bestScore = -1;
  for (let index = 0; index < position.vectors.length; index += 1) {
    for (const reference of template.references.values()) {
      const score = correlation(position.vectors[index], reference);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
  }
  const vector = position.vectors[bestIndex];
  const scored: Candidate[] = [];
  for (const [code, reference] of template.references) {
    scored.push({ code, score: correlation(vector, reference) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4);
}

export function finalizeRecognition(
  template: DecodedTemplate,
  templateScore: number,
  specs: readonly PositionSpec[],
  candidates: ReadonlyArray<readonly Candidate[]>,
): TemplateRecognition {
  const positions: Position[] = specs.map((spec, index) => ({
    kind: spec.kind,
    column: spec.column,
    index: spec.index,
    slot: spec.slot,
    candidates: [...(candidates[index] ?? [])],
  }));
  const resolved = resolveDeck(positions);
  return buildRecognition(
    {
      template,
      score: templateScore,
      matchScore: 0,
      appearanceScore: 0,
    },
    resolved,
  );
}

interface Resolved {
  positions: Position[];
  assignment: Map<Position, Candidate>;
  uncertain: Set<Position>;
}

function resolveDeck(positions: Position[]): Resolved {
  const assignment = new Map<Position, Candidate>();
  const counts = new Map<string, number>();
  const order = [...positions].sort(
    (a, b) => (b.candidates[0]?.score ?? 0) - (a.candidates[0]?.score ?? 0),
  );
  const uncertain = new Set<Position>();

  // The visible card on a foundation implies every lower rank of that suit is
  // underneath it, so those cards must not be placed in a tableau.
  const reserved = new Set<string>();
  for (const position of positions) {
    if (position.kind !== "foundation") {
      continue;
    }
    const visible = position.candidates.find(
      (candidate) => isUsable(candidate.score),
    );
    if (!visible) {
      continue;
    }
    const card = parseCard(visible.code);
    const suit = card % 13 >= 0 ? Math.floor(card / 13) : 0;
    const rank = card % 13;
    for (let lower = 0; lower <= rank; lower += 1) {
      reserved.add(cardCode(suit * 13 + lower));
    }
  }
  const isReserved = (code: string) => reserved.has(code);

  for (const position of order) {
    const foundation = position.kind === "foundation";
    const chosen =
      position.candidates.find(
        (candidate) =>
          (foundation || !isReserved(candidate.code)) &&
          (counts.get(candidate.code) ?? 0) === 0 &&
          isUsable(candidate.score),
      ) ??
      position.candidates.find(
        (candidate) => foundation || !isReserved(candidate.code),
      ) ??
      position.candidates[0];
    if (chosen) {
      assignment.set(position, chosen);
      counts.set(chosen.code, (counts.get(chosen.code) ?? 0) + 1);
      if (!isUsable(chosen.score)) {
        uncertain.add(position);
      }
    }
  }

  // Move the weakest duplicate to an unused, non-reserved card.
  for (let pass = 0; pass < 6; pass += 1) {
    const duplicates = [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([code]) => code);
    if (duplicates.length === 0) {
      break;
    }
    let changed = false;
    for (const code of duplicates) {
      const owners = order
        .filter((position) => assignment.get(position)?.code === code)
        .sort(
          (a, b) =>
            (assignment.get(a)?.score ?? 0) - (assignment.get(b)?.score ?? 0),
        );
      const weakest = owners[0];
      if (!weakest || weakest.kind === "foundation") {
        continue;
      }
      const replacement = weakest.candidates.find(
        (candidate) =>
          candidate.code !== code &&
          !isReserved(candidate.code) &&
          (counts.get(candidate.code) ?? 0) === 0 &&
          isUsable(candidate.score),
      );
      if (replacement) {
        counts.set(code, (counts.get(code) ?? 1) - 1);
        counts.set(replacement.code, 1);
        assignment.set(weakest, replacement);
        uncertain.add(weakest);
        changed = true;
      } else {
        uncertain.add(weakest);
      }
    }
    if (!changed) {
      break;
    }
  }

  for (const position of positions) {
    const chosen = assignment.get(position);
    if (!chosen) {
      continue;
    }
    const top = position.candidates[0];
    const margin = Math.max(
      0,
      chosen.score - (position.candidates[1]?.score ?? chosen.score),
    );
    if (
      chosen.score < UNCERTAIN_SCORE ||
      margin < UNCERTAIN_MARGIN ||
      top?.code !== chosen.code
    ) {
      uncertain.add(position);
    }
  }

  return { positions, assignment, uncertain };
}

function isUsable(score: number): boolean {
  return score >= MATCH_SCORE_FLOOR;
}

function buildRecognition(
  ranked: RankedTemplate,
  resolved: Resolved,
): TemplateRecognition {
  const tableaus: string[][] = Array.from({ length: 8 }, () => []);
  const freeCells: Array<string | null> = [null, null, null, null];
  const foundations: string[][] = [[], [], [], []];
  const cardScores: RecognizedCard[][] = Array.from({ length: 8 }, () => []);
  const uncertain: string[] = [];
  const warnings: string[] = [];
  const foundationRanks = new Map<number, number>();

  for (const position of resolved.positions) {
    const chosen = resolved.assignment.get(position);
    if (!chosen) {
      continue;
    }
    const card = cardCodeToToken(chosen.code);
    if (!card) {
      continue;
    }
    const margin = Math.max(
      0,
      chosen.score - (position.candidates[1]?.score ?? chosen.score),
    );
    const isUncertain = resolved.uncertain.has(position);
    if (position.kind === "tableau") {
      tableaus[position.column][position.index] = card;
      while (cardScores[position.column].length < position.index) {
        cardScores[position.column].push({
          code: "",
          score: 0,
          margin: 0,
          uncertain: true,
        });
      }
      cardScores[position.column][position.index] = {
        code: card,
        score: chosen.score,
        margin,
        uncertain: isUncertain,
      };
    } else if (position.kind === "freecell") {
      freeCells[position.slot] = card;
    } else {
      const expectedSuit = MICROSOFT_FOUNDATION_ORDER[position.slot];
      const actualSuit = Math.floor(parseCard(card) / 13);
      if (actualSuit !== expectedSuit) {
        warnings.push(
          `Foundation slot ${position.slot + 1} read ${card}, which is not the ${SUITS[expectedSuit]} suit.`,
        );
      }
      const rank = parseCard(card) % 13;
      foundationRanks.set(
        actualSuit,
        Math.max(foundationRanks.get(actualSuit) ?? -1, rank),
      );
    }
    if (isUncertain) {
      uncertain.push(`${card} (${position.kind})`);
    }
  }

  for (const [suit, rank] of foundationRanks) {
    foundations[suit] = Array.from({ length: rank + 1 }, (_, lower) =>
      cardCode(suit * 13 + lower),
    );
  }
  if (uncertain.length > 0) {
    warnings.push(
      `${uncertain.length} card${uncertain.length === 1 ? " is" : "s are"} uncertain and should be reviewed.`,
    );
  }

  return {
    templateId: ranked.template.id,
    templateLabel: ranked.template.label,
    templateConfidence: ranked.score,
    tableaus,
    freeCells,
    foundations,
    cardScores,
    uncertain,
    warnings,
  };
}

function cardCodeToToken(code: string): string | null {
  if (!/^(10|[A2-9JQK])[CDHS]$/.test(code)) {
    return null;
  }
  return code;
}

export function recognitionTokens(recognition: TemplateRecognition): {
  columns: Card[][];
  freeCells: Array<Card | null>;
  foundations: Card[][];
} {
  return {
    columns: recognition.tableaus.map((column) => column.map(parseCard)),
    freeCells: recognition.freeCells.map((token) =>
      token === null ? null : parseCard(token),
    ),
    foundations: recognition.foundations.map((pile) => pile.map(parseCard)),
  };
}

export function templateSuitName(suit: number): string {
  return SUITS[suit] ?? "?";
}

