import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  RECOGNITION_CORPUS_SCHEMA_VERSION,
  validateRecognitionCorpus,
} from "../src/recognition/corpus";

interface TestContentSidecar {
  imageWidth: number;
  imageHeight: number;
  gameState: {
    metadata: { dealNumber: number };
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  };
}

function readCorpus(): {
  entries: Array<{
    id: string;
    imageWidth: number;
    imageHeight: number;
    completeness: string;
    labelSource: string;
    notes: string;
    tags: string[];
    expected: {
      profileId: string;
      gameNumber: number | null;
      tableauCounts: number[];
      position: {
        columns: string[][];
        freeCells: Array<string | null>;
        foundations: string[][];
      };
    };
  }>;
} {
  return JSON.parse(
    readFileSync(
      new URL("../public/recognition/corpus.v1.json", import.meta.url),
      "utf8",
    ),
  );
}

function readTestContentSidecar(file: string): TestContentSidecar {
  return JSON.parse(
    readFileSync(
      new URL(
        `../test-content/Microsoft Solitaire and Casual Games/${file}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
}

describe("checked-in recognition corpus", () => {
  it("validates against the versioned corpus contract", () => {
    const corpus = JSON.parse(
      readFileSync(
        new URL("../public/recognition/corpus.v1.json", import.meta.url),
        "utf8",
      ),
    );
    const result = validateRecognitionCorpus(corpus);

    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.corpus?.schemaVersion).toBe(
      RECOGNITION_CORPUS_SCHEMA_VERSION,
    );
    expect(result.corpus?.entries.length).toBeGreaterThanOrEqual(12);
    expect(
      new Set(
        result.corpus?.entries.map((entry) => entry.expected.profileId),
      ),
    ).toEqual(
      new Set([
        "microsoft-solitaire-desktop",
        "microsoft-solitaire-ios-portrait",
        "microsoft-solitaire-ios-landscape",
        "solitaired",
        "freecell-game",
        "generic",
      ]),
    );
  });

  it("documents every entry's label source and completeness", () => {
    const corpus = JSON.parse(
      readFileSync(
        new URL("../public/recognition/corpus.v1.json", import.meta.url),
        "utf8",
      ),
    );
    for (const entry of corpus.entries) {
      expect(entry.completeness).toMatch(/^(complete|incomplete)$/);
      expect(entry.labelSource).toMatch(
        /^(known-seed|manual-transcription|mixed)$/,
      );
      expect(entry.notes.length).toBeGreaterThan(0);
      expect(entry.tags.length).toBeGreaterThan(0);
    }
  });

  it("keeps every image's declared dimensions in sync with the file", () => {
    const corpus = JSON.parse(
      readFileSync(
        new URL("../public/recognition/corpus.v1.json", import.meta.url),
        "utf8",
      ),
    );
    for (const entry of corpus.entries) {
      const bytes = readFileSync(
        new URL(`../public/recognition/${entry.image}`, import.meta.url),
      );
      const image = jpeg.decode(bytes, { useTArray: true });
      expect({
        id: entry.id,
        width: image.width,
        height: image.height,
      }).toEqual({
        id: entry.id,
        width: entry.imageWidth,
        height: entry.imageHeight,
      });
    }
  }, 20_000);

  it("ships the schema next to the corpus", () => {
    const schema = JSON.parse(
      readFileSync(
        new URL(
          "../public/recognition/corpus.schema.v1.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as {
      $id?: string;
      properties?: { schemaVersion?: { const?: string } };
    };
    expect(schema.$id).toContain("recognition-corpus.v1");
    expect(schema.properties?.schemaVersion?.const).toBe(
      RECOGNITION_CORPUS_SCHEMA_VERSION,
    );
  });

  it("converts each mid-game Microsoft sidecar into a corpus entry", () => {
    const corpus = readCorpus();
    const cases = [
      {
        id: "microsoft-desktop-midgame-205520-4885659",
        sidecar: "Screenshot 2026-11-30 205520.jpg",
      },
      {
        id: "microsoft-desktop-midgame-223408-4885659",
        sidecar: "Screenshot 2026-11-30 223408.jpg",
      },
    ];
    for (const { id, sidecar: sidecarFile } of cases) {
      const entry = corpus.entries.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      const sidecar = readTestContentSidecar(sidecarFile);
      expect(entry!.imageWidth, id).toBe(sidecar.imageWidth);
      expect(entry!.imageHeight, id).toBe(sidecar.imageHeight);
      expect(entry!.completeness, id).toBe("complete");
      expect(entry!.labelSource, id).toBe("manual-transcription");
      expect(entry!.expected.profileId, id).toBe(
        "microsoft-solitaire-desktop",
      );
      expect(entry!.expected.gameNumber, id).toBe(
        sidecar.gameState.metadata.dealNumber,
      );
      expect(entry!.expected.tableauCounts, id).toEqual(
        sidecar.gameState.tableaus.map((pile) => pile.length),
      );
      expect(entry!.expected.position.columns, id).toEqual(
        sidecar.gameState.tableaus,
      );
      expect(entry!.expected.position.freeCells, id).toEqual(
        sidecar.gameState.freeCells,
      );
      expect(entry!.expected.position.foundations, id).toEqual(
        sidecar.gameState.foundations,
      );
      expect(entry!.notes.length, id).toBeGreaterThan(0);
      expect(entry!.tags, id).toContain("microsoft");
    }
  });
});
