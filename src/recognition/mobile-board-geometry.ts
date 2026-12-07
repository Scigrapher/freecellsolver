import {
  detectCardColumnSpan,
  detectCardSurfaceBlobs,
  type BoardGeometry,
  type CardBlob,
  type CardSurfaceMode,
  type Rect,
  type RgbaImage,
  type TopCardBlob,
} from "./board-geometry";

export type MobileBoardOrientation = "portrait" | "landscape";
export type MobileTopSlotKind = "foundation" | "free-cell";
export type MobileTopSlotAxis = "horizontal" | "vertical";

export interface MobileTopSlot extends Rect {
  kind: MobileTopSlotKind;
  index: number;
  occupied: boolean;
}

export interface MobileBoardGeometry {
  profileId: "microsoft-solitaire-mobile";
  orientation: MobileBoardOrientation;
  imageWidth: number;
  imageHeight: number;
  cardWidth: number;
  cardHeight: number;
  tableauTop: number;
  tableauPitch: number;
  stackStep: number;
  columnSteps: number[];
  columns: Rect[];
  tableauCounts: number[];
  observedColumns: Array<{
    column: number;
    blob: CardBlob;
  }>;
  topSlotAxis: MobileTopSlotAxis;
  topSlots: MobileTopSlot[];
  confidence: number;
  warnings: string[];
}

interface MobileLattice {
  base: number;
  pitch: number;
  slots: number[];
  residual: number;
}

const TABLEAU_COUNT = 8;
const TOP_SLOT_COUNT = 8;
const MOBILE_CARD_ASPECT = 1.55;
const MOBILE_PITCH_RATIO = 1.1;
const MIN_CARD_SURFACE_COVERAGE = 0.28;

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

function cardSurfacePixel(
  image: RgbaImage,
  x: number,
  y: number,
  mode: CardSurfaceMode,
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
  if (green > red * 1.08 && green > blue * 1.08) {
    return false;
  }
  if (mode === "dark") {
    return maximum - minimum <= 80 && luma >= 8;
  }
  if (mode === "light") {
    return maximum - minimum <= 52 && luma >= 145;
  }
  if (maximum - minimum < 64 && (luma > 120 || luma < 95)) {
    return true;
  }
  return (
    red > 150 &&
    green > 120 &&
    blue < maximum * 0.94 &&
    green <= red * 1.08
  );
}

function cardSurfaceCoverage(
  image: RgbaImage,
  rect: Rect,
  mode: CardSurfaceMode,
): number {
  const left = Math.max(0, Math.floor(rect.x + rect.width * 0.1));
  const right = Math.min(
    image.width,
    Math.ceil(rect.x + rect.width * 0.9),
  );
  const top = Math.max(0, Math.floor(rect.y + rect.height * 0.08));
  const bottom = Math.min(
    image.height,
    Math.ceil(rect.y + rect.height * 0.92),
  );
  let hits = 0;
  let samples = 0;
  for (let y = top; y < bottom; y += 3) {
    for (let x = left; x < right; x += 3) {
      hits += cardSurfacePixel(image, x, y, mode) ? 1 : 0;
      samples += 1;
    }
  }
  return hits / Math.max(1, samples);
}

function estimateCardHeight(
  blobs: readonly CardBlob[],
  cardWidth: number,
): number {
  // Large mobile faces use a shorter card body than the classic iPhone-sized
  // portraits. Isolated top-row or single-card components expose that height.
  const candidates = blobs.filter((blob) => {
    const aspect = blob.height / blob.width;
    return (
      blob.width >= cardWidth * 0.82 &&
      blob.width <= cardWidth * 1.18 &&
      aspect >= 1.15 &&
      aspect <= 1.75
    );
  });
  const estimate =
    candidates.length > 0
      ? median(candidates.map((blob) => blob.height))
      : cardWidth * MOBILE_CARD_ASPECT;
  return Math.round(clamp(estimate, cardWidth * 1.15, cardWidth * 1.75));
}

