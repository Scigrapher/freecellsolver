import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  RECOGNITION_CORPUS_SCHEMA_VERSION,
  validateRecognitionCorpus,
} from "../src/recognition/corpus";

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
});
