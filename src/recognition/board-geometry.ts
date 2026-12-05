export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CardBlob extends Rect {
  aspect: number;
  pixels: number;
}

export interface TopCardBlob extends CardBlob {
  slot: number;
}

export interface BoardGeometry {
  cardWidth: number;
  cardHeight: number;
  tableauTop: number;
  topRowTop: number;
  tableauPitch: number;
  stackStep: number;
  columnSteps: number[];
  columns: Rect[];
  topSlots: Rect[];
  topCards: TopCardBlob[];
  tableauCounts: number[];
  observedColumns: Array<{
    column: number;
    blob: CardBlob;
  }>;
  confidence: number;
  warnings: string[];
}

const CARD_ASPECT = 259 / 195;
const TABLEAU_PITCH_RATIO = 1.39;
const STACK_STEP_RATIO = 0.39;
const TABLEAU_COUNT = 8;
const TOP_SLOT_COUNT = 8;

interface CoarseMask {
  mask: Uint8Array;
  width: number;
  height: number;
  scale: number;
}

interface RawComponent {
  left: number;
  top: number;
  right: number;
  bottom: number;
  count: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[
    clamp(Math.floor(sorted.length * fraction), 0, sorted.length - 1)
  ];
}

function cardFacePixel(
  image: RgbaImage,
  x: number,
  y: number,
): boolean {
  const offset = (y * image.width + x) * 4;
  if (image.data[offset + 3] < 192) {
    return false;
  }
  const red = image.data[offset];
  const green = image.data[offset + 1];
  const blue = image.data[offset + 2];
  const maximum = Math.max(red, green, blue);
  const minimum = Math.min(red, green, blue);
  const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  return luma > 150 && maximum - minimum < 48;
}

function buildCoarseMask(image: RgbaImage): CoarseMask {
  const scale = Math.max(2, Math.round(image.width / 900));
  const width = Math.floor(image.width / scale);
  const height = Math.floor(image.height / scale);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hits = 0;
      let samples = 0;
      for (let dy = 0; dy < scale; dy += 1) {
        const sourceY = y * scale + dy;
        if (sourceY >= image.height) {
          continue;
        }
        for (let dx = 0; dx < scale; dx += 1) {
          const sourceX = x * scale + dx;
          if (sourceX >= image.width) {
            continue;
          }
          hits += cardFacePixel(image, sourceX, sourceY) ? 1 : 0;
          samples += 1;
        }
      }
      mask[y * width + x] = samples > 0 && hits / samples >= 0.28 ? 1 : 0;
    }
  }
  return { mask, width, height, scale };
}

function dilate(
  mask: Uint8Array,
  width: number,
  height: number,
  iterations: number,
): Uint8Array {
  let current = mask;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = new Uint8Array(current.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (current[y * width + x] === 0) {
          continue;
        }
        const top = Math.max(0, y - 1);
        const bottom = Math.min(height - 1, y + 1);
        const left = Math.max(0, x - 1);
        const right = Math.min(width - 1, x + 1);
        for (let ny = top; ny <= bottom; ny += 1) {
          const row = ny * width;
          for (let nx = left; nx <= right; nx += 1) {
            next[row + nx] = 1;
          }
        }
      }
    }
    current = next;
  }
  return current;
}

function findComponents(
  mask: Uint8Array,
  width: number,
  height: number,
): RawComponent[] {
  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const components: RawComponent[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || visited[start] !== 0) {
      continue;
    }
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    let count = 0;
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
      count += 1;
      const neighbors = [
        index - 1,
        index + 1,
        index - width,
        index + width,
      ];
      for (const neighbor of neighbors) {
        if (
          neighbor < 0 ||
          neighbor >= mask.length ||
          mask[neighbor] === 0 ||
          visited[neighbor] !== 0
        ) {
          continue;
        }
        const neighborX = neighbor % width;
        if (Math.abs(neighborX - x) > 1) {
          continue;
        }
        visited[neighbor] = 1;
        queue[tail++] = neighbor;
      }
    }
    components.push({ left, top, right, bottom, count });
  }
  return components;
}