function clusterByTop(
  blobs: readonly CardBlob[],
  tolerance: number,
): CardBlob[][] {
  const sorted = [...blobs].sort((left, right) => left.y - right.y);
  const groups: CardBlob[][] = [];
  for (const blob of sorted) {
    const current = groups.at(-1);
    if (
      !current ||
      blob.y - median(current.map((entry) => entry.y)) > tolerance
    ) {
      groups.push([blob]);
      continue;
    }
    current.push(blob);
  }
  return groups;
}

function findTableauGroup(
  blobs: readonly CardBlob[],
  image: RgbaImage,
  orientation: MobileBoardOrientation,
): {
  cardWidth: number;
  tableauTop: number;
  blobs: CardBlob[];
} | null {
  const minimumWidth = image.width * 0.045;
  const maximumWidth = image.width * 0.2;
  const cardCandidates = blobs.filter(
    (blob) =>
      blob.width >= minimumWidth &&
      blob.width <= maximumWidth &&
      blob.height >= blob.width * 1.4 &&
      blob.aspect < 0.75,
  );
  if (cardCandidates.length === 0) {
    return null;
  }
  const initialWidth = median(cardCandidates.map((blob) => blob.width));
  const groups = clusterByTop(
    cardCandidates,
    Math.max(8, initialWidth * 0.1),
  )
    .filter((group) => group.length >= 4)
    .map((group) => ({
      group,
      width: median(group.map((blob) => blob.width)),
      height: median(group.map((blob) => blob.height)),
      center: median(group.map((blob) => blob.x + blob.width / 2)),
      tableauTop: median(group.map((blob) => blob.y)),
    }));
  if (groups.length === 0) {
    return null;
  }
  const ranked = groups.sort((left, right) => {
    const leftCenterError =
      Math.abs(left.center - image.width / 2) / Math.max(1, image.width);
    const rightCenterError =
      Math.abs(right.center - image.width / 2) / Math.max(1, image.width);
    if (orientation === "portrait") {
      return (
        right.group.length - left.group.length ||
        right.tableauTop - left.tableauTop ||
        leftCenterError - rightCenterError
      );
    }
    return (
      right.group.length - left.group.length ||
      right.height - left.height ||
      leftCenterError - rightCenterError
    );
  });
  return {
    cardWidth: Math.round(ranked[0].width),
    tableauTop: Math.round(ranked[0].tableauTop),
    blobs: ranked[0].group,
  };
}

function fitMobileTableauLattice(
  observedX: readonly number[],
  imageWidth: number,
  cardWidth: number,
): MobileLattice {
  const priorPitch = cardWidth * MOBILE_PITCH_RATIO;
  let best: MobileLattice | null = null;
  for (
    let pitch = cardWidth * 1.02;
    pitch <= cardWidth * 1.2;
    pitch += 0.2
  ) {
    const base =
      (imageWidth - (7 * pitch + cardWidth)) / 2;
    const slots = observedX.map((x) =>
      clamp(Math.round((x - base) / pitch), 0, TABLEAU_COUNT - 1),
    );
    const uniqueSlots = new Set(slots);
    let residual = 0;
    for (let index = 0; index < observedX.length; index += 1) {
      residual += Math.abs(
        observedX[index] - (base + slots[index] * pitch),
      );
    }
    residual /= Math.max(1, observedX.length);
    residual +=
      (observedX.length - uniqueSlots.size) * cardWidth * 0.8 +
      Math.abs(pitch - priorPitch) * 0.25;
    if (!best || residual < best.residual) {
      best = { base, pitch, slots, residual };
    }
  }
  if (!best) {
    const base = (imageWidth - (7 * priorPitch + cardWidth)) / 2;
    return {
      base,
      pitch: priorPitch,
      slots: observedX.map(() => 0),
      residual: 0,
    };
  }
  return best;
}

