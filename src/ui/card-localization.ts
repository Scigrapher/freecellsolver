import type { ColumnBox } from "./image-import";

export interface LayoutPrior {
  imageWidth: number;
  cardWidth: number;
  columnPitch: number;
  baseLeft: number;
  tableauTop: number;
  cardHeight: number;
  stackStep: number;
}

export interface ObservedColumnAnchor {
  slot: number;
  left: number;
  width: number;
  weight: number;
  confidence: number;
}

export interface RegisteredColumns {
  columns: ColumnBox[];
  anchors: ObservedColumnAnchor[];
  inlierCount: number;
  slope: number;
  intercept: number;
  residual: number;
  usedPrior: boolean;
  confidence: number;
}

export interface StackStepFit {
  step: number;
  evidenceCount: number;
  residual: number;
  usedPrior: boolean;
  confidence: number;
}

export interface TableauTopFit {
  top: number;
  supportingColumns: number;
  residual: number;
  usedPrior: boolean;
  confidence: number;
}

export interface LinearFit {
  slope: number;
  intercept: number;
  residual: number;
  inliers: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function weightedMedian(values: readonly { value: number; weight: number }[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left.value - right.value);
  const totalWeight = sorted.reduce(
    (sum, item) => sum + Math.max(0, item.weight),
    0,
  );
  if (totalWeight <= 0) {
    return median(sorted.map((item) => item.value));
  }
  let cumulative = 0;
  for (const item of sorted) {
    cumulative += Math.max(0, item.weight);
    if (cumulative >= totalWeight / 2) {
      return item.value;
    }
  }
  return sorted.at(-1)!.value;
}

/**
 * Robust line fit for image anchors. Theil-Sen slopes reject a single bad
 * card-face edge, then a weighted least-squares pass reports the residual.
 */
export function robustLinearFit(
  points: ReadonlyArray<{ x: number; y: number; weight?: number }>,
): LinearFit | null {
  if (points.length === 0) {
    return null;
  }
  if (points.length === 1) {
    return {
      slope: 0,
      intercept: points[0].y,
      residual: 0,
      inliers: 1,
    };
  }

  const slopeSamples: Array<{ value: number; weight: number }> = [];
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      const dx = points[second].x - points[first].x;
      if (Math.abs(dx) < 1e-6) {
        continue;
      }
      slopeSamples.push({
        value: (points[second].y - points[first].y) / dx,
        weight:
          Math.max(0, points[first].weight ?? 1) *
          Math.max(0, points[second].weight ?? 1),
      });
    }
  }
  const initialSlope = weightedMedian(slopeSamples);
  const initialIntercept = weightedMedian(
    points.map((point) => ({
      value: point.y - initialSlope * point.x,
      weight: point.weight ?? 1,
    })),
  );
  const residuals = points.map((point) =>
    Math.abs(point.y - (initialIntercept + initialSlope * point.x)),
  );
  const residualMedian = median(residuals);
  const maximumInlierResidual = Math.max(
    1,
    residualMedian * 2.5 + 0.5,
  );
  const inliers = points.filter(
    (_point, index) => residuals[index] <= maximumInlierResidual,
  );
  const fittedPoints = inliers.length >= 2 ? inliers : points;
  const totalWeight = fittedPoints.reduce(
    (sum, point) => sum + Math.max(0, point.weight ?? 1),
    0,
  );
  const meanX =
    fittedPoints.reduce(
      (sum, point) => sum + point.x * Math.max(0, point.weight ?? 1),
      0,
    ) / Math.max(1, totalWeight);
  const meanY =
    fittedPoints.reduce(
      (sum, point) => sum + point.y * Math.max(0, point.weight ?? 1),
      0,
    ) / Math.max(1, totalWeight);
  const covariance = fittedPoints.reduce(
    (sum, point) =>
      sum +
      Math.max(0, point.weight ?? 1) *
        (point.x - meanX) *
        (point.y - meanY),
    0,
  );
  const variance = fittedPoints.reduce(
    (sum, point) =>
      sum + Math.max(0, point.weight ?? 1) * (point.x - meanX) ** 2,
    0,
  );
  const slope = variance > 1e-6 ? covariance / variance : initialSlope;
  const intercept = meanY - slope * meanX;
  const residual =
    fittedPoints.reduce(
      (sum, point) => sum + Math.abs(point.y - (intercept + slope * point.x)),
      0,
    ) / fittedPoints.length;
  return { slope, intercept, residual, inliers: fittedPoints.length };
}

