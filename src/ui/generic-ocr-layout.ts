export interface OcrCardPairMarker {
  /** Horizontal center of the visible rank glyph. */
  x: number;
  /** Top edge of the visible rank glyph. */
  y: number;
  /** Width of the rank glyph used as a glyph-size hint. */
  width: number;
  /** Height of the rank glyph used as a glyph-size hint. */
  height: number;
  rank: number;
  suit: number | null;
  rankConfidence: number;
  suitConfidence: number;
}

export interface OcrPairColumn {
  x: number;
  width: number;
  pairs: OcrCardPairMarker[];
}

export interface OcrTableauColumn {
  slot: number;
  left: number;
  width: number;
  x: number;
  observed: boolean;
}

export interface OcrTableauLattice {
  cardWidth: number;
  pitch: number;
  baseX: number;
  columns: OcrTableauColumn[];
}

export interface OcrTopCell {
  pair: OcrCardPairMarker;
  role: "foundation" | "freecell";
  confidence: number;
  reason: string;
}

export interface OcrTopCellClassification {
  foundations: OcrTopCell[];
  freeCells: OcrTopCell[];
  tableau: OcrCardPairMarker[];
}

const TABLEAU_COLUMN_COUNT = 8;
const EPSILON = 1e-9;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function pairConfidence(pair: OcrCardPairMarker): number {
  const rank = clamp(pair.rankConfidence, 0.15, 1);
  const suit = pair.suit === null ? 0.4 : clamp(pair.suitConfidence, 0.2, 1);
  return rank * 0.65 + suit * 0.35;
}

function alignedByX(
  left: OcrCardPairMarker,
  right: OcrCardPairMarker,
  tolerance: number,
): boolean {
  return Math.abs(left.x - right.x) <= tolerance;
}

/**
 * Estimate tableau stack spacing from the closest repeated vertical distance
 * between rank/suit pairs that share the same column x-position.
 */
export function estimateOcrPairStackStep(
  pairs: readonly OcrCardPairMarker[],
  cardWidth: number,
  imageHeight: number,
): number | null {
  if (pairs.length < 3 || cardWidth <= 0 || imageHeight <= 0) {
    return null;
  }

  const xTolerance = Math.max(3, cardWidth * 0.24);
  const minimumStep = Math.max(3, median(pairs.map((pair) => pair.height)) * 0.55);
  const maximumStep = Math.max(minimumStep, cardWidth * 0.85);
  const bucketSize = Math.max(1, cardWidth * 0.025);
  const buckets = new Map<
    number,
    { weight: number; count: number; samples: number[] }
  >();

  const ordered = [...pairs].sort((left, right) => left.x - right.x || left.y - right.y);
  for (let first = 0; first < ordered.length; first += 1) {
    const start = ordered[first];
    let nearestBelow: OcrCardPairMarker | null = null;
    for (let second = first + 1; second < ordered.length; second += 1) {
      const candidate = ordered[second];
      if (!alignedByX(start, candidate, xTolerance)) {
        continue;
      }
      const delta = candidate.y - start.y;
      if (delta <= minimumStep * 0.45) {
        continue;
      }
      if (delta <= maximumStep && (!nearestBelow || candidate.y < nearestBelow.y)) {
        nearestBelow = candidate;
      }
    }
    if (!nearestBelow) {
      continue;
    }
    const delta = nearestBelow.y - start.y;
    const key = Math.round(delta / bucketSize);
    const bucket = buckets.get(key) ?? { weight: 0, count: 0, samples: [] };
    bucket.weight += Math.sqrt(pairConfidence(start) * pairConfidence(nearestBelow));
    bucket.count += 1;
    bucket.samples.push(delta);
    buckets.set(key, bucket);
  }

  // OCR boxes for the same illustrated rank row can drift by one or two
  // analysis pixels. Consolidate adjacent histogram buckets before requiring
  // repeated support so a single jittery row does not suppress the fallback.
  const bucketEntries = [...buckets.entries()].sort(
    (left, right) => left[0] - right[0],
  );
  const merged: Array<{
    center: number;
    weight: number;
    count: number;
    samples: number[];
  }> = [];
  const mergeTolerance = Math.max(
    1,
    Math.round(cardWidth * 0.025 / bucketSize),
  );
  for (const [key, bucket] of bucketEntries) {
    const previous = merged.at(-1);
    if (previous && key - previous.center <= mergeTolerance) {
      const combinedWeight = previous.weight + bucket.weight;
      previous.center =
        (previous.center * previous.weight + key * bucket.weight) /
        Math.max(EPSILON, combinedWeight);
      previous.weight = combinedWeight;
      previous.count += bucket.count;
      previous.samples.push(...bucket.samples);
    } else {
      merged.push({
        center: key,
        weight: bucket.weight,
        count: bucket.count,
        samples: [...bucket.samples],
      });
    }
  }
  const ranked = merged
    .filter((bucket) => bucket.count >= 2)
    .sort(
      (left, right) =>
        right.weight - left.weight ||
        right.count - left.count ||
        left.center - right.center,
    );
  const strongest = ranked[0];
  if (!strongest) {
    return null;
  }

  let selected = strongest;
  for (const candidate of [...ranked].sort(
    (left, right) => left.center - right.center,
  )) {
    const fundamental = candidate.center * bucketSize;
    if (
      candidate.center < strongest.center &&
      candidate.count >= 2 &&
      candidate.weight >= strongest.weight * 0.55 &&
      fundamental >= minimumStep
    ) {
      selected = candidate;
      break;
    }
  }
  return Math.round(median(selected.samples));
}

