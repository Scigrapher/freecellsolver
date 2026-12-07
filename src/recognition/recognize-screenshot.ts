import {
  cardCode,
  rankOf,
  suitOf,
  type Card,
} from "../solver/cards";
import type { PositionSnapshot } from "../solver/state";
import type { EditorPosition } from "../ui/position-editor";
import type {
  RecognitionCropDiagnostic,
  RecognitionDiagnosticsSnapshot,
} from "../ui/recognition-diagnostics";
import {
  adjustTableauCountsForDeck,
  detectBoardGeometry,
  type BoardGeometry,
  type Rect,
  type RgbaImage,
} from "./board-geometry";
import {
  matchVisibleCardStrip,
  selectCardFaceProfile,
  type CardProfileSelectionSample,
} from "./card-matcher";
import {
  getCardFaceProfilesForPlatformAndSize,
  getAllCardFaceProfiles,
} from "./card-face-profiles";
import type { CardFaceProfile } from "./card-face-profile";
import {
  detectMobileBoardGeometry,
  mobileBoardGeometryToBoardGeometry,
} from "./mobile-board-geometry";
import {
  analyzeFoundationCards,
  decodeBoard,
  type RecognitionNode,
} from "./decode-board";

export interface ScreenshotRecognition {
  gameName: string;
  gameId: "microsoft-solitaire-freecell" | "unknown";
  gameConfidence: number;
  imageWidth: number;
  imageHeight: number;
  tableauCounts: number[];
  snapshot: PositionSnapshot | null;
  reviewPosition: EditorPosition;
  confidence: number;
  recognizedCards: number;
  unknownCards: Card[];
  warnings: string[];
  cardFaceProfile: {
    id: string;
    label: string;
  };
  boardProfile: {
    id:
      | "microsoft-solitaire-desktop"
      | "microsoft-solitaire-mobile";
    orientation: "desktop" | "portrait" | "landscape";
  };
  geometry: BoardGeometry;
  metrics: {
    visibleCards: number;
    meanLocalScore: number;
    meanStripScore: number;
    strongCardFraction: number;
  };
  diagnostics: RecognitionDiagnosticsSnapshot;
}

export type ScreenshotProgress = (update: {
  label: string;
  progress: number;
}) => void;

const GAME_NAME = "Microsoft Solitaire FreeCell";
const MIN_GAME_CONFIDENCE = 0.46;
const MIN_NODE_SCORE = 0.3;
const MIN_MEAN_STRIP_SCORE = 0.62;
export const CARD_FACE_NOT_RECOGNIZED_MESSAGE =
  "The screenshot matches a FreeCell board, but its card faces were not recognized. Switch Microsoft Solitaire to one of its included card themes and try again.";

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function cropDiagnostic(
  node: RecognitionNode,
  index: number,
): RecognitionCropDiagnostic {
  const prediction = node.match.candidates[0];
  return {
    id: `card-${index}`,
    kind:
      node.kind === "tableau"
        ? "tableau-column"
        : "top-slot",
    rect: node.rect,
    column: node.column,
    row: node.row,
    slot: node.slot,
    prediction: {
      card: prediction ? cardCode(prediction.card) : null,
      rank: prediction ? cardCode(prediction.card).slice(0, -1) : null,
      suit: prediction ? cardCode(prediction.card).slice(-1) : null,
      confidence: node.match.confidence,
      candidates: node.match.candidates.slice(0, 8).map((candidate) => ({
        card: cardCode(candidate.card),
        score: clamp((candidate.score + 0.2) / 1.2, 0, 1),
        status:
          candidate === prediction
            ? "accepted"
            : candidate.score < MIN_NODE_SCORE
              ? "rejected"
              : "ambiguous",
        reason:
          candidate === prediction
            ? "Highest local card-face similarity."
            : "Lower local card-face similarity.",
      })),
      decision: {
        status:
          node.match.confidence >= 0.5
            ? "accepted"
            : node.match.confidence >= 0.38
              ? "ambiguous"
              : "rejected",
        reason: `Color ${node.match.color}, margin ${node.match.margin.toFixed(3)}.`,
        confidence: node.match.confidence,
        margin: node.match.margin,
      },
    },
    notes: [
      `Rank ${prediction ? rankOf(prediction.card) + 1 : "unknown"}.`,
      `Suit ${prediction ? suitOf(prediction.card) : "unknown"}.`,
    ],
  };
}

