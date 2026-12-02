import { describe, expect, it } from "vitest";
import { SUITS, cardCode } from "../solver/cards";
import { GameState } from "../solver/state";
import {
  RECOGNITION_CORPUS_SCHEMA_VERSION,
  validateRecognitionCorpus,
  type RecognitionCorpus,
} from "./corpus";

function validCorpus(): RecognitionCorpus {
  const snapshot = GameState.fromMicrosoftDeal(1).toSnapshot();
  return {
    schemaVersion: RECOGNITION_CORPUS_SCHEMA_VERSION,
    orientation: {
      tableau: "bottom-to-top",
      foundations: "rank-ascending",
      freeCells: "left-to-right",
    },
    entries: [
      {
        id: "example",
        image: "images/example.jpg",
        imageWidth: 1000,
        imageHeight: 800,
        completeness: "complete",
        labelSource: "known-seed",
        expected: {
          profileId: "generic",
          gameNumber: 1,
          tableauCounts: snapshot.columns.map((column) => column.length),
          position: {
            columns: snapshot.columns.map((column) => column.map(cardCode)),
            freeCells: snapshot.freeCells.map((card) =>
              card === null ? null : cardCode(card),
            ),
            foundations: SUITS.map((_, suit) =>
              Array.from({ length: snapshot.foundations[suit] }, (_, rank) =>
                cardCode(suit * 13 + rank),
              ),
            ),
          },
        },
      },
    ],
  };
}

describe("recognition corpus schema helpers", () => {
  it("accepts a complete legal corpus", () => {
    const result = validateRecognitionCorpus(validCorpus());
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.corpus?.entries[0].expected.tableauCounts).toEqual([
      7, 7, 7, 7, 6, 6, 6, 6,
    ]);
  });

  it("rejects an unsupported schema version", () => {
    const corpus = validCorpus();
    corpus.schemaVersion = "freecell-recognition-corpus/v2" as never;
    const result = validateRecognitionCorpus(corpus);
    expect(result.valid).toBe(false);
    expect(result.errors.join("\n")).toContain("Unsupported schemaVersion");
  });

  it("rejects repeated cards and count mismatches", () => {
    const corpus = validCorpus();
    corpus.entries[0].expected.position.columns[1][0] =
      corpus.entries[0].expected.position.columns[0][0];
    corpus.entries[0].expected.tableauCounts[1] = 99;
    const result = validateRecognitionCorpus(corpus);
    expect(result.valid).toBe(false);
    const errors = result.errors.join("\n");
    expect(errors).toContain("repeats card");
    expect(errors).toContain("must match the column card counts");
  });
});