/**
 * Group rank/suit pairs that share a column and whose vertical positions are
 * consistent with a repeating tableau stack interval.
 */
export function groupOcrPairsIntoColumns(
  pairs: readonly OcrCardPairMarker[],
  stackStep: number,
  xTolerance?: number,
): OcrPairColumn[] {
  if (pairs.length === 0 || stackStep <= 0) {
    return [];
  }
  const tolerance =
    xTolerance ??
    clamp(median(pairs.map((pair) => pair.width)) * 1.35, 4, stackStep * 1.2);
  const groups: Array<{
    x: number;
    width: number;
    pairs: OcrCardPairMarker[];
  }> = [];

  for (const pair of [...pairs].sort((left, right) => left.x - right.x || left.y - right.y)) {
    const candidates = groups
      .map((group) => ({
        group,
        distance: Math.abs(pair.x - group.x),
        verticalFit: Math.min(
          ...group.pairs.map((member) => {
            const rows = Math.abs(pair.y - member.y) / stackStep;
            const nearestRow = Math.max(1, Math.round(rows));
            return Math.abs(rows - nearestRow) * stackStep;
          }),
        ),
      }))
      .filter(
        (candidate) =>
          candidate.distance <= tolerance &&
          candidate.verticalFit <= stackStep * 0.36,
      )
      .sort(
        (left, right) =>
          left.distance - right.distance ||
          left.verticalFit - right.verticalFit,
      );
    const target = candidates[0]?.group;
    if (!target) {
      groups.push({ x: pair.x, width: pair.width, pairs: [pair] });
      continue;
    }
    const sameRow = target.pairs.find(
      (member) => Math.abs(member.y - pair.y) <= stackStep * 0.38,
    );
    if (sameRow) {
      if (
        pair.rankConfidence + pair.suitConfidence >
          sameRow.rankConfidence + sameRow.suitConfidence + 0.2 ||
        (pair.x < sameRow.x &&
          pair.rankConfidence + pair.suitConfidence >=
            sameRow.rankConfidence + sameRow.suitConfidence - 0.2)
      ) {
        target.pairs[target.pairs.indexOf(sameRow)] = pair;
        target.x =
          target.pairs.reduce((sum, member) => sum + member.x, 0) /
          target.pairs.length;
        target.width = Math.max(
          ...target.pairs.map((member) => member.width),
        );
      }
      continue;
    }
    const count = target.pairs.length;
    target.x = (target.x * count + pair.x) / (count + 1);
    target.width = Math.max(target.width, pair.width);
    target.pairs.push(pair);
  }

  return groups
    .map((group) => {
      const xTolerance = Math.max(
        4,
        median(group.pairs.map((pair) => pair.width)) * 1.4,
      );
      const clusters: OcrCardPairMarker[][] = [];
      for (const pair of [...group.pairs].sort(
        (left, right) => left.x - right.x,
      )) {
        const cluster = clusters.find(
          (members) =>
            Math.abs(
              members.reduce((sum, member) => sum + member.x, 0) /
                members.length -
                pair.x,
            ) <= xTolerance,
        );
        if (cluster) {
          cluster.push(pair);
        } else {
          clusters.push([pair]);
        }
      }
      const selected = clusters
        .map((members) => ({
          members,
          x:
            members.reduce((sum, member) => sum + member.x, 0) /
            members.length,
        }))
        .sort(
          (left, right) =>
            right.members.length - left.members.length ||
            left.x - right.x,
        )[0]?.members ?? group.pairs;
      return {
        x:
          selected.reduce((sum, pair) => sum + pair.x, 0) /
          selected.length,
        width: Math.max(...selected.map((pair) => pair.width)),
        pairs: selected.sort((left, right) => left.y - right.y),
      };
    })
    .sort((left, right) => left.x - right.x);
}