function gatherPeaks(
  image: RgbaImage,
  x: number,
  top: number,
  cardWidth: number,
): number[] {
  const left = Math.max(0, Math.floor(x + cardWidth * 0.08));
  const right = Math.min(
    image.width,
    Math.ceil(x + cardWidth * 0.92),
  );
  const peaks: number[] = [];
  for (let y = Math.max(1, top + 1); y < image.height; y += 1) {
    let strong = 0;
    let samples = 0;
    for (let sampleX = left; sampleX < right; sampleX += 2) {
      const offset = (y * image.width + sampleX) * 4;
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
    if (strong / Math.max(1, samples) >= 0.8) {
      peaks.push(y);
    }
  }
  const clustered: number[] = [];
  const tolerance = Math.max(4, cardWidth * 0.03);
  for (const peak of peaks) {
    const current = clustered.at(-1);
    if (current === undefined || peak - current > tolerance) {
      clustered.push(peak);
    } else {
      clustered[clustered.length - 1] = (current + peak) / 2;
    }
  }
  return clustered.map((peak) => Math.round(peak));
}

function countCardTops(
  image: RgbaImage,
  x: number,
  top: number,
  cardWidth: number,
): { count: number; step: number } {
  const peaks = gatherPeaks(image, x, top, cardWidth);
  if (peaks.length === 0) {
    return { count: 0, step: 0 };
  }
  const minimumGap = cardWidth * 0.35;
  const maximumGap = cardWidth * 0.65;
  const gaps = peaks.slice(1).flatMap((peak, index) => {
    const gap = peak - peaks[index];
    return gap >= minimumGap && gap <= maximumGap ? [gap] : [];
  });
  if (gaps.length === 0) {
    return { count: 1, step: 0 };
  }
  const step = median(gaps);
  const sequence = [peaks[0]];
  for (let index = 1; index < peaks.length; index += 1) {
    const previous = sequence.at(-1)!;
    const gap = peaks[index] - previous;
    if (gap >= step * 0.75 && gap <= step * 1.25) {
      sequence.push(peaks[index]);
    } else if (gap > step * 1.4) {
      break;
    }
  }
  return {
    count: sequence.length,
    step:
      sequence.length <= 1
        ? 0
        : (sequence.at(-1)! - sequence[0]) / (sequence.length - 1),
  };
}

function estimateStackStep(
  surfaceHeights: readonly number[],
  cardWidth: number,
  cardHeight: number,
): number {
  const usableHeights = surfaceHeights.filter(
    (height) => height >= cardHeight * 1.15,
  );
  if (usableHeights.length === 0) {
    return cardWidth * 0.5;
  }

  let bestStep = cardWidth * 0.5;
  let bestResidual = Number.POSITIVE_INFINITY;
  for (
    let step = cardWidth * 0.25;
    step <= cardWidth * 0.56;
    step += 0.25
  ) {
    let residual = 0;
    for (const height of usableHeights) {
      const intervals = Math.max(
        0,
        Math.round((height - cardHeight) / step),
      );
      const count = clamp(intervals + 1, 1, 20);
      residual += Math.abs(
        height - cardHeight - (count - 1) * step,
      );
    }
    residual /= usableHeights.length;
    residual += Math.abs(step - cardWidth * 0.4) * 0.05;
    if (residual < bestResidual) {
      bestResidual = residual;
      bestStep = step;
    }
  }
  return bestStep;
}

function buildPortraitTopSlots(
  image: RgbaImage,
  cardWidth: number,
  cardHeight: number,
  tableauTop: number,
  tableauPitch: number,
  topCandidates: readonly CardBlob[],
  topRowBlobs: readonly CardBlob[],
  mode: CardSurfaceMode,
): MobileTopSlot[] {
  const observedY = median(topCandidates.map((blob) => blob.y));
  let top =
    observedY > 0
      ? Math.round(observedY)
      : Math.round(
          tableauTop - cardHeight - cardWidth * 0.2,
        );
  // Dark card outlines can merge each four-slot group into one wide
  // component. Those groups are more reliable anchors than the approximate
  // centered-lattice formula.
  const wideGroups = topRowBlobs
    .filter((blob) => blob.width >= cardWidth * 2.4)
    .sort((left, right) => left.x - right.x);
  let base = 0;
  let pitch = tableauPitch;
  let freeCellBase =
    base + 4 * pitch + Math.max(cardWidth * 0.2, 0);
  if (wideGroups.length >= 2) {
    const leftGroup = wideGroups[0];
    const rightGroup = wideGroups[1];
    const groupPitches = wideGroups.map(
      (group) => (group.width - cardWidth) / 3,
    );
    pitch = median(groupPitches);
    base = leftGroup.x;
    freeCellBase = rightGroup.x;
    top = Math.round(median(wideGroups.map((group) => group.y)));
  } else {
    const groupGap = Math.max(
      cardWidth * 0.2,
      image.width - (7 * tableauPitch + cardWidth),
    );
    const span = 7 * tableauPitch + groupGap + cardWidth;
    base = (image.width - span) / 2;
    freeCellBase = base + 4 * pitch + groupGap;
  }
  return Array.from({ length: TOP_SLOT_COUNT }, (_, slot) => {
    const rect = {
      x: Math.round(
        (slot < 4 ? base : freeCellBase) +
          (slot % 4) * pitch,
      ),
      y: top,
      width: cardWidth,
      height: cardHeight,
    };
    return {
      ...rect,
      kind: slot < 4 ? "foundation" : "free-cell",
      index: slot < 4 ? slot : slot - 4,
      occupied:
        cardSurfaceCoverage(image, rect, mode) >=
        MIN_CARD_SURFACE_COVERAGE,
    };
  });
}

function buildLandscapeTopSlots(
  image: RgbaImage,
  cardWidth: number,
  cardHeight: number,
  tableauTop: number,
  topCandidates: readonly CardBlob[],
  mode: CardSurfaceMode,
): MobileTopSlot[] {
  const leftCandidates = topCandidates.filter(
    (blob) => blob.x < image.width / 2,
  );
  const rightCandidates = topCandidates.filter(
    (blob) => blob.x >= image.width / 2,
  );
  const leftX =
    leftCandidates.length > 0
      ? Math.round(median(leftCandidates.map((blob) => blob.x)))
      : Math.round(cardWidth * 1.48);
  const rightX =
    rightCandidates.length > 0
      ? Math.round(median(rightCandidates.map((blob) => blob.x)))
      : image.width - leftX - cardWidth;
  const top =
    topCandidates.length > 0
      ? Math.round(Math.min(...topCandidates.map((blob) => blob.y)))
      : Math.round(tableauTop + cardWidth * 0.1);
  const candidatePitches = topCandidates
    .slice()
    .sort((left, right) => left.y - right.y)
    .map((blob, index, values) =>
      index === 0 ? 0 : blob.y - values[index - 1].y,
    )
    .filter(
      (value) =>
        value >= cardWidth * 1.2 &&
        value <= cardWidth * 2,
    );
  const pitch =
    candidatePitches.length > 0
      ? Math.round(median(candidatePitches))
      : Math.round(cardHeight + cardWidth * 0.1);
  const slots: MobileTopSlot[] = [];
  for (let slot = 0; slot < 4; slot += 1) {
    const rect = {
      x: leftX,
      y: top + slot * pitch,
      width: cardWidth,
      height: cardHeight,
    };
    slots.push({
      ...rect,
      kind: "foundation",
      index: slot,
      occupied:
        cardSurfaceCoverage(image, rect, mode) >=
        MIN_CARD_SURFACE_COVERAGE,
    });
  }
  for (let slot = 0; slot < 4; slot += 1) {
    const rect = {
      x: rightX,
      y: top + slot * pitch,
      width: cardWidth,
      height: cardHeight,
    };
    slots.push({
      ...rect,
      kind: "free-cell",
      index: slot,
      occupied:
        cardSurfaceCoverage(image, rect, mode) >=
        MIN_CARD_SURFACE_COVERAGE,
    });
  }
  return slots;
}

function alignTopSlotsToObservedCards(
  slots: MobileTopSlot[],
  candidates: readonly CardBlob[],
  cardWidth: number,
): void {
  for (const candidate of candidates) {
    let bestSlot = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];
      const centerDistance =
        Math.abs(
          candidate.x + candidate.width / 2 -
            (slot.x + slot.width / 2),
        ) +
        Math.abs(
          candidate.y + candidate.height / 2 -
            (slot.y + slot.height / 2),
        );
      if (centerDistance < bestDistance) {
        bestDistance = centerDistance;
        bestSlot = index;
      }
    }
    if (bestSlot >= 0 && bestDistance <= cardWidth * 0.85) {
      slots[bestSlot].x = candidate.x;
      slots[bestSlot].y = candidate.y;
    }
  }
}

