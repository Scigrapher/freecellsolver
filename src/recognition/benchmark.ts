import {
  recognizeGameImage,
  type ImageRecognitionResult,
} from "../ui/image-import";
import {
  RecognitionDiagnosticsCollector,
  type RecognitionDiagnosticsSnapshot,
} from "../ui/recognition-diagnostics";
import {
  validateRecognitionCorpus,
  type RecognitionCorpus,
  type RecognitionCorpusEntry,
} from "./corpus";
import {
  buildRecognitionBenchmarkReport,
  failedRecognitionObservation,
  observationFromRecognitionResult,
  type RecognitionBenchmarkReport,
  type RecognitionObservation,
} from "./scoring";

export interface RecognitionBenchmarkEntryResult {
  groundTruth: RecognitionCorpusEntry;
  observation: RecognitionObservation;
  diagnostics: RecognitionDiagnosticsSnapshot | null;
  result: ImageRecognitionResult | null;
}

export interface RecognitionBenchmarkRun {
  corpus: RecognitionCorpus;
  entries: RecognitionBenchmarkEntryResult[];
  report: RecognitionBenchmarkReport;
}

export async function loadRecognitionCorpus(
  manifestUrl: string,
): Promise<RecognitionCorpus> {
  const response = await fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`Could not load recognition corpus (${response.status}).`);
  }
  const parsed = validateRecognitionCorpus(await response.json());
  if (!parsed.valid || !parsed.corpus) {
    throw new Error(
      `Recognition corpus is invalid:\n${parsed.errors.join("\n")}`,
    );
  }
  return parsed.corpus;
}

async function fileForCorpusEntry(
  entry: RecognitionCorpusEntry,
  manifestUrl: string,
): Promise<File> {
  const imageUrl = new URL(entry.image, new URL(manifestUrl, document.baseURI));
  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error(
      `Could not load ${entry.id} image (${response.status}).`,
    );
  }
  const blob = await response.blob();
  return new File([blob], `${entry.id}.jpg`, {
    type: blob.type.startsWith("image/") ? blob.type : "image/jpeg",
  });
}

export async function runRecognitionCorpusBenchmark(
  corpus: RecognitionCorpus,
  manifestUrl: string,
  options: {
    diagnostics?: boolean;
    onProgress?: (completed: number, total: number, entryId: string) => void;
  } = {},
): Promise<RecognitionBenchmarkRun> {
  const entries: RecognitionBenchmarkEntryResult[] = [];
  for (let index = 0; index < corpus.entries.length; index += 1) {
    const entry = corpus.entries[index];
    const file = await fileForCorpusEntry(entry, manifestUrl);
    const collector = options.diagnostics
      ? new RecognitionDiagnosticsCollector()
      : null;
    const started = performance.now();
    let result: ImageRecognitionResult | null = null;
    let observation: RecognitionObservation;
    try {
      result = await recognizeGameImage(
        file,
        undefined,
        collector ? { diagnostics: collector } : {},
      );
      observation = observationFromRecognitionResult(
        result,
        performance.now() - started,
      );
    } catch (error) {
      observation = failedRecognitionObservation(
        error instanceof Error ? error.message : String(error),
        performance.now() - started,
      );
    }
    entries.push({
      groundTruth: entry,
      observation,
      diagnostics: collector?.snapshot() ?? null,
      result,
    });
    options.onProgress?.(index + 1, corpus.entries.length, entry.id);
  }
  const report = buildRecognitionBenchmarkReport(
    corpus,
    entries.map(({ groundTruth, observation }) => ({
      groundTruth,
      observation,
    })),
    {
      userAgent: navigator.userAgent,
      browser: navigator.userAgent.includes("Edg/")
        ? "Microsoft Edge"
        : navigator.userAgent.includes("Chrome/")
          ? "Chromium"
          : "Browser",
    },
  );
  return { corpus, entries, report };
}

export async function runRecognitionBaseline(
  manifestUrl = "/recognition/corpus.v1.json",
  options: {
    diagnostics?: boolean;
    filter?: string;
    onProgress?: (completed: number, total: number, entryId: string) => void;
  } = {},
): Promise<RecognitionBenchmarkRun> {
  const corpus = await loadRecognitionCorpus(manifestUrl);
  if (options.filter === undefined) {
    return runRecognitionCorpusBenchmark(corpus, manifestUrl, options);
  }
  const entries = corpus.entries.filter((entry) =>
    entry.id.includes(options.filter!),
  );
  if (entries.length === 0) {
    throw new Error(
      `No recognition corpus entry id contains ${JSON.stringify(options.filter)}.`,
    );
  }
  return runRecognitionCorpusBenchmark(
    { ...corpus, entries },
    manifestUrl,
    options,
  );
}
