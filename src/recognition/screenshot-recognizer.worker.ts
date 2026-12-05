/// <reference lib="webworker" />

import type { ScreenshotRecognizerRequest } from "./screenshot-recognizer-protocol";
import { resolveCardFaceProfiles } from "./card-face-profiles";
import { recognizeScreenshot } from "./recognize-screenshot";

const worker = self as unknown as DedicatedWorkerGlobalScope;

async function decodeBitmap(bitmap: ImageBitmap): Promise<ImageData> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", {
    alpha: false,
    willReadFrequently: true,
  });
  if (!context) {
    throw new Error("The browser could not create a 2D image context.");
  }
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

worker.addEventListener(
  "message",
  async (event: MessageEvent<ScreenshotRecognizerRequest>) => {
    const request = event.data;
    if (request.type !== "recognize") {
      return;
    }
    try {
      // No explicit id means auto-select across all bundled themes; forcing
      // the default profile here makes every non-classic deck fail recognition.
      const profiles = resolveCardFaceProfiles(request.cardFaceProfileId);
      const screenshotBitmap = await createImageBitmap(request.file);
      try {
        const screenshot = await decodeBitmap(screenshotBitmap);
        const result = recognizeScreenshot(
          {
            data: screenshot.data,
            width: screenshot.width,
            height: screenshot.height,
          },
          profiles,
          (update) => {
            worker.postMessage({
              type: "progress",
              label: update.label,
              progress: update.progress,
            });
          },
        );
        worker.postMessage({ type: "result", result });
      } finally {
        screenshotBitmap.close();
      }
    } catch (error) {
      worker.postMessage({
        type: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
);
