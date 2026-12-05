import type { EditorPosition } from "./position-editor";
import type {
  RecognitionDiagnosticsSnapshot,
} from "./recognition-diagnostics";
import type { ScreenshotRecognition } from "../recognition/recognize-screenshot";
import type {
  ScreenshotRecognizerRequest,
  ScreenshotRecognizerResponse,
} from "../recognition/screenshot-recognizer-protocol";

export const IMAGE_WINDOW_IMPORT_GUIDANCE =
  "Import just the game window, not the whole screen.";

export interface ImageImportProgress {
  label: string;
  progress: number;
}

export interface ImageRecognitionOptions {
  signal?: AbortSignal;
  /**
   * Selects one of the descriptor profiles bundled with the app. Profiles are
   * precomputed data; no reference card images are fetched at runtime.
   */
  cardFaceProfileId?: string;
  /**
   * Kept for benchmark compatibility. Recognition now always reports its
   * lightweight geometry and crop diagnostics from the worker.
   */
  diagnostics?: unknown;
}

export interface ImageSourceProfile {
  id: "microsoft-solitaire-freecell";
  label: string;
}

export interface SourceProfileMatch {
  profile: ImageSourceProfile;
  confidence: number;
  method: string;
  reason: string;
}

export interface ImageRecognitionResult {
  gameName: string;
  gameNumber: number | null;
  imageWidth: number;
  imageHeight: number;
  tableauCounts: number[];
  snapshot: ScreenshotRecognition["snapshot"];
  reviewPosition: EditorPosition;
  isPartial: boolean;
  confidence: number;
  recognizedCards: number;
  usedOpeningLayout: boolean;
  sourceProfile: SourceProfileMatch;
  warnings: string[];
  diagnostics?: RecognitionDiagnosticsSnapshot;
}

const PROFILE: ImageSourceProfile = {
  id: "microsoft-solitaire-freecell",
  label: "Microsoft Solitaire FreeCell",
};

export function imageImportAbortError(): Error {
  const error = new Error("Image import cancelled.");
  error.name = "AbortError";
  return error;
}

export function isImageImportAbort(
  error: unknown,
  signal?: AbortSignal,
): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

export function throwIfImageImportAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw imageImportAbortError();
  }
}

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

function abortError(): Error {
  const error = new Error("Image import cancelled.");
  error.name = "AbortError";
  return error;
}

function runRecognitionWorker(
  file: File,
  progress: (update: ImageImportProgress) => void,
  options: ImageRecognitionOptions,
): Promise<ScreenshotRecognition> {
  const { signal } = options;
  throwIfImageImportAborted(signal);
  return new Promise<ScreenshotRecognition>((resolve, reject) => {
    const worker = new Worker(
      new URL("../recognition/screenshot-recognizer.worker.ts", import.meta.url),
      { type: "module" },
    );
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const onMessage = (
      event: MessageEvent<ScreenshotRecognizerResponse>,
    ) => {
      const response = event.data;
      if (response.type === "progress") {
        progress({
          label: response.label,
          progress: response.progress,
        });
        return;
      }
      cleanup();
      if (response.type === "result") {
        resolve(response.result);
      } else {
        reject(new Error(response.error));
      }
    };
    const onError = (event: ErrorEvent) => {
      cleanup();
      reject(
        new Error(event.message || "The screenshot recognition worker failed."),
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    const request: ScreenshotRecognizerRequest = {
      type: "recognize",
      file,
      cardFaceProfileId: options.cardFaceProfileId,
    };
    worker.postMessage(request);
  });
}

export async function recognizeGameImage(
  file: File,
  progress: (update: ImageImportProgress) => void = () => {},
  options: ImageRecognitionOptions = {},
): Promise<ImageRecognitionResult> {
  try {
    throwIfImageImportAborted(options.signal);
    if (!file.type.startsWith("image/")) {
      throw new Error("Choose an image file to import.");
    }
    if (file.size > 40 * 1024 * 1024) {
      throw new Error(
        "That image is larger than 40 MB. Crop or resize the screenshot and try again.",
      );
    }
    progress({ label: "Decoding the screenshot", progress: 0.01 });
    const result = await runRecognitionWorker(file, progress, options);
    const sourceProfile: SourceProfileMatch = {
      profile: PROFILE,
      confidence: result.gameConfidence,
      method: "card-face-descriptor-grid",
      reason:
        `Matched the ${result.cardFaceProfile.label} top-strip descriptors, eight tableau columns, four free cells, and four foundation slots.`,
    };
    progress({ label: "Recognition complete", progress: 1 });
    return {
      gameName: result.gameName,
      gameNumber: null,
      imageWidth: result.imageWidth,
      imageHeight: result.imageHeight,
      tableauCounts: [...result.tableauCounts],
      snapshot: result.snapshot,
      reviewPosition: result.reviewPosition,
      isPartial: result.snapshot === null,
      confidence: result.confidence,
      recognizedCards: result.recognizedCards,
      usedOpeningLayout: false,
      sourceProfile,
      warnings: [...result.warnings],
      diagnostics: result.diagnostics,
    };
  } catch (error) {
    if (isImageImportAbort(error, options.signal)) {
      throw imageImportAbortError();
    }
    throw new Error(formatImageRecognitionError(error), { cause: error });
  }
}