function makeDiagnostics(
  image: RgbaImage,
  geometry: BoardGeometry,
  nodes: readonly RecognitionNode[],
  gameConfidence: number,
  cardFaceProfile: CardFaceProfile,
): RecognitionDiagnosticsSnapshot {
  return {
    schemaVersion: "freecell-recognition-diagnostics/v2",
    image: {
      width: image.width,
      height: image.height,
      analysisWidth: image.width,
      analysisHeight: image.height,
    },
    sourceProfile: {
      id: "microsoft-solitaire-freecell",
      confidence: gameConfidence,
      method: "card-face-descriptor-and-grid",
      reason:
        `Matched the ${cardFaceProfile.label} top-strip descriptors, eight-column tableau, free-cell row, and foundation row.`,
    },
    geometry: [
      {
        id: "tableau-grid",
        kind: "tableau-lattice",
        rects: geometry.columns,
        notes: [
          `Pitch ${geometry.tableauPitch.toFixed(2)} px.`,
          `Stack step ${geometry.stackStep.toFixed(2)} px.`,
        ],
      },
      {
        id: "top-row-grid",
        kind: "top-slot-lattice",
        rects: geometry.topSlots,
        notes: ["Four free cells followed by four foundations."],
      },
    ],
    anchors: geometry.observedColumns.map(({ column, blob }) => ({
      id: `tableau-column-${column}`,
      kind: "column-center",
      rect: blob,
      confidence: 0.9,
      method: "card-face-components",
      notes: [`Observed ${geometry.tableauCounts[column]} cards.`],
    })),
    crops: nodes.map(cropDiagnostic),
  };
}

function nodeRect(
  x: number,
  y: number,
  cardWidth: number,
  cardHeight: number,
): Rect {
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(8, Math.round(cardWidth)),
    height: Math.max(8, Math.round(cardHeight)),
  };
}

function topCardCropRects(
  geometry: BoardGeometry,
  card: BoardGeometry["topCards"][number],
): Rect[] {
  const slot = geometry.topSlots[card.slot];
  const leftCandidates = [
    slot.x,
    card.x,
    card.x + Math.round((card.width - geometry.cardWidth) / 2),
    card.x + Math.round(card.width - geometry.cardWidth),
  ];
  return [...new Set(leftCandidates.map((x) => Math.round(x)))].map((x) =>
    nodeRect(
      x,
      slot.y,
      geometry.cardWidth,
      geometry.cardHeight,
    ),
  );
}

function alignedTopCardRect(
  geometry: BoardGeometry,
  card: BoardGeometry["topCards"][number],
): Rect {
  const slotX = geometry.topSlots[card.slot].x;
  return topCardCropRects(geometry, card).sort(
    (left, right) =>
      Math.abs(left.x - slotX) - Math.abs(right.x - slotX),
  )[0];
}

function matchTopNodes(
  image: RgbaImage,
  geometry: BoardGeometry,
  profile: CardFaceProfile,
): RecognitionNode[] {
  const nodes: RecognitionNode[] = [];
  const seenSlots = new Set<number>();
  for (const card of [...geometry.topCards].sort(
    (left, right) => right.pixels - left.pixels,
  )) {
    if (seenSlots.has(card.slot)) {
      continue;
    }
    seenSlots.add(card.slot);
    // Components and slot estimates can both be shifted slightly by scenery.
    // Re-evaluate the small set of plausible card-left positions and keep the
    // strongest face match.
    let rect = alignedTopCardRect(geometry, card);
    let match = matchVisibleCardStrip(
      image,
      rect,
      profile,
      geometry.cardHeight,
    );
    for (const candidate of topCardCropRects(geometry, card)) {
      if (candidate.x === rect.x) {
        continue;
      }
      const candidateMatch = matchVisibleCardStrip(
        image,
        candidate,
        profile,
        geometry.cardHeight,
      );
      if (candidateMatch.confidence > match.confidence) {
        rect = candidate;
        match = candidateMatch;
      }
    }
    nodes.push({
      kind: card.slot >= 4 ? "foundation" : "freecell",
      slot: card.slot,
      rect,
      match,
    });
  }
  return nodes;
}

function matchTableauNodes(
  image: RgbaImage,
  geometry: BoardGeometry,
  profile: CardFaceProfile,
): RecognitionNode[] {
  const nodes: RecognitionNode[] = [];
  for (let column = 0; column < geometry.columns.length; column += 1) {
    const count = geometry.tableauCounts[column];
    const step =
      geometry.columnSteps[column] > 0
        ? geometry.columnSteps[column]
        : geometry.stackStep;
    for (let row = 0; row < count; row += 1) {
      const rect = nodeRect(
        geometry.columns[column].x,
        geometry.tableauTop + row * step,
        geometry.cardWidth,
        geometry.cardHeight,
      );
      nodes.push({
        kind: "tableau",
        column,
        row,
        rect,
        match: matchVisibleCardStrip(image, rect, profile, step),
      });
    }
  }
  return nodes;
}