function refineComponent(
  component: RawComponent,
  mask: Uint8Array,
  width: number,
  scale: number,
): CardBlob | null {
  if (component.count < 20) {
    return null;
  }
  let left = component.right;
  let top = component.bottom;
  let right = component.left;
  let bottom = component.top;
  let pixels = 0;
  for (let y = component.top; y < component.bottom; y += 1) {
    for (let x = component.left; x < component.right; x += 1) {
      if (mask[y * width + x] === 0) {
        continue;
      }
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
      pixels += 1;
    }
  }
  const componentWidth = right - left;
  const componentHeight = bottom - top;
  if (componentWidth <= 0 || componentHeight <= 0) {
    return null;
  }
  return {
    x: left * scale,
    y: top * scale,
    width: componentWidth * scale,
    height: componentHeight * scale,
    aspect: componentWidth / componentHeight,
    pixels: pixels * scale * scale,
  };
}

function findMajorCardBlobs(
  blobs: readonly CardBlob[],
  imageWidth: number,
): {
  cardWidth: number;
  major: CardBlob[];
} | null {
  const candidates = blobs.filter(
    (blob) =>
      blob.width >= imageWidth * 0.025 &&
      blob.aspect > 0.12 &&
      blob.aspect < 0.92 &&
      blob.height >= blob.width * 1.1,
  );
  if (candidates.length === 0) {
    return null;
  }
  const maximumWidth = percentile(
    candidates.map((blob) => blob.width),
    0.95,
  );
  const cardWidth = median(
    candidates
      .map((blob) => blob.width)
      .filter((width) => width >= maximumWidth * 0.8),
  );
  if (cardWidth <= 0) {
    return null;
  }
  const major = candidates.filter(
    (blob) =>
      blob.width >= cardWidth * 0.72 &&
      blob.width <= cardWidth * 1.28 &&
      blob.height >= cardWidth * 1.12,
  );
  return major.length === 0 ? null : { cardWidth, major };
}

function clusterY(
  values: readonly number[],
  tolerance: number,
): number[] {
  if (values.length === 0) {
    return [];
  }
  const sorted = [...values].sort((left, right) => left - right);
  const clusters: { values: number[]; mean: number }[] = [];
  for (const value of sorted) {
    const current = clusters.at(-1);
    if (!current || value - current.values.at(-1)! > tolerance) {
      clusters.push({ values: [value], mean: value });
      continue;
    }
    current.values.push(value);
    current.mean =
      current.values.reduce((total, entry) => total + entry, 0) /
      current.values.length;
  }
  return clusters.map((cluster) => Math.round(cluster.mean));
}