function latticeFit(
  observations: readonly number[],
  pitch: number,
): { baseX: number; error: number; occupiedSlots: number[] } | null {
  if (pitch <= 0) {
    return null;
  }
  let best: { baseX: number; error: number; occupiedSlots: number[] } | null = null;
  for (const observed of observations) {
    for (let slot = 0; slot < TABLEAU_COLUMN_COUNT; slot += 1) {
      const baseX = observed - slot * pitch;
      let error = 0;
      const occupiedSlots: number[] = [];
      let valid = true;
      for (const point of observations) {
        const estimatedSlot = Math.round((point - baseX) / pitch);
        if (estimatedSlot < 0 || estimatedSlot >= TABLEAU_COLUMN_COUNT) {
          valid = false;
          break;
        }
        error += Math.abs(point - (baseX + estimatedSlot * pitch));
        occupiedSlots.push(estimatedSlot);
      }
      if (!valid || new Set(occupiedSlots).size !== observations.length) {
        continue;
      }
      const score = error / observations.length;
      if (!best || score < best.error) {
        best = { baseX, error: score, occupiedSlots };
      }
    }
  }
  return best;
}

/**
 * Fit equally spaced tableau columns while allowing unoccupied slots between
 * observed columns. This recovers the minimum pitch and empty columns.
 */
export function inferOcrTableauColumnLattice(
  observations: ReadonlyArray<{ x: number; pairWidth: number }>,
  imageWidth: number,
): OcrTableauLattice | null {
  if (observations.length === 0 || imageWidth <= 0) {
    return null;
  }
  const sorted = [...observations]
    .filter((observation) => Number.isFinite(observation.x))
    .sort((left, right) => left.x - right.x);
  const deduped = sorted.filter(
    (observation, index) =>
      index === 0 ||
      Math.abs(observation.x - sorted[index - 1].x) >
        Math.max(2, observation.pairWidth * 0.7),
  );
  if (deduped.length === 0) {
    return null;
  }

  const xs = deduped.map((observation) => observation.x);
  const pairWidth = median(
    deduped.map((observation) => observation.pairWidth).filter((width) => width > 0),
  );
  const initialCardWidth = clamp(
    pairWidth * 4.2,
    imageWidth * 0.025,
    imageWidth * 0.17,
  );
  const pitchCandidates = new Map<number, number>();
  const addPitch = (pitch: number, support: number): void => {
    if (
      pitch >= imageWidth * 0.012 &&
      pitch <= imageWidth * 0.2
    ) {
      const key = Math.round(pitch * 10);
      pitchCandidates.set(key, (pitchCandidates.get(key) ?? 0) + support);
    }
  };
  for (let first = 0; first < xs.length; first += 1) {
    for (let second = first + 1; second < xs.length; second += 1) {
      const distance = xs[second] - xs[first];
      for (let slots = 1; slots < TABLEAU_COLUMN_COUNT; slots += 1) {
        addPitch(distance / slots, 1);
      }
    }
  }
  if (pitchCandidates.size === 0) {
    if (deduped.length < 2) {
      const pitch = initialCardWidth * 1.12;
      const centeredX = imageWidth / 2;
      const occupiedSlot = clamp(
        Math.round((deduped[0].x - centeredX) / pitch + 3.5),
        0,
        TABLEAU_COLUMN_COUNT - 1,
      );
      const baseX = deduped[0].x - occupiedSlot * pitch;
      const cardWidth = Math.min(initialCardWidth, pitch * 0.9);
      return {
        cardWidth,
        pitch,
        baseX,
        columns: Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, slot) => ({
          slot,
          x: baseX + slot * pitch,
          left: baseX + slot * pitch - cardWidth * 0.15,
          width: cardWidth,
          observed: slot === occupiedSlot,
        })),
      };
    }
    return null;
  }

  let best:
    | {
        pitch: number;
        baseX: number;
        score: number;
        fitError: number;
        occupiedSlots: number[];
        support: number;
      }
    | null = null;
  for (const [key, support] of pitchCandidates) {
    const pitch = key / 10;
    const fit = latticeFit(xs, pitch);
    if (!fit) {
      continue;
    }
    const coverage = new Set(fit.occupiedSlots).size;
    const score =
      fit.error +
      Math.abs(pitch - initialCardWidth * 1.16) * 0.04 -
      support * 0.6 -
      coverage * 0.2;
    if (!best || score < best.score) {
      best = {
        pitch,
        baseX: fit.baseX,
        score,
        fitError: fit.error,
        occupiedSlots: fit.occupiedSlots,
        support,
      };
    }
  }
  if (!best || best.fitError > best.pitch * 0.35) {
    return null;
  }

  const cardWidth = clamp(
    Math.max(initialCardWidth, best.pitch * 0.72),
    best.pitch * 0.55,
    best.pitch * 0.92,
  );
  const tolerance = Math.max(3, cardWidth * 0.3);
  return {
    cardWidth,
    pitch: best.pitch,
    baseX: best.baseX,
    columns: Array.from({ length: TABLEAU_COLUMN_COUNT }, (_, slot) => {
      const x = best.baseX + slot * best.pitch;
      const observed = xs.some((point) => Math.abs(point - x) <= tolerance);
      return {
        slot,
        x,
        left: x - cardWidth * 0.15,
        width: cardWidth,
        observed,
      };
    }),
  };
}