/**
 * Use the normalized app profile as a prior, then register it to observed
 * column runs. Window chrome and resized windows commonly produce a small
 * translation, scale, or both; the robust fit corrects those while rejecting
 * unrelated runs from the toolbar and top cells.
 */
export function registerProfileColumns(
  prior: LayoutPrior,
  observed: readonly ObservedColumnAnchor[],
): RegisteredColumns {
  const priorColumns = Array.from({ length: 8 }, (_, slot) => {
    const left = prior.baseLeft + slot * prior.columnPitch;
    return {
      left,
      right: left + prior.cardWidth,
      width: prior.cardWidth,
      score: 0,
    };
  });
  const matched = observed
    .map((anchor) => {
      const expected = prior.baseLeft + anchor.slot * prior.columnPitch;
      const distance = Math.abs(anchor.left - expected);
      return {
        ...anchor,
        distance,
        expected,
      };
    })
    .filter(
      (anchor) =>
        anchor.slot >= 0 &&
        anchor.slot < 8 &&
        anchor.distance <= prior.columnPitch * 0.48 &&
        anchor.width >= prior.cardWidth * 0.55 &&
        anchor.width <= prior.cardWidth * 1.65,
    )
    .sort((left, right) => left.slot - right.slot || left.distance - right.distance)
    .filter(
      (anchor, index, all) =>
        all.findIndex((candidate) => candidate.slot === anchor.slot) === index,
    );

  if (matched.length < 2) {
    return {
      columns: priorColumns,
      anchors: matched,
      inlierCount: matched.length,
      slope: prior.columnPitch,
      intercept: prior.baseLeft,
      residual:
        matched.reduce((sum, anchor) => sum + anchor.distance, 0) /
        Math.max(1, matched.length),
      usedPrior: true,
      confidence: Math.min(0.55, 0.3 + matched.length * 0.08),
    };
  }

  const fit = robustLinearFit(
    matched.map((anchor) => ({
      x: anchor.slot,
      y: anchor.left,
      weight: Math.max(0.2, anchor.weight * anchor.confidence),
    })),
  );
  if (!fit) {
    return {
      columns: priorColumns,
      anchors: matched,
      inlierCount: 0,
      slope: prior.columnPitch,
      intercept: prior.baseLeft,
      residual: Number.POSITIVE_INFINITY,
      usedPrior: true,
      confidence: 0.35,
    };
  }

  const slope = clamp(
    fit.slope,
    prior.columnPitch * 0.72,
    prior.columnPitch * 1.28,
  );
  const intercept = clamp(
    fit.intercept,
    prior.baseLeft - prior.cardWidth * 1.1,
    prior.baseLeft + prior.cardWidth * 1.1,
  );
  const relativeResidual = fit.residual / Math.max(1, slope);
  const useObserved =
    fit.inliers >= 3 &&
    relativeResidual <= 0.16 &&
    Math.abs(slope - prior.columnPitch) / prior.columnPitch <= 0.28;
  const registeredSlope = useObserved ? slope : prior.columnPitch;
  const registeredIntercept = useObserved ? intercept : prior.baseLeft;
  const bySlot = new Map(matched.map((anchor) => [anchor.slot, anchor]));
  const columns = Array.from({ length: 8 }, (_, slot) => {
    const anchor = bySlot.get(slot);
    const left = registeredIntercept + slot * registeredSlope;
    const observedWidth = anchor?.width ?? prior.cardWidth;
    const width = clamp(
      observedWidth,
      prior.cardWidth * 0.72,
      prior.cardWidth * 1.35,
    );
    return {
      left,
      right: left + width,
      width,
      score:
        anchor &&
        anchor.distance <= prior.columnPitch * 0.48
          ? Math.max(1, Math.round(anchor.weight))
          : 0,
    };
  });

  return {
    columns,
    anchors: matched,
    inlierCount: fit.inliers,
    slope: registeredSlope,
    intercept: registeredIntercept,
    residual: fit.residual,
    usedPrior: !useObserved,
    confidence: useObserved
      ? clamp(0.68 + fit.inliers * 0.045 - relativeResidual, 0.5, 0.98)
      : clamp(0.48 + matched.length * 0.035, 0.4, 0.72),
  };
}

