export const RECOGNITION_DIAGNOSTICS_SCHEMA_VERSION =
  "freecell-recognition-diagnostics/v2";

export interface RecognitionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type RecognitionCropKind =
  | "tableau-column"
  | "tableau-rank"
  | "tableau-suit"
  | "top-slot"
  | "top-rank"
  | "top-suit"
  | "ocr-rank"
  | "ocr-suit";

export interface RecognitionPredictionDiagnostic {
  card: string | null;
  rank: string | null;
  suit: string | null;
  confidence: number;
  raw?: string;
  rankScores?: number[];
  suitScores?: number[];
  decision?: RecognitionDecisionDiagnostic;
  candidates?: RecognitionCandidateDiagnostic[];
}

export interface RecognitionCandidateDiagnostic {
  card: string;
  score: number;
  status: "accepted" | "ambiguous" | "rejected";
  reason: string;
}

export interface RecognitionDecisionDiagnostic {
  status: "accepted" | "ambiguous" | "rejected";
  reason: string;
  confidence: number;
  margin: number;
}

export interface RecognitionCropDiagnostic {
  id: string;
  kind: RecognitionCropKind;
  rect: RecognitionRect;
  column?: number;
  row?: number;
  slot?: number;
  prediction?: RecognitionPredictionDiagnostic;
  notes?: string[];
}

export interface RecognitionGeometryDiagnostic {
  id: string;
  kind: "tableau-lattice" | "top-slot-lattice";
  rects: RecognitionRect[];
  notes?: string[];
}

export type RecognitionAnchorKind =
  | "column-center"
  | "tableau-top"
  | "stack-center"
  | "foundation-region"
  | "free-cell-region";

export interface RecognitionAnchorDiagnostic {
  id: string;
  kind: RecognitionAnchorKind;
  rect: RecognitionRect;
  confidence: number;
  method: string;
  notes?: string[];
}

export interface RecognitionDiagnosticsSnapshot {
  schemaVersion: typeof RECOGNITION_DIAGNOSTICS_SCHEMA_VERSION;
  image: {
    width: number;
    height: number;
    analysisWidth: number;
    analysisHeight: number;
  } | null;
  sourceProfile: {
    id: string;
    confidence: number;
    method: string;
    reason: string;
  } | null;
  geometry: RecognitionGeometryDiagnostic[];
  anchors: RecognitionAnchorDiagnostic[];
  crops: RecognitionCropDiagnostic[];
}

export interface RecognitionDiagnosticsRecorder {
  setImage(
    image: NonNullable<RecognitionDiagnosticsSnapshot["image"]>,
  ): void;
  setSourceProfile(
    profile: NonNullable<RecognitionDiagnosticsSnapshot["sourceProfile"]>,
  ): void;
  addGeometry(geometry: RecognitionGeometryDiagnostic): void;
  addAnchor(anchor: RecognitionAnchorDiagnostic): void;
  addCrop(crop: RecognitionCropDiagnostic): void;
  snapshot(): RecognitionDiagnosticsSnapshot;
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function normalizeDiagnosticRect(rect: RecognitionRect): RecognitionRect {
  return {
    x: finiteNonNegative(rect.x),
    y: finiteNonNegative(rect.y),
    width: Math.max(1, finiteNonNegative(rect.width)),
    height: Math.max(1, finiteNonNegative(rect.height)),
  };
}

export class RecognitionDiagnosticsCollector
  implements RecognitionDiagnosticsRecorder
{
  private image: RecognitionDiagnosticsSnapshot["image"] = null;
  private sourceProfile: RecognitionDiagnosticsSnapshot["sourceProfile"] = null;
  private readonly geometry: RecognitionGeometryDiagnostic[] = [];
  private readonly anchors: RecognitionAnchorDiagnostic[] = [];
  private readonly crops: RecognitionCropDiagnostic[] = [];

  setImage(
    image: NonNullable<RecognitionDiagnosticsSnapshot["image"]>,
  ): void {
    this.image = { ...image };
  }

  setSourceProfile(
    profile: NonNullable<RecognitionDiagnosticsSnapshot["sourceProfile"]>,
  ): void {
    this.sourceProfile = { ...profile };
  }

  addGeometry(geometry: RecognitionGeometryDiagnostic): void {
    this.geometry.push({
      ...geometry,
      rects: geometry.rects.map(normalizeDiagnosticRect),
      notes: geometry.notes ? [...geometry.notes] : undefined,
    });
  }

  addAnchor(anchor: RecognitionAnchorDiagnostic): void {
    this.anchors.push({
      ...anchor,
      rect: normalizeDiagnosticRect(anchor.rect),
      confidence: Math.max(0, Math.min(1, finiteNonNegative(anchor.confidence))),
      notes: anchor.notes ? [...anchor.notes] : undefined,
    });
  }

  addCrop(crop: RecognitionCropDiagnostic): void {
    this.crops.push({
      ...crop,
      rect: normalizeDiagnosticRect(crop.rect),
      notes: crop.notes ? [...crop.notes] : undefined,
      prediction: crop.prediction
        ? {
            ...crop.prediction,
            confidence: Math.max(
              0,
              Math.min(1, finiteNonNegative(crop.prediction.confidence)),
            ),
            rankScores: crop.prediction.rankScores
              ? [...crop.prediction.rankScores]
              : undefined,
            suitScores: crop.prediction.suitScores
              ? [...crop.prediction.suitScores]
              : undefined,
            decision: crop.prediction.decision
              ? { ...crop.prediction.decision }
              : undefined,
            candidates: crop.prediction.candidates
              ? crop.prediction.candidates.map((candidate) => ({
                  ...candidate,
                }))
              : undefined,
          }
        : undefined,
    });
  }

  snapshot(): RecognitionDiagnosticsSnapshot {
    return {
      schemaVersion: RECOGNITION_DIAGNOSTICS_SCHEMA_VERSION,
      image: this.image ? { ...this.image } : null,
      sourceProfile: this.sourceProfile ? { ...this.sourceProfile } : null,
      geometry: this.geometry.map((item) => ({
        ...item,
        rects: item.rects.map((rect) => ({ ...rect })),
        notes: item.notes ? [...item.notes] : undefined,
      })),
      anchors: this.anchors.map((anchor) => ({
        ...anchor,
        rect: { ...anchor.rect },
        notes: anchor.notes ? [...anchor.notes] : undefined,
      })),
      crops: this.crops.map((crop) => ({
        ...crop,
        rect: { ...crop.rect },
        notes: crop.notes ? [...crop.notes] : undefined,
        prediction: crop.prediction
          ? {
              ...crop.prediction,
              rankScores: crop.prediction.rankScores
                ? [...crop.prediction.rankScores]
                : undefined,
              suitScores: crop.prediction.suitScores
                ? [...crop.prediction.suitScores]
                : undefined,
              decision: crop.prediction.decision
                ? { ...crop.prediction.decision }
                : undefined,
              candidates: crop.prediction.candidates
                ? crop.prediction.candidates.map((candidate) => ({
                    ...candidate,
                  }))
                : undefined,
            }
          : undefined,
      })),
    };
  }
}

export function projectDiagnosticRect(
  rect: RecognitionRect,
  source: { width: number; height: number },
  display: { width: number; height: number },
): RecognitionRect {
  const scaleX = display.width / Math.max(1, source.width);
  const scaleY = display.height / Math.max(1, source.height);
  return {
    x: rect.x * scaleX,
    y: rect.y * scaleY,
    width: rect.width * scaleX,
    height: rect.height * scaleY,
  };
}