function columnForPair(
  pair: OcrCardPairMarker,
  columns: readonly OcrPairColumn[],
  tolerance: number,
): OcrPairColumn | null {
  return (
    columns
      .map((column) => ({
        column,
        distance: Math.abs(column.x - pair.x),
      }))
      .filter((candidate) => candidate.distance <= tolerance)
      .sort((left, right) => left.distance - right.distance)[0]?.column ?? null
  );
}

function inRepeatingStack(
  pair: OcrCardPairMarker,
  column: OcrPairColumn,
  stackStep: number,
): boolean {
  if (column.pairs.length < 2 || stackStep <= 0) {
    return false;
  }
  const top = column.pairs[0].y;
  const bottom = column.pairs[column.pairs.length - 1].y;
  if (bottom - top < stackStep * 0.7) {
    return false;
  }
  const row = (pair.y - top) / stackStep;
  return Math.abs(row - Math.round(row)) <= 0.35;
}

/**
 * Separate unstacked cards into foundation and free-cell candidates.
 *
 * Foundation evidence is an occupied card whose lower cards of the same suit
 * are absent. Free-cell evidence is a single unstacked card with at least one
 * lower same-suit card visible elsewhere. Horizontal or vertical alignment
 * with another top-cell candidate strengthens both classifications.
 */
