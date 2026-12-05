/// <reference lib="webworker" />

import {
  cardCode,
  parseCard,
  sortedDeck,
} from "../solver/cards";
import type { ScreenshotRecognizerRequest } from "./screenshot-recognizer-protocol";
import type { ReferenceCard } from "./card-matcher";
import { recognizeScreenshot } from "./recognize-screenshot";

const worker = self as unknown as DedicatedWorkerGlobalScope;
let referencesPromise: Promise<ReferenceCard[]> | null = null;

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

async function loadReferences(cardBaseUrl: string): Promise<ReferenceCard[]> {
  if (referencesPromise) {
    return referencesPromise;
  }
  referencesPromise = (async () => {
    const cards: ReferenceCard[] = [];
    for (const card of sortedDeck()) {
      const token = cardCode(card);
      const response = await fetch(`${cardBaseUrl}/${token}.png`, {
        cache: "force-cache",
      });
      if (!response.ok) {
        throw new Error(
          `Could not load card reference ${token} (${response.status}).`,
        );
      }
      const bitmap = await createImageBitmap(await response.blob());
      try {
        const image = await decodeBitmap(bitmap);
        cards.push({
          card: parseCard(token),
          data: image.data,
          width: image.width,
          height: image.height,
        });
      } finally {
        bitmap.close();
      }
    }
    return cards;
  })();
  return referencesPromise;
}

worker.addEventListener(
  "message",
  async (event: MessageEvent<ScreenshotRecognizerRequest>) => {
    const request = event.data;
    if (request.type !== "recognize") {
      return;
    }
    try {
      const [references, screenshotBitmap] = await Promise.all([
        loadReferences(request.cardBaseUrl),
        createImageBitmap(request.file),
      ]);
      try {
        const screenshot = await decodeBitmap(screenshotBitmap);
        const result = recognizeScreenshot(
          {
            data: screenshot.data,
            width: screenshot.width,
            height: screenshot.height,
          },
          references,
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
