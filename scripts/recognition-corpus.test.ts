import { readFileSync } from "node:fs";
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
    expect(result.corpus?.entries.length).toBeGreaterThanOrEqual(5);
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
      ]),
    );
  });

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