export function classifyOcrTopCells(
  pairs: readonly OcrCardPairMarker[],
  columns: readonly OcrPairColumn[],
  options: {
    cardWidth: number;
    stackStep: number;
    tableauTop?: number;
  },
): OcrTopCellClassification {
  const { cardWidth, stackStep, tableauTop } = options;
  if (pairs.length === 0 || cardWidth <= 0 || stackStep <= 0) {
    return { foundations: [], freeCells: [], tableau: [...pairs] };
  }

  const xTolerance = Math.max(4, cardWidth * 0.32);
  const rowTolerance = Math.max(4, Math.min(stackStep * 0.45, cardWidth * 0.28));
  const inferredTableauTop =
    tableauTop ??
    median(
      columns
        .filter((column) => column.pairs.length >= 2)
        .map((column) => column.pairs[0].y),
    );
  const stackedPairs = new Set<OcrCardPairMarker>();
  for (const column of columns) {
    if (column.pairs.length < 2) {
      continue;
    }
    for (const pair of column.pairs) {
      if (
        pair.y >= inferredTableauTop - stackStep * 0.25 &&
        inRepeatingStack(pair, column, stackStep)
      ) {
        stackedPairs.add(pair);
      }
    }
  }

  const candidates = pairs.filter((pair) => {
    if (stackedPairs.has(pair)) {
      return false;
    }
    const column = columnForPair(pair, columns, xTolerance);
    if (
      inferredTableauTop > 0 &&
      pair.y >= inferredTableauTop - stackStep * 0.25 &&
      column?.pairs.length !== 1
    ) {
      return false;
    }
    return true;
  });
  if (candidates.length === 0) {
    return { foundations: [], freeCells: [], tableau: [...pairs] };
  }

  const alignedWithAnother = (pair: OcrCardPairMarker): boolean =>
    candidates.some(
      (other) =>
        other !== pair &&
        (Math.abs(other.y - pair.y) <= rowTolerance ||
          Math.abs(other.x - pair.x) <= xTolerance),
    );
  const topCells: OcrTopCell[] = [];
  for (const pair of candidates) {
    const sameSuit = pairs.filter(
      (other) => other !== pair && pair.suit !== null && other.suit === pair.suit,
    );
    const lowerSameSuit = sameSuit.filter((other) => other.rank < pair.rank);
    const aligned = alignedWithAnother(pair);
    const nearTop =
      inferredTableauTop <= 0 ||
      pair.y <= inferredTableauTop + stackStep * 0.2;
    if (!aligned && !nearTop) {
      continue;
    }
    if (pair.suit !== null && lowerSameSuit.length === 0) {
      topCells.push({
        pair,
        role: "foundation",
        confidence: clamp(
          pairConfidence(pair) + (aligned ? 0.08 : 0) + (nearTop ? 0.08 : 0),
          0,
          0.96,
        ),
        reason: "No lower same-suit card is visible, so this card indicates foundation progress.",
      });
    } else if (lowerSameSuit.length > 0) {
      topCells.push({
        pair,
        role: "freecell",
        confidence: clamp(
          pairConfidence(pair) +
            Math.min(0.16, lowerSameSuit.length * 0.03) +
            (aligned ? 0.06 : 0),
          0,
          0.94,
        ),
        reason: "A lower same-suit card remains visible elsewhere, so this unstacked card indicates a free cell.",
      });
    }
  }

  const chosen = topCells
    .sort(
      (left, right) =>
        right.confidence - left.confidence ||
        left.pair.y - right.pair.y ||
        left.pair.x - right.pair.x,
    )
    .filter(
      (cell, index, all) =>
        all.findIndex(
          (other) =>
            other.pair === cell.pair ||
            (Math.abs(other.pair.x - cell.pair.x) <= xTolerance * 0.35 &&
              Math.abs(other.pair.y - cell.pair.y) <= rowTolerance * 0.35),
        ) === index,
    );
  const topPairs = new Set(chosen.map((cell) => cell.pair));
  return {
    foundations: chosen
      .filter((cell) => cell.role === "foundation")
      .sort((left, right) => left.pair.x - right.pair.x || left.pair.y - right.pair.y),
    freeCells: chosen
      .filter((cell) => cell.role === "freecell")
      .sort((left, right) => left.pair.x - right.pair.x || left.pair.y - right.pair.y),
    tableau: pairs.filter((pair) => !topPairs.has(pair)),
  };
}

/**
 * Count visible tableau rows for each inferred lattice column. OCR pairs are
 * mapped to the nearest row from the common tableau top and stack step.
 */
export function countOcrTableauRows(
  pairs: readonly OcrCardPairMarker[],
  lattice: OcrTableauLattice,
  tableauTop: number,
  stackStep: number,
): number[] {
  if (stackStep <= 0 || lattice.columns.length !== TABLEAU_COLUMN_COUNT) {
    return Array<number>(TABLEAU_COLUMN_COUNT).fill(0);
  }
  return lattice.columns.map((column) => {
    const rows = pairs
      .filter(
        (pair) =>
          Math.abs(pair.x - column.x) <=
          Math.max(4, lattice.cardWidth * 0.38),
      )
      .map((pair) =>
        clamp(
          Math.round((pair.y - tableauTop) / stackStep),
          0,
          12,
        ),
      );
    return rows.length === 0 ? 0 : Math.max(...rows) + 1;
  });
}