function collectProfileSelectionSamples(
  geometry: BoardGeometry,
): CardProfileSelectionSample[] {
  const samples: CardProfileSelectionSample[] = [];
  for (let column = 0; column < geometry.columns.length; column += 1) {
    if (geometry.tableauCounts[column] === 0 || samples.length >= 8) {
      continue;
    }
    samples.push({
      rect: nodeRect(
        geometry.columns[column].x,
        geometry.tableauTop,
        geometry.cardWidth,
        geometry.cardHeight,
      ),
    });
  }
  const seenSlots = new Set<number>();
  for (const card of [...geometry.topCards].sort(
    (left, right) => right.pixels - left.pixels,
  )) {
    if (seenSlots.has(card.slot) || samples.length >= 16) {
      continue;
    }
    seenSlots.add(card.slot);
    samples.push({ rect: alignedTopCardRect(geometry, card) });
  }
  return samples;
}

export function recognizeScreenshot(
  image: RgbaImage,
  profileOrProfiles:
    | CardFaceProfile
    | readonly CardFaceProfile[] = getAllCardFaceProfiles(),
  progress: ScreenshotProgress = () => {},
): ScreenshotRecognition {
  const profiles = Array.isArray(profileOrProfiles)
    ? profileOrProfiles
    : [profileOrProfiles];
  if (profiles.length === 0) {
    throw new Error("No card-face profiles are available.");
  }
  progress({ label: "Locating card positions", progress: 0.08 });
  const mobileGeometry = detectMobileBoardGeometry(image);
  const detectedGeometry = mobileGeometry
    ? mobileBoardGeometryToBoardGeometry(mobileGeometry)
    : detectBoardGeometry(image);
  if (!detectedGeometry) {
    throw new Error(
      "The screenshot does not contain a recognizable FreeCell board.",
    );
  }
  progress({ label: "Identifying the card theme", progress: 0.16 });
  const isMobile =
    detectedGeometry.profileId === "microsoft-solitaire-mobile";
  // Mobile screenshots can use either the small iPhone faces or the large
  // iPad/Android faces, so let descriptor similarity select the size family.
  const sizedProfiles = isMobile
    ? getAllCardFaceProfiles()
    : getCardFaceProfilesForPlatformAndSize("uwp", "large");
  const matchingSizeProfiles = profiles.filter((profile) =>
    sizedProfiles.some((candidate) => candidate.id === profile.id),
  );
  const profileCandidates =
    matchingSizeProfiles.length > 0 ? matchingSizeProfiles : profiles;
  let selectedProfile = profileCandidates[0];
  if (profileCandidates.length > 1) {
    const selectionSamples =
      collectProfileSelectionSamples(detectedGeometry);
    const selection = selectCardFaceProfile(
      image,
      selectionSamples,
      profileCandidates,
    );
    selectedProfile = selection.profile;
    // Several Microsoft themes share the same bright UWP rank/suit strip.
    // Keep Classic as the deterministic mobile tie-breaker when it is
    // effectively tied for the best descriptor score.
    if (isMobile) {
      const classic = profileCandidates.find(
        (profile) => profile.id === "ms-uwp-small-classic",
      );
      const classicScore = selection.scores.find(
        (score) => score.profile.id === classic?.id,
      )?.score;
      if (
        classic &&
        classicScore !== undefined &&
        selection.score - classicScore <= 0.01
      ) {
        selectedProfile = classic;
      }
    }
    if (!isMobile) {
      const classic = profileCandidates.find(
        (profile) => profile.id === "ms-classic",
      );
      if (classic && classic.id !== selection.profile.id) {
        const comparison = selectCardFaceProfile(
          image,
          selectionSamples,
          [classic, selection.profile],
        );
        const classicScore = comparison.scores.find(
          (score) => score.profile.id === classic.id,
        )?.score;
        const selectedScore = comparison.scores.find(
          (score) => score.profile.id === selection.profile.id,
        )?.score;
        if (
          classicScore !== undefined &&
          selectedScore !== undefined &&
          selectedScore - classicScore <= 0.09
        ) {
          try {
            return recognizeScreenshot(image, [classic], progress);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message === CARD_FACE_NOT_RECOGNIZED_MESSAGE
            ) {
              return recognizeScreenshot(
                image,
                [selection.profile],
                progress,
              );
            }
            throw error;
          }
        }
      }
    }
  }
  progress({ label: "Matching top-row cards", progress: 0.3 });
  const topNodes = matchTopNodes(image, detectedGeometry, selectedProfile);
  const foundation = analyzeFoundationCards(topNodes);
  const freeCellCount = topNodes.filter(
    (node) => node.kind === "freecell",
  ).length;
  const expectedTableauCards =
    52 -
    foundation.counts.reduce((total, count) => total + count, 0) -
    freeCellCount;
  const geometry = adjustTableauCountsForDeck(
    detectedGeometry,
    expectedTableauCards,
  );
  progress({ label: "Matching tableau cards", progress: 0.4 });
  const tableauNodes = matchTableauNodes(image, geometry, selectedProfile);
  const nodes = [...tableauNodes, ...topNodes];
  if (nodes.length < 6) {
    throw new Error(
      "Not enough visible cards were found to identify a FreeCell game.",
    );
  }
  const localScores = nodes.map((node) => node.match.candidates[0]?.score ?? 0);
  const acceptedLocal = localScores.filter(
    (score) => score >= MIN_NODE_SCORE,
  ).length;
  const stripScores = nodes.map(
    (node) => node.match.candidates[0]?.stripScore ?? -1,
  );
  const strongCards = nodes.filter((node) => {
    const top = node.match.candidates[0];
    return (
      top !== undefined &&
      top.score >= 0.42 &&
      top.stripScore >= 0.55
    );
  }).length;
  const meanLocalScore =
    localScores.reduce((total, score) => total + score, 0) /
    Math.max(1, localScores.length);
  const meanStripScore =
    stripScores.reduce((total, score) => total + score, 0) /
    Math.max(1, stripScores.length);
  const gameConfidence = clamp(
    geometry.confidence * 0.22 +
      clamp((meanLocalScore + 0.15) / 0.95, 0, 1) * 0.24 +
      (acceptedLocal / nodes.length) * 0.12 +
      clamp(meanStripScore, 0, 1) * 0.26 +
      (strongCards / nodes.length) * 0.16,
    0,
    1,
  );
  if (
    meanStripScore < MIN_MEAN_STRIP_SCORE ||
    gameConfidence < MIN_GAME_CONFIDENCE
  ) {
    throw new Error(CARD_FACE_NOT_RECOGNIZED_MESSAGE);
  }

  progress({ label: "Resolving the complete deck", progress: 0.82 });
  const decoded = decodeBoard(geometry, tableauNodes, topNodes);
  const unknownCards = new Set(decoded.unknownCards);
  if (decoded.snapshot === null) {
    for (const { node, card } of decoded.assignments) {
      const top = node.match.candidates[0];
      if (
        top?.card === card &&
        (node.match.confidence < 0.5 || node.match.margin < 0.004)
      ) {
        unknownCards.add(card);
      }
    }
  }
  const finalUnknown = [...unknownCards].sort((left, right) => left - right);
  const warnings = [...decoded.warnings];
  if (finalUnknown.length > 0) {
    const summary = `Ambiguous cards: ${finalUnknown.map(cardCode).join(", ")}.`;
    if (!warnings.includes(summary)) {
      warnings.push(summary);
    }
  }
  const confidence = clamp(
    gameConfidence * 0.5 + decoded.confidence * 0.5,
    0,
    1,
  );
  progress({ label: "Recognition complete", progress: 1 });
  return {
    gameName: GAME_NAME,
    gameId: "microsoft-solitaire-freecell",
    gameConfidence,
    imageWidth: image.width,
    imageHeight: image.height,
    tableauCounts: [...geometry.tableauCounts],
    snapshot: decoded.snapshot,
    reviewPosition: {
      ...decoded.reviewPosition,
      unknownCards: finalUnknown,
    },
    confidence,
    recognizedCards: decoded.recognizedCards,
    unknownCards: finalUnknown,
    warnings,
    cardFaceProfile: {
      id: selectedProfile.id,
      label: selectedProfile.label,
    },
    boardProfile: {
      id:
        detectedGeometry.profileId ??
        "microsoft-solitaire-desktop",
      orientation: detectedGeometry.orientation ?? "desktop",
    },
    geometry,
    metrics: {
      visibleCards: nodes.length,
      meanLocalScore,
      meanStripScore,
      strongCardFraction: strongCards / Math.max(1, nodes.length),
    },
    diagnostics: makeDiagnostics(
      image,
      geometry,
      nodes,
      gameConfidence,
      selectedProfile,
    ),
  };
}