function detectColumnStack(
  image: RgbaImage,
  blob: CardBlob,
  cardWidth: number,
  cardHeight: number,
): { count: number; step: number } | null {
  const left = Math.max(0, Math.floor(blob.x + blob.width * 0.08));
  const right = Math.min(
    image.width,
    Math.ceil(blob.x + blob.width * 0.92),
  );
  const top = Math.max(0, Math.floor(blob.y));
  const bottom = Math.min(image.height, Math.ceil(blob.y + blob.height));
  if (right - left < 8 || bottom - top < 8) {
    return null;
  }
  const peaks: Array<{ y: number; fraction: number }> = [];
  for (let y = top + 1; y < bottom; y += 1) {
    let strong = 0;
    let samples = 0;
    for (let x = left; x < right; x += 2) {
      const offset = (y * image.width + x) * 4;
      const previous = offset - image.width * 4;
      const luma =
        image.data[offset] * 0.2126 +
        image.data[offset + 1] * 0.7152 +
        image.data[offset + 2] * 0.0722;
      const previousLuma =
        image.data[previous] * 0.2126 +
        image.data[previous + 1] * 0.7152 +
        image.data[previous + 2] * 0.0722;
      strong += Math.abs(luma - previousLuma) > 12 ? 1 : 0;
      samples += 1;
    }
    const fraction = strong / Math.max(1, samples);
    if (fraction >= 0.8) {
      peaks.push({ y, fraction });
    }
  }
  if (peaks.length === 0) {
    return null;
  }

  const clustered: Array<{ y: number; fraction: number }> = [];
  const clusterTolerance = Math.max(4, cardWidth * 0.03);
  for (const peak of peaks) {
    const current = clustered.at(-1);
    if (!current || peak.y - current.y > clusterTolerance) {
      clustered.push({ ...peak });
      continue;
    }
    current.y = (current.y + peak.y) / 2;
    current.fraction = Math.max(current.fraction, peak.fraction);
  }

  const minimumGap = cardWidth * 0.18;
  const maximumGap = cardHeight * 0.68;
  const gaps = clustered.flatMap((peak, index) => {
    const next = clustered[index + 1];
    if (!next) {
      return [];
    }
    const gap = next.y - peak.y;
    return gap >= minimumGap && gap <= maximumGap ? [gap] : [];
  });
  if (gaps.length === 0) {
    return { count: 1, step: 0 };
  }
  const step = median(gaps);
  let current = clustered[0].y;
  let expected = current + step;
  let count = 1;
  for (let index = 1; index < clustered.length; index += 1) {
    const peak = clustered[index];
    if (peak.y <= current + step * 0.45) {
      continue;
    }
    if (Math.abs(peak.y - expected) > step * 0.35) {
      if (peak.y > expected + step * 0.35) {
        break;
      }
      continue;
    }
    current = peak.y;
    count += 1;
    expected = current + step;
  }
  return {
    count,
    step: count <= 1 ? 0 : Math.max(0, (current - clustered[0].y) / (count - 1)),
  };
}

function fitTableauLattice(
  observedX: readonly number[],
  imageWidth: number,
  cardWidth: number,
): {
  base: number;
  pitch: number;
  slots: number[];
  residual: number;
} {
  const priorPitch = cardWidth * TABLEAU_PITCH_RATIO;
  let best:
    | {
        base: number;
        pitch: number;
        slots: number[];
        residual: number;
      }
    | null = null;
  for (
    let pitch = cardWidth * 1.2;
    pitch <= cardWidth * 1.58;
    pitch += Math.max(0.25, cardWidth * 0.002)
  ) {
    const centeredBase = (imageWidth - (7 * pitch + cardWidth)) / 2;
    const slots = observedX.map((x) =>
      clamp(Math.round((x - centeredBase) / pitch), 0, 7),
    );
    const uniqueSlots = new Set(slots);
    let residual = 0;
    for (let index = 0; index < observedX.length; index += 1) {
      residual += Math.abs(
        observedX[index] - (centeredBase + slots[index] * pitch),
      );
    }
    residual /= Math.max(1, observedX.length);
    residual +=
      (observedX.length - uniqueSlots.size) * cardWidth * 0.75 +
      Math.abs(pitch - priorPitch) * 0.08;
    if (!best || residual < best.residual) {
      best = { base: centeredBase, pitch, slots, residual };
    }
  }
  if (!best) {
    const base = (imageWidth - (7 * priorPitch + cardWidth)) / 2;
    return { base, pitch: priorPitch, slots: observedX.map(() => 0), residual: 0 };
  }

  if (observedX.length >= 2) {
    const meanSlot =
      best.slots.reduce((total, slot) => total + slot, 0) /
      best.slots.length;
    const meanX =
      observedX.reduce((total, x) => total + x, 0) / observedX.length;
    let covariance = 0;
    let variance = 0;
    for (let index = 0; index < observedX.length; index += 1) {
      const slotDelta = best.slots[index] - meanSlot;
      covariance += slotDelta * (observedX[index] - meanX);
      variance += slotDelta * slotDelta;
    }
    if (variance > 0) {
      const fittedPitch = clamp(
        covariance / variance,
        cardWidth * 1.2,
        cardWidth * 1.58,
      );
      const fittedBase = meanX - meanSlot * fittedPitch;
      const slots = observedX.map((x) =>
        clamp(Math.round((x - fittedBase) / fittedPitch), 0, 7),
      );
      let residual = 0;
      for (let index = 0; index < observedX.length; index += 1) {
        residual += Math.abs(
          observedX[index] - (fittedBase + slots[index] * fittedPitch),
        );
      }
      best = {
        base: fittedBase,
        pitch: fittedPitch,
        slots,
        residual: residual / observedX.length,
      };
    }
  }
  return best;
}