/**
 * Short tableau columns can fall below the whole-column activity threshold even
 * though a card face clearly starts at the registered tableau top. Promote an
 * unobserved lattice slot when local face evidence says a card is present.
 */
export function applyProfileColumnFaceEvidence(
  columns: readonly ColumnBox[],
  faceEvidence: readonly number[],
  minimumEvidence: number,
): ColumnBox[] {
  return columns.map((column, slot) =>
    column.score === 0 && (faceEvidence[slot] ?? 0) > minimumEvidence
      ? { ...column, score: 1 }
      : column,
  );
}

/**
 * Estimate a repeated vertical stack interval from rank-glyph top positions.
 * Each tableau column contributes one observation, avoiding row coincidences
 * across columns that can produce a multiple of the real interval.
 */
export function estimateStackStepFromColumnPositions(
  positionsByColumn: ReadonlyArray<readonly number[]>,
  cardWidth: number,
  priorStep: number,
): StackStepFit {
  const minimum = cardWidth * 0.27;
  const maximum = cardWidth * 0.68;
  const tolerance = Math.max(1.5, cardWidth * 0.035);
  const bucketSize = Math.max(1, cardWidth * 0.012);
  const buckets = new Map<number, number[]>();

  for (const positions of positionsByColumn) {
    const ordered = [...positions].sort((left, right) => left - right);
    for (let first = 0; first < ordered.length; first += 1) {
      for (let second = first + 1; second < ordered.length; second += 1) {
        const delta = ordered[second] - ordered[first];
        if (delta < minimum || delta > maximum) {
          continue;
        }
        const key = Math.round(delta / bucketSize);
        const bucket = buckets.get(key) ?? [];
        bucket.push(delta);
        buckets.set(key, bucket);
      }
    }
  }

  const candidates = [...buckets.values()]
    .map((samples) => ({
      center: median(samples),
      samples,
      support: samples.length,
      priorDistance: Math.abs(median(samples) - priorStep),
    }))
    .filter((candidate) => candidate.support >= 2)
    .sort(
      (left, right) =>
        right.support - left.support ||
        left.priorDistance - right.priorDistance ||
        left.center - right.center,
    );
  const best = candidates[0];
  if (!best) {
    return {
      step: priorStep,
      evidenceCount: 0,
      residual: 0,
      usedPrior: true,
      confidence: 0.38,
    };
  }

  const nearby = candidates
    .filter((candidate) => Math.abs(candidate.center - best.center) <= tolerance * 2)
    .flatMap((candidate) => candidate.samples);
  const measured = median(nearby.length > 0 ? nearby : best.samples);
  const step = clamp(measured, minimum, maximum);
  const residual =
    nearby.reduce((sum, value) => sum + Math.abs(value - step), 0) /
    Math.max(1, nearby.length);
  const useObserved =
    best.support >= 2 &&
    residual <= cardWidth * 0.045 &&
    Math.abs(step - priorStep) <= cardWidth * 0.18;
  return {
    step: useObserved ? step : priorStep,
    evidenceCount: best.support,
    residual,
    usedPrior: !useObserved,
    confidence: useObserved
      ? clamp(0.66 + best.support * 0.025 - residual / cardWidth, 0.5, 0.95)
      : clamp(0.4 + best.support * 0.03, 0.35, 0.64),
  };
}

/**
 * Refine the stack interval against the registered first-card top. Every
 * detected rank row should land near origin + row * step; this rejects
 * accidental pairwise distances caused by a missed row or a glyph edge.
 */