function detectMobileBoardGeometryForMode(
  image: RgbaImage,
  mode: CardSurfaceMode,
): MobileBoardGeometry | null {
  const orientation: MobileBoardOrientation =
    image.height >= image.width ? "portrait" : "landscape";
  const surfaceBlobs = detectCardSurfaceBlobs(image, mode);
  const tableau = findTableauGroup(surfaceBlobs, image, orientation);
  if (!tableau) {
    return null;
  }
  const cardWidth = tableau.cardWidth;
  const cardHeight = estimateCardHeight(surfaceBlobs, cardWidth);
  const tableauTop = tableau.tableauTop;
  const lattice = fitMobileTableauLattice(
    tableau.blobs.map((blob) => blob.x),
    image.width,
    cardWidth,
  );
  if (
    lattice.pitch < cardWidth * 1.04 ||
    lattice.pitch > cardWidth * 1.17
  ) {
    return null;
  }
  const columns = Array.from({ length: TABLEAU_COUNT }, (_, column) => ({
    x: Math.round(lattice.base + column * lattice.pitch),
    y: tableauTop,
    width: cardWidth,
    height: cardHeight,
  }));
  const observedByColumn = Array.from(
    { length: TABLEAU_COUNT },
    () => null as CardBlob | null,
  );
  for (const blob of tableau.blobs) {
    const column = clamp(
      Math.round((blob.x - lattice.base) / lattice.pitch),
      0,
      TABLEAU_COUNT - 1,
    );
    const current = observedByColumn[column];
    if (!current || blob.height > current.height) {
      observedByColumn[column] = blob;
    }
  }
  const surfaces: Array<CardBlob | null> = [];
  const detectedCounts: number[] = [];
  const detectedSteps: number[] = [];
  for (let column = 0; column < TABLEAU_COUNT; column += 1) {
    const rect = columns[column];
    const surface = detectCardColumnSpan(
      image,
      rect.x,
      tableauTop,
      cardWidth,
      mode,
    );
    surfaces.push(surface);
    if (!surface) {
      detectedCounts.push(0);
      detectedSteps.push(0);
      continue;
    }
    const detected = countCardTops(image, rect.x, tableauTop, cardWidth);
    detectedCounts.push(detected.count);
    detectedSteps.push(detected.step);
  }
  const reliableSteps = detectedSteps.filter(
    (step, column) => detectedCounts[column] > 1 && step > 0,
  );
  const referenceStep =
    reliableSteps.length > 0
      ? median(reliableSteps)
      : estimateStackStep(
          surfaces.flatMap((surface) => surface?.height ?? []),
          cardWidth,
          cardHeight,
        );
  const usesLargeCardLayout = cardHeight / cardWidth < 1.47;
  const tableauCounts: number[] = [];
  const columnSteps: number[] = [];
  for (let column = 0; column < TABLEAU_COUNT; column += 1) {
    const surface = surfaces[column];
    if (!surface) {
      tableauCounts.push(0);
      columnSteps.push(0);
      continue;
    }
    const columnHeight =
      observedByColumn[column]?.height ?? surface.height;
    const detectedCount = detectedCounts[column];
    const detectedStep = detectedSteps[column];
    const geometricCount = clamp(
      Math.round(
        (columnHeight - cardHeight) /
          Math.max(1, referenceStep),
      ) + 1,
      1,
      20,
    );
    const fallbackCount = clamp(
      Math.round(
        (columnHeight - cardHeight) /
          Math.max(1, cardWidth * 0.5),
      ) + 1,
      1,
      20,
    );
    // Overlapped large faces can have no full-width top edge to count. Their
    // complete component height still gives an exact stack count.
    const count = usesLargeCardLayout
      ? geometricCount
      : detectedCount > 0
        ? detectedCount
        : fallbackCount;
    tableauCounts.push(count);
    columnSteps.push(
      count <= 1
        ? cardWidth * 0.5
        : usesLargeCardLayout
          ? Math.max(
              0,
              (columnHeight - cardHeight) / (count - 1),
            )
          : detectedStep > 0
            ? detectedStep
            : Math.max(
                0,
                (columnHeight - cardHeight) / (count - 1),
              ),
    );
  }
  const observedSteps = columnSteps
    .filter((_, column) => tableauCounts[column] > 1)
    .filter((step) => step > 0);
  const stackStep =
    observedSteps.length > 0 ? median(observedSteps) : cardWidth * 0.5;
  const expectedPortraitTop =
    tableauTop - cardHeight - cardWidth * 0.2;
  const portraitTopRowBlobs = surfaceBlobs.filter(
    (blob) =>
      blob.width >= cardWidth * 0.8 &&
      blob.width <= cardWidth * 6 &&
      blob.height >= cardWidth * 0.45 &&
      blob.height <= cardWidth * 1.8 &&
      Math.abs(blob.y - expectedPortraitTop) <=
        cardWidth * 0.65,
  );
  const topCandidates = surfaceBlobs.filter(
    (blob) =>
      blob.width >= cardWidth * 0.8 &&
      blob.width <= cardWidth * 1.25 &&
      blob.height >= cardWidth * 0.45 &&
      blob.height <= cardWidth * 1.8 &&
      (orientation === "portrait"
        ? Math.abs(blob.y - expectedPortraitTop) <= cardWidth * 0.65
        : blob.y >= tableauTop - cardWidth * 0.4 &&
          (blob.x < columns[0].x - cardWidth * 0.5 ||
            blob.x >
              columns[TABLEAU_COUNT - 1].x +
                cardWidth * 0.5)),
  );
  const topSlots =
    orientation === "portrait"
      ? buildPortraitTopSlots(
          image,
          cardWidth,
          cardHeight,
          tableauTop,
          lattice.pitch,
          topCandidates,
          portraitTopRowBlobs,
          mode,
        )
      : buildLandscapeTopSlots(
          image,
          cardWidth,
          cardHeight,
          tableauTop,
          topCandidates,
          mode,
        );
  alignTopSlotsToObservedCards(topSlots, topCandidates, cardWidth);
  const matchedColumns = observedByColumn.filter(
    (blob) => blob !== null,
  ).length;
  const normalizedLatticeError =
    lattice.residual / Math.max(1, cardWidth);
  const confidence = clamp(
    0.55 +
      Math.min(0.25, matchedColumns / TABLEAU_COUNT * 0.25) +
      clamp(0.15 - normalizedLatticeError, 0, 0.15) +
      (topSlots.length === TOP_SLOT_COUNT ? 0.05 : 0),
    0,
    1,
  );
  const warnings: string[] = [];
  if (matchedColumns < 4) {
    warnings.push(
      "Fewer than four tableau columns had visible card surfaces.",
    );
  }
  if (normalizedLatticeError > 0.12) {
    warnings.push(
      "The mobile tableau lattice did not fit cleanly.",
    );
  }
  return {
    profileId: "microsoft-solitaire-mobile",
    orientation,
    imageWidth: image.width,
    imageHeight: image.height,
    cardWidth,
    cardHeight,
    tableauTop,
    tableauPitch: Math.round(lattice.pitch * 100) / 100,
    stackStep: Math.round(stackStep * 100) / 100,
    columnSteps: columnSteps.map(
      (step) => Math.round(step * 100) / 100,
    ),
    columns,
    tableauCounts,
    observedColumns: observedByColumn.flatMap((blob, column) =>
      blob === null ? [] : [{ column, blob }],
    ),
    topSlotAxis:
      orientation === "portrait" ? "horizontal" : "vertical",
    topSlots,
    confidence,
    warnings,
  };
}

