/// <reference lib="webworker" />
import { decodeRecognitionTemplateFile, type DecodedTemplate } from "./templates";
import {
  buildPositionVectors,
  extractPositionSpecs,
  matchPositionVectors,
  selectTemplate,
} from "./template-recognizer";
import type {
  TemplateWorkerRequest,
  TemplateWorkerResponse,
} from "./template-protocol";

const templateCache = new Map<string, Promise<DecodedTemplate[]>>();

function loadTemplates(templateUrl: string): Promise<DecodedTemplate[]> {
  const cached = templateCache.get(templateUrl);
  if (cached) {
    return cached;
  }
  const promise = fetch(templateUrl, { cache: "force-cache" })
    .then((response) => {
      if (!response.ok) {
        throw new Error(
          `Could not load recognition templates (${response.status}).`,
        );
      }
      return response.json();
    })
    .then((json) => decodeRecognitionTemplateFile(json).templates);
  templateCache.set(templateUrl, promise);
  return promise;
}

self.onmessage = (event: MessageEvent<TemplateWorkerRequest>) => {
  void handle(event.data);
};

async function handle(request: TemplateWorkerRequest): Promise<void> {
  try {
    if (request.type === "analyze") {
      const bitmap = await createImageBitmap(request.file, {
        imageOrientation: "from-image",
      });
      const width = bitmap.width;
      const height = bitmap.height;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) {
        throw new Error("Could not create an image analysis canvas.");
      }
      context.drawImage(bitmap, 0, 0);
      const imageData = context.getImageData(0, 0, width, height);
      bitmap.close();
      const templates = await loadTemplates(request.templateUrl);
      const input = {
        data: imageData.data,
        width: imageData.width,
        height: imageData.height,
        templates,
      };
      const selected = selectTemplate(input);
      const specs = extractPositionSpecs(
        input,
        selected.geometry,
        selected.template,
      );
      const vectors = buildPositionVectors(
        input,
        selected.geometry,
        selected.template,
        specs,
      );
      post({
        type: "analyze",
        ok: true,
        result: {
          width,
          height,
          templateId: selected.template.id,
          templateLabel: selected.template.label,
          templateConfidence: selected.score,
          specs,
          vectors: vectors.map((position) => position.vectors),
        },
      });
      return;
    }
    const templates = await loadTemplates(request.templateUrl);
    const template = templates.find(
      (candidate) => candidate.id === request.templateId,
    );
    if (!template) {
      throw new Error(`Unknown recognition template ${request.templateId}.`);
    }
    const candidates = request.vectors.map((vectors) =>
      matchPositionVectors({ vectors }, template),
    );
    post({ type: "match", ok: true, candidates });
  } catch (error) {
    post({
      type: request.type,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function post(message: TemplateWorkerResponse): void {
  self.postMessage(message);
}