function inferCounts(
  columnBlobs: ReadonlyArray<CardBlob | null>,
  cardWidth: number,
  cardHeight: number,
): {
  counts: number[];
  step: number;
  columnSteps: number[];
  residual: number;
} {
  let best = {
    counts: columnBlobs.map(() => 0),
    step: cardWidth * STACK_STEP_RATIO,
    columnSteps: columnBlobs.map(() => cardWidth * STACK_STEP_RATIO),
    residual: Number.POSITIVE_INFINITY,
  };
  for (
    let step = cardWidth * 0.2;
    step <= cardWidth * 0.56;
    step += Math.max(0.1, cardWidth * 0.001)
  ) {
    let residual = 0;
    const counts = columnBlobs.map((blob) => {
      if (!blob) {
        return 0;
      }
      const intervals = Math.max(
        0,
        Math.round((blob.height - cardHeight) / step),
      );
      const count = clamp(intervals + 1, 1, 20);
      residual += Math.abs(blob.height - cardHeight - (count - 1) * step);
      return count;
    });
    residual /= Math.max(1, columnBlobs.filter(Boolean).length);
    residual += Math.abs(step - cardWidth * STACK_STEP_RATIO) * 0.45;
    if (residual < best.residual) {
      best = {
        counts,
        step,
        columnSteps: counts.map((count, index) =>
          columnStep(columnBlobs[index], count, cardHeight, step),
        ),
        residual,
      };
    }
  }
  return best;
}

function columnStep(
  blob: CardBlob | null,
  count: number,
  cardHeight: number,
  fallback: number,
): number {
  if (!blob || count <= 1) {
    return fallback;
  }
  return Math.max(0, (blob.height - cardHeight) / (count - 1));
}

function clampCountStep(
  step: number,
  cardWidth: number,
): number {
  return clamp(step, cardWidth * 0.18, cardWidth * 0.56);
}

/**
 * Foundation cards are represented by a single visible top card. Once those
 * cards and free cells are known, the remaining deck fixes the exact number of
 * tableau cards. Tall columns can use a smaller stack step than short columns,
 * so distribute any missing cards where they require the least change from the
 * fitted step rather than relying on one image-wide step.
 */
