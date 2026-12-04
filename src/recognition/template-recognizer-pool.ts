import type { Candidate } from "./template-recognizer";
import type {
  TemplateAnalyzeResult,
  TemplateWorkerRequest,
  TemplateWorkerResponse,
} from "./template-protocol";

export interface TemplatePoolRun {
  analysis: TemplateAnalyzeResult;
  candidates: Candidate[][];
  workerCount: number;
}

/**
 * Runs recognition across a small worker pool. One worker performs image
 * decoding, geometry fitting and template selection; the card matching work is
 * then split across every worker. All image processing stays off the main
 * thread so the UI keeps responding.
 */
export async function runTemplateRecognition(
  file: File,
  templateUrl: string,
): Promise<TemplatePoolRun> {
  const cores = navigator.hardwareConcurrency ?? 4;
  const workerCount = Math.max(1, Math.min(4, cores));
  const workers = Array.from(
    { length: workerCount },
    () =>
      new Worker(
        new URL("./template-recognizer.worker.ts", import.meta.url),
        { type: "module" },
      ),
  );
  try {
    const analysis = await requestAnalyze(workers[0], {
      type: "analyze",
      file,
      templateUrl,
    });
    const batches = splitEvenly(analysis.vectors, workerCount);
    const results = await Promise.all(
      batches.map(async (batch, index) => {
        if (batch.values.length === 0) {
          return [] as Candidate[][];
        }
        return await requestMatch(workers[index], {
          type: "match",
          templateUrl,
          templateId: analysis.templateId,
          vectors: batch.values,
        });
      }),
    );
    const candidates: Candidate[][] = new Array(analysis.vectors.length);
    results.forEach((batchResult, index) => {
      const start = batches[index].start;
      batchResult.forEach((entry, offset) => {
        candidates[start + offset] = entry;
      });
    });
    return { analysis, candidates, workerCount };
  } finally {
    for (const worker of workers) {
      worker.terminate();
    }
  }
}

function splitEvenly<T>(
  values: readonly T[],
  parts: number,
): Array<{ start: number; values: T[] }> {
  const size = Math.ceil(values.length / parts);
  return Array.from({ length: parts }, (_, index) => ({
    start: index * size,
    values: values.slice(index * size, (index + 1) * size),
  }));
}

function requestAnalyze(
  worker: Worker,
  request: TemplateWorkerRequest,
): Promise<TemplateAnalyzeResult> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<TemplateWorkerResponse>) => {
      const response = event.data;
      if (response.type !== "analyze") {
        return;
      }
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      if (response.ok) {
        resolve(response.result);
      } else {
        reject(new Error(response.error));
      }
    };
    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(
        new Error(event.message || "The recognition worker failed."),
      );
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage(request);
  });
}

function requestMatch(
  worker: Worker,
  request: TemplateWorkerRequest,
): Promise<Candidate[][]> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<TemplateWorkerResponse>) => {
      const response = event.data;
      if (response.type !== "match") {
        return;
      }
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      if (response.ok) {
        resolve(response.candidates);
      } else {
        reject(new Error(response.error));
      }
    };
    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(
        new Error(event.message || "The recognition worker failed."),
      );
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage(request);
  });
}