export function detectMobileBoardGeometry(
  image: RgbaImage,
): MobileBoardGeometry | null {
  // Basic iOS boards use the same bright card bodies as the desktop themes.
  // Non-basic dark boards need a separate low-luma mask because the app
  // background is pure black while the card bodies remain slightly brighter.
  const light = detectMobileBoardGeometryForMode(image, "light");
  if (
    light &&
    light.observedColumns.length >= 4 &&
    light.confidence >= 0.75
  ) {
    return light;
  }
  // Parchment and illustrated themes can hide entire columns from the bright
  // mask. Compare the dark and broad fallbacks only when that happens.
  const dark = detectMobileBoardGeometryForMode(image, "dark");
  const broad = detectMobileBoardGeometryForMode(image, "all");
  const score = (geometry: MobileBoardGeometry): number =>
    geometry.observedColumns.length * 4 +
    geometry.topSlots.filter((slot) => slot.occupied).length * 2 +
    geometry.confidence;
  return [light, dark, broad]
    .filter((geometry): geometry is MobileBoardGeometry => geometry !== null)
    .sort((left, right) => score(right) - score(left))[0] ?? null;
}

/**
 * Adapts the mobile layout to the common geometry interface. The visual top
 * row places foundations before free cells in portrait/landscape; BoardGeometry
 * and decodeBoard require the semantic order to remain four free cells first,
 * followed by four foundations.
 */