export function adjustTableauCountsForDeck(
  geometry: BoardGeometry,
  expectedTableauCards: number,
): BoardGeometry {
  const observed = geometry.observedColumns;
  if (
    observed.length === 0 ||
    expectedTableauCards < 0 ||
    expectedTableauCards > 52
  ) {
    return geometry;
  }
  const counts = [...geometry.tableauCounts];
  let total = counts.reduce((sum, count) => sum + count, 0);
  const observedSteps = geometry.columnSteps
    .filter((step, index) => counts[index] > 1 && step > 0)
    .sort((left, right) => left - right);
  const referenceStep =
    observedSteps.length === 0
      ? geometry.stackStep
      : observedSteps[Math.floor(observedSteps.length / 2)];
  const maximumObservedHeight = Math.max(
    1,
    ...observed.map(({ blob }) => blob.height),
  );

  const nextCountScore = (
    column: number,
    count: number,
    direction: "add" | "remove",
  ): number | null => {
    const blob = observed.find((entry) => entry.column === column)?.blob;
    if (!blob || count < 1 || count > 20) {
      return null;
    }
    const step = clampCountStep(
      columnStep(blob, count, geometry.cardHeight, referenceStep),
      geometry.cardWidth,
    );
    const stepPenalty = Math.abs(step - referenceStep) / referenceStep;
    const heightWeight = blob.height / maximumObservedHeight;
    return direction === "add"
      ? stepPenalty - heightWeight * 0.35
      : stepPenalty + heightWeight * 0.35;
  };

  while (total < expectedTableauCards) {
    let selected = -1;
    let selectedCount = 1;
    let selectedScore = Number.POSITIVE_INFINITY;
    for (const { column } of observed) {
      const count = counts[column] + 1;
      const score = nextCountScore(column, count, "add");
      if (score !== null && score < selectedScore) {
        selected = column;
        selectedCount = count;
        selectedScore = score;
      }
    }
    if (selected < 0) {
      break;
    }
    counts[selected] = selectedCount;
    total += 1;
  }

  while (total > expectedTableauCards) {
    let selected = -1;
    let selectedCount = 1;
    let selectedScore = Number.POSITIVE_INFINITY;
    for (const { column } of observed) {
      const count = counts[column] - 1;
      const score = nextCountScore(column, count, "remove");
      if (score !== null && score < selectedScore) {
        selected = column;
        selectedCount = count;
        selectedScore = score;
      }
    }
    if (selected < 0) {
      break;
    }
    counts[selected] = selectedCount;
    total -= 1;
  }

  if (total === geometry.tableauCounts.reduce((sum, count) => sum + count, 0)) {
    return geometry;
  }
  const columnSteps = counts.map((count, column) => {
    const blob = observed.find((entry) => entry.column === column)?.blob;
    return clampCountStep(
      columnStep(blob ?? null, count, geometry.cardHeight, referenceStep),
      geometry.cardWidth,
    );
  });
  const stackSteps = columnSteps
    .filter((_, column) => counts[column] > 1)
    .sort((left, right) => left - right);
  return {
    ...geometry,
    tableauCounts: counts,
    columnSteps,
    stackStep:
      stackSteps.length === 0
        ? geometry.stackStep
        : stackSteps[Math.floor(stackSteps.length / 2)],
    warnings: [
      ...geometry.warnings,
      "Tableau card counts were reconciled against the remaining deck.",
    ],
  };
}

function topSlotLayout(
  imageWidth: number,
  cardWidth: number,
  pitch: number,
): Rect[] {
  const span = 3 * pitch + cardWidth;
  const freeBase = imageWidth * 0.25 - span / 2;
  const foundationBase = imageWidth * 0.75 - span / 2;
  return Array.from({ length: TOP_SLOT_COUNT }, (_, slot) => ({
    x:
      slot < 4
        ? Math.round(freeBase + slot * pitch)
        : Math.round(foundationBase + (slot - 4) * pitch),
    y: 0,
    width: Math.round(cardWidth),
    height: 0,
  }));
}

