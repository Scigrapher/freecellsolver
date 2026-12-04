import { describe, expect, it } from "vitest";
import type { Candidate, PositionSpec } from "./template-recognizer";
import {
  finalizeRecognition,
  geometryFromTemplate,
  matchPositionVectors,
} from "./template-recognizer";
import type { DecodedTemplate } from "./templates";

function stubTemplate(): DecodedTemplate {
  return {
    id: "unit",
    label: "Unit",
    sourceImage: "",
    aspect: 1.5,
    cardWidthRatio: 0.08,
    geometry: {
      columns: {
        count: 8,
        startRatio: 0.1,
        pitchRatio: 0.11,
        widthRatio: 0.08,
        leftRatios: [0.1, 0.21, 0.32, 0.43, 0.54, 0.65, 0.76, 0.87],
      },
      topRow: { topRatio: 0.08, cardHeightRatio: 0.12 },
      tableau: { topRatio: 0.2, cardAspect: 1.4, stackStepRatio: 0.39 },
    },
    appearance: {
      felt: [24, 120, 72],
      cardBackgroundLuma: 240,
      darkCards: false,
      borderContrast: 150,
    },
    referenceWidth: 4,
    referenceHeight: 4,
    referenceOffsets: {},
    referenceData: "",
    references: new Map(),
  };
}

function candidate(code: string, score: number, margin = 0.1): Candidate[] {
  return [
    { code, score },
    { code: "AS", score: score - margin },
    { code: "2S", score: score - margin - 0.05 },
  ];
}

describe("template recognizer", () => {
  it("scales geometry by image width", () => {
    const geometry = geometryFromTemplate(stubTemplate(), 1000, 800, [24, 120, 72]);
    expect(geometry.cardWidth).toBe(80);
    expect(geometry.cardHeight).toBe(112);
    expect(geometry.tableauTop).toBe(200);
    expect(geometry.topRowTop).toBe(80);
    expect(geometry.columns.map((column) => column.left)).toEqual([
      100, 210, 320, 430, 540, 650, 760, 870,
    ]);
  });

  it("picks one vertical alignment then scores the best card", () => {
    const template = stubTemplate();
    template.references.set("AS", new Float32Array([1, 0, 0, 0]));
    template.references.set("2S", new Float32Array([0, 1, 0, 0]));
    const result = matchPositionVectors(
      {
        vectors: [
          new Float32Array([0, 0.5, 0, 0]),
          new Float32Array([2, 0, 0, 0]),
          new Float32Array([0, 1, 0, 0]),
        ],
      },
      template,
    );
    expect(result[0].code).toBe("AS");
  });

  it("resolves duplicates and expands foundations with lower ranks", () => {
    const template = stubTemplate();
    const specs: PositionSpec[] = [
      { kind: "tableau", column: 0, index: 0, slot: 0, left: 0, top: 0, step: 10 },
      { kind: "tableau", column: 1, index: 0, slot: 0, left: 0, top: 0, step: 10 },
      { kind: "tableau", column: 2, index: 0, slot: 0, left: 0, top: 0, step: 10 },
      { kind: "freecell", column: 0, index: 0, slot: 0, left: 0, top: 0, step: 10 },
      { kind: "foundation", column: 0, index: 0, slot: 2, left: 0, top: 0, step: 10 },
    ];
    const candidates: Candidate[][] = [
      candidate("AS", 0.9), // tableau 1
      candidate("AS", 0.88), // duplicate -> must move to 2S
      candidate("AH", 0.7, 0.4),
      candidate("KC", 0.6, 0.4),
      candidate("2D", 0.95, 0.4),
    ];
    const result = finalizeRecognition(template, 0.9, specs, candidates);
    const cards = [
      ...result.tableaus.flat(),
      ...result.freeCells.filter((card): card is string => card !== null),
      ...result.foundations.flat(),
    ];
    expect(new Set(cards).size).toBe(cards.length);
    expect(result.tableaus[0]).toEqual(["AS"]);
    expect(result.tableaus[1]).toEqual(["2S"]);
    expect(result.freeCells[0]).toBe("KC");
    // A visible 2D implies AD and 2D on the diamond foundation.
    expect(result.foundations[1]).toEqual(["AD", "2D"]);
  });

  it("flags low-confidence cards instead of silently accepting them", () => {
    const template = stubTemplate();
    const specs: PositionSpec[] = [
      { kind: "tableau", column: 0, index: 0, slot: 0, left: 0, top: 0, step: 10 },
    ];
    const candidates: Candidate[][] = [
      [
        { code: "9D", score: 0.2 },
        { code: "9H", score: 0.19 },
      ],
    ];
    const result = finalizeRecognition(template, 0.4, specs, candidates);
    expect(result.uncertain.length).toBe(1);
    expect(result.warnings.join(" ")).toMatch(/uncertain/i);
  });
});