export function mobileBoardGeometryToBoardGeometry(
  geometry: MobileBoardGeometry,
): BoardGeometry {
  const freeCellSlots = geometry.topSlots
    .filter((slot) => slot.kind === "free-cell")
    .sort((left, right) => left.index - right.index);
  const foundationSlots = geometry.topSlots
    .filter((slot) => slot.kind === "foundation")
    .sort((left, right) => left.index - right.index);
  const orderedSlots = [...freeCellSlots, ...foundationSlots];
  const topSlots = orderedSlots.map(({ x, y, width, height }) => ({
    x,
    y,
    width,
    height,
  }));
  const topCards: TopCardBlob[] = orderedSlots.flatMap((slot, outputSlot) =>
    slot.occupied
      ? [
          {
            x: slot.x,
            y: slot.y,
            width: slot.width,
            height: slot.height,
            aspect: slot.width / slot.height,
            pixels: slot.width * slot.height,
            slot: outputSlot,
          },
        ]
      : [],
  );
  return {
    profileId: geometry.profileId,
    orientation: geometry.orientation,
    imageWidth: geometry.imageWidth,
    imageHeight: geometry.imageHeight,
    cardWidth: geometry.cardWidth,
    cardHeight: geometry.cardHeight,
    tableauTop: geometry.tableauTop,
    topRowTop:
      topSlots.length > 0
        ? Math.min(...topSlots.map((slot) => slot.y))
        : geometry.tableauTop,
    tableauPitch: geometry.tableauPitch,
    stackStep: geometry.stackStep,
    columnSteps: [...geometry.columnSteps],
    columns: geometry.columns.map((column) => ({ ...column })),
    topSlots,
    topCards,
    tableauCounts: [...geometry.tableauCounts],
    observedColumns: geometry.observedColumns.map((entry) => ({
      column: entry.column,
      blob: { ...entry.blob },
    })),
    confidence: geometry.confidence,
    warnings: [...geometry.warnings],
  };
}