export function detectBoardGeometry(image: RgbaImage): BoardGeometry | null {
  const coarse = buildCoarseMask(image);
  const closed = dilate(coarse.mask, coarse.width, coarse.height, 2);
  const blobs = findComponents(closed, coarse.width, coarse.height)
    .map((component) =>
      refineComponent(component, coarse.mask, coarse.width, coarse.scale),
    )
    .filter((blob): blob is CardBlob => blob !== null);
  const cardBlobs = findMajorCardBlobs(blobs, image.width);
  if (!cardBlobs) {
    return null;
  }
  const cardWidth = Math.round(cardBlobs.cardWidth);
  const cardHeight = Math.round(cardWidth * CARD_ASPECT);
  const yClusters = clusterY(
    cardBlobs.major.map((blob) => blob.y),
    cardWidth * 0.3,
  );
  if (yClusters.length === 0) {
    return null;
  }
  const tableauTop = yClusters.at(-1)!;
  const topCandidatesY = yClusters.filter(
    (y) => y < tableauTop - cardWidth * 0.65,
  );
  const topRowObserved = topCandidatesY.at(-1);

  const tableauBlobs = cardBlobs.major.filter(
    (blob) => Math.abs(blob.y - tableauTop) <= cardWidth * 0.35,
  );
  if (tableauBlobs.length === 0) {
    return null;
  }
  const lattice = fitTableauLattice(
    tableauBlobs.map((blob) => blob.x),
    image.width,
    cardWidth,
  );
  const columnBlobs: Array<CardBlob | null> = Array.from(
    { length: TABLEAU_COUNT },
    () => null,
  );
  const observedColumns: BoardGeometry["observedColumns"] = [];
  tableauBlobs.forEach((blob) => {
    const slot = clamp(
      Math.round((blob.x - lattice.base) / lattice.pitch),
      0,
      7,
    );
    if (columnBlobs[slot] === null) {
      columnBlobs[slot] = blob;
      observedColumns.push({ column: slot, blob });
    }
  });
  const countFit = inferCounts(columnBlobs, cardWidth, cardHeight);
  const edgeFits = columnBlobs.map((blob) =>
    blob ? detectColumnStack(image, blob, cardWidth, cardHeight) : null,
  );
  const tableauCounts = countFit.counts.map((fallbackCount, column) =>
    edgeFits[column]?.count ?? fallbackCount,
  );
  const columnSteps = countFit.columnSteps.map((fallbackStep, column) => {
    const detected = edgeFits[column];
    return detected && detected.step > 0 ? detected.step : fallbackStep;
  });
  const observedStackSteps = columnSteps
    .filter((_, column) => tableauCounts[column] > 1)
    .sort((left, right) => left - right);
  const stackStep =
    observedStackSteps.length === 0
      ? countFit.step
      : observedStackSteps[Math.floor(observedStackSteps.length / 2)];
  const topRowTop =
    topRowObserved ??
    Math.max(
      0,
      Math.round(tableauTop - cardHeight - cardWidth * 0.45),
    );
  const slots = topSlotLayout(image.width, cardWidth, lattice.pitch).map(
    (slot) => ({ ...slot, y: topRowTop, height: cardHeight }),
  );
  const topComponents = topRowObserved
    ? cardBlobs.major.filter(
        (blob) => Math.abs(blob.y - topRowObserved) <= cardWidth * 0.35,
      )
    : [];
  const topCards: TopCardBlob[] = topComponents.map((blob) => ({
    ...blob,
    slot: slots.reduce(
      (best, slot, index) =>
        Math.abs(slot.x - blob.x) <
        Math.abs(slots[best].x - blob.x)
          ? index
          : best,
      0,
    ),
  }));

  const columns = Array.from({ length: TABLEAU_COUNT }, (_, slot) => ({
    x: Math.round(lattice.base + slot * lattice.pitch),
    y: tableauTop,
    width: cardWidth,
    height: cardHeight,
  }));
  const matchedColumns = observedColumns.length;
  const normalizedLatticeError =
    lattice.residual / Math.max(1, cardWidth);
  const normalizedCountError =
    countFit.residual / Math.max(1, cardHeight);
  const structureConfidence = clamp(
    0.42 +
      Math.min(0.26, matchedColumns / TABLEAU_COUNT * 0.26) +
      clamp(0.18 - normalizedLatticeError * 0.8, 0, 0.18) +
      clamp(0.14 - normalizedCountError * 1.2, 0, 0.14),
    0,
    1,
  );
  const warnings: string[] = [];
  if (matchedColumns < 2) {
    warnings.push(
      "Only one tableau column had visible card geometry; empty-column positions are inferred.",
    );
  }
  if (normalizedCountError > 0.12) {
    warnings.push(
      "The tableau stack spacing did not fit cleanly; review the detected card counts.",
    );
  }
  return {
    cardWidth,
    cardHeight,
    tableauTop,
    topRowTop,
    tableauPitch: Math.round(lattice.pitch * 100) / 100,
    stackStep: Math.round(stackStep * 100) / 100,
    columnSteps: columnSteps.map(
      (step) => Math.round(step * 100) / 100,
    ),
    columns,
    topSlots: slots,
    topCards,
    tableauCounts,
    observedColumns,
    confidence: structureConfidence,
    warnings,
  };
}
