import type { ScreenshotRecognition } from "./recognize-screenshot";

export interface ScreenshotRecognizerRequest {
  type: "recognize";
  file: File;
  cardFaceProfileId?: string;
}

export type ScreenshotRecognizerResponse =
  | {
      type: "progress";
      label: string;
      progress: number;
    }
  | {
      type: "result";
      result: ScreenshotRecognition;
    }
  | {
      type: "error";
      error: string;
    };