export function estimateStackStepFromAlignedRows(
  positionsByColumn: ReadonlyArray<readonly number[]>,
  originsByColumn: ReadonlyArray<number | null>,
  cardWidth: number,
  priorStep: number,
): StackStepFit {
  const minimum = cardWidth * 0.27;
  const maximum = cardWidth * 0.68;
  let best:
    | {
        step: number;
        matches: number;
        residual: number;
        score: number;
        usedColumns: number;
      }
    | null = null;

  for (let step = minimum; step <= maximum; step += 0.5) {
    let matches = 0;
    let residual = 0;
    let usedColumns = 0;
    let maximumRow = 0;
    for (let column = 0; column < positionsByColumn.length; column += 1) {
      const origin = originsByColumn[column];
      if (origin === null || origin === undefined) {
        continue;
      }
      let columnMatches = 0;
      for (const position of positionsByColumn[column]) {
        const delta = position - origin;
        if (delta < step * 0.45 || delta > step * 13) {
          continue;
        }
        const row = Math.round(delta / step);
        const rowResidual = Math.abs(delta - row * step);
        if (rowResidual <= step * 0.22) {
          columnMatches += 1;
          residual += rowResidual;
          maximumRow = Math.max(maximumRow, row);
        }
      }
      matches += columnMatches;
      if (columnMatches > 0) {
        usedColumns += 1;
      }
    }
    if (matches < 3 || maximumRow > 13) {
      continue;
    }
    const averageResidual = residual / matches;
    const score =
      matches * 10 +
      usedColumns * 2 -
      averageResidual * 3 -
      Math.abs(step - priorStep) * 0.35;
    if (!best || score > best.score) {
      best = {
        step,
        matches,
        residual: averageResidual,
        score,
        usedColumns,
      };
    }
  }

  if (!best) {
    return {
      step: priorStep,
      evidenceCount: 0,
      residual: 0,
      usedPrior: true,
      confidence: 0.38,
    };
  }
  const useObserved =
    best.matches >= 4 &&
    best.usedColumns >= 2 &&
    best.residual <= cardWidth * 0.06 &&
    Math.abs(best.step - priorStep) <= cardWidth * 0.22;
  return {
    step: useObserved ? best.step : priorStep,
    evidenceCount: best.matches,
    residual: best.residual,
    usedPrior: !useObserved,
    confidence: useObserved
      ? clamp(0.62 + best.usedColumns * 0.06 - best.residual / cardWidth, 0.5, 0.96)
      : clamp(0.4 + best.matches * 0.03, 0.35, 0.64),
  };
}

/**
 * Register the first visible rank block in each column to a shared tableau
 * top. The profile prior bounds the search so occupied cells above the
 * tableau are not mistaken for the first tableau row.
 */
export function registerTableauTop(
  firstBlockTopsByColumn: ReadonlyArray<number | null>,
  priorTop: number,
  cardWidth: number,
  cardHeight: number,
): TableauTopFit {
  const blockMargin = cardWidth * 0.055;
  const candidates = firstBlockTopsByColumn
    .map((top) => (top === null ? null : top - blockMargin))
    .filter((top): top is number => top !== null)
    .filter(
      (top) =>
        top >= priorTop - cardHeight * 0.92 &&
        top <= priorTop + cardHeight * 0.92,
    );
  if (candidates.length === 0) {
    return {
      top: priorTop,
      supportingColumns: 0,
      residual: 0,
      usedPrior: true,
      confidence: 0.4,
    };
  }

  let best:
    | {
        top: number;
        members: number[];
        residual: number;
        score: number;
      }
    | null = null;
  for (const seed of candidates) {
    const members = candidates.filter(
      (candidate) => Math.abs(candidate - seed) <= cardWidth * 0.24,
    );
    const top = median(members);
    const residual =
      members.reduce((sum, value) => sum + Math.abs(value - top), 0) /
      members.length;
    const score =
      members.length * 1_000 -
      Math.abs(top - priorTop) * 1.5 -
      residual * 4;
    if (!best || score > best.score) {
      best = { top, members, residual, score };
    }
  }
  if (!best) {
    return {
      top: priorTop,
      supportingColumns: 0,
      residual: 0,
      usedPrior: true,
      confidence: 0.4,
    };
  }
  const useObserved =
    best.members.length >= 3 &&
    best.residual <= cardWidth * 0.06 &&
    Math.abs(best.top - priorTop) <= cardHeight * 0.95;
  return {
    top: useObserved ? best.top : priorTop,
    supportingColumns: best.members.length,
    residual: best.residual,
    usedPrior: !useObserved,
    confidence: useObserved
      ? clamp(0.67 + best.members.length * 0.035 - best.residual / cardWidth, 0.5, 0.97)
      : clamp(0.42 + best.members.length * 0.035, 0.4, 0.72),
  };
}
