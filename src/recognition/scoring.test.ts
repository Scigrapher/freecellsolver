import { describe, expect, it } from "vitest";
import { cardCode, parseCard } from "../solver/cards";
import { GameState } from "../solver/state";
import { type RecognitionCorpusEntry } from "./corpus";
import {
  aggregateRecognitionByProfile,
  aggregateRecognitionScores,
  observationFromRecognitionResult,
  scoreRecognitionEntry,
  type RecognitionObservation,
} from "./scoring";
import type { ImageRecognitionResult } from "../ui/image-import";

function sampleEntry(): RecognitionCorpusEntry {
  const snapshot = GameState.fromMicrosoftDeal(2).toSnapshot();
  return {
    id: "sample",
    image: "sample.jpg",
    imageWidth: 1000,
    imageHeight: 800,
    completeness: "complete",
    labelSource: "known-seed",
    expected: {
      profileId: "microsoft-solitaire-desktop",
      gameNumber: 2,
      tableauCounts: snapshot.columns.map((column) => column.length),
      position: {
        columns: snapshot.columns.map((column) => column.map(cardCode)),
        freeCells: [null, null, null, null],
        foundations: [[], [], [], []],
      },
    },
  };
}

function observationForEntry(
  entry: RecognitionCorpusEntry,
): RecognitionObservation {
  return {
    columns: entry.expected.position.columns.map((column) => [...column]),
    freeCells: [...entry.expected.position.freeCells],
    foundations: entry.expected.position.foundations.map((cards) => [
      ...cards,
    ]),
    tableauCounts: [...entry.expected.tableauCounts],
    profileId: entry.expected.profileId,
    confidence: 0.9,
    warnings: [],
    runtimeMs: 500,
    complete: true,
    usedOpeningLayout: false,
    profileMethod: "header",
    profileReason: "Test profile match.",
    error: null,
  };
}

describe("recognition scoring", () => {
  it("scores an exact board and perfect rank/suit accuracy", () => {
    const entry = sampleEntry();
    const score = scoreRecognitionEntry(entry, observationForEntry(entry));
    expect(score.exactBoard).toBe(true);
    expect(score.cardAccuracy).toBe(1);
    expect(score.rankAccuracy).toBe(1);
    expect(score.suitAccuracy).toBe(1);
    expect(score.tableauCountsExact).toBe(true);
    expect(score.profileCorrect).toBe(true);
  });

  it("records placement, rank, and suit errors at the expected slot", () => {
    const entry = sampleEntry();
    const observation = observationForEntry(entry);
    const expectedFirst = parseCard(observation.columns[0][0]);
    const wrong = expectedFirst === parseCard("AC") ? parseCard("KD") : parseCard("AC");
    observation.columns[0][0] = cardCode(wrong);
    observation.tableauCounts[0] += 1;
    const score = scoreRecognitionEntry(entry, observation);

    expect(score.exactBoard).toBe(false);
    expect(score.correctlyPlacedCards).toBe(51);
    expect(score.cardMismatches[0]).toMatchObject({
      zone: "tableau",
      column: 0,
      row: 0,
    });
    expect(score.rankAccuracy).toBeLessThan(1);
    expect(score.suitAccuracy).toBeLessThan(1);
    expect(score.tableauCountsExact).toBe(false);
    expect(score.tableauCountMae).toBe(0.125);
  });

  it("converts a complete recognition result into a scoreable observation", () => {
    const entry = sampleEntry();
    const snapshot = GameState.fromMicrosoftDeal(2).toSnapshot();
    const result: ImageRecognitionResult = {
      gameName: "Microsoft Solitaire Collection FreeCell #2",
      gameNumber: 2,
      imageWidth: 1000,
      imageHeight: 800,
      tableauCounts: snapshot.columns.map((column) => column.length),
      snapshot,
      reviewPosition: {
        columns: snapshot.columns,
        freeCells: snapshot.freeCells,
        foundations: [[], [], [], []],
      },
      isPartial: false,
      confidence: 0.9,
      recognizedCards: 52,
      usedOpeningLayout: true,
      sourceProfile: {
        profile: {
          id: "microsoft-solitaire-desktop",
          label: "Microsoft Solitaire desktop",
          appName: "Microsoft",
          orientation: "desktop",
          layout: null,
        },
        confidence: 0.99,
        method: "header",
        reason: "test",
      },
      warnings: [],
    };
    const observation = observationFromRecognitionResult(result, 123);
    const score = scoreRecognitionEntry(entry, observation);
    expect(score.exactBoard).toBe(true);
    expect(observation.runtimeMs).toBe(123);
    expect(observation.profileMethod).toBe("header");
    expect(observation.profileReason).toBe("test");
  });

  it("aggregates exact-board and accuracy metrics", () => {
    const entry = sampleEntry();
    const exact = scoreRecognitionEntry(entry, observationForEntry(entry));
    const observation = observationForEntry(entry);
    observation.columns[0][0] = "AC";
    const incorrect = scoreRecognitionEntry(entry, observation);
    const aggregate = aggregateRecognitionScores([exact, incorrect]);

    expect(aggregate.entries).toBe(2);
    expect(aggregate.exactBoards).toBe(1);
    expect(aggregate.exactBoardRate).toBe(0.5);
    expect(aggregate.meanRuntimeMs).toBe(500);
    expect(aggregate.profileAccuracy).toBe(1);
  });

  it("breaks benchmark scores down by expected source profile", () => {
    const entry = sampleEntry();
    const exact = scoreRecognitionEntry(entry, observationForEntry(entry));
    const observation = observationForEntry(entry);
    observation.columns[0][0] = "AC";
    const incorrect = scoreRecognitionEntry(entry, observation);
    const genericEntry: RecognitionCorpusEntry = {
      ...entry,
      id: "generic-sample",
      expected: {
        ...entry.expected,
        profileId: "generic",
      },
    };
    const generic = scoreRecognitionEntry(
      genericEntry,
      observationForEntry(genericEntry),
    );

    const profiles = aggregateRecognitionByProfile([
      { groundTruth: entry, score: exact },
      { groundTruth: entry, score: incorrect },
      { groundTruth: genericEntry, score: generic },
    ]);

    expect(profiles.map((profile) => profile.profileId)).toEqual([
      "microsoft-solitaire-desktop",
      "generic",
    ]);
    expect(profiles[0].aggregate.exactBoards).toBe(1);
    expect(profiles[0].aggregate.entries).toBe(2);
    expect(profiles[1].aggregate.exactBoards).toBe(1);
  });
});
