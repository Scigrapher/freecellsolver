import { describe, expect, it } from "vitest";
import { cardCode } from "../solver/cards";
import {
  RECOGNITION_TEMPLATE_SCHEMA_VERSION,
  decodeRecognitionTemplateFile,
  parseRecognitionTemplateFile,
} from "./templates";

function buildTemplateFile() {
  const width = 8;
  const height = 8;
  const samples = width * height;
  const bytes = new Int8Array(52 * samples);
  const referenceOffsets: Record<string, number> = {};
  for (let card = 0; card < 52; card += 1) {
    referenceOffsets[cardCode(card)] = card * samples;
    bytes[card * samples] = card - 26;
  }
  let binary = "";
  for (const value of bytes) {
    binary += String.fromCharCode(value & 0xff);
  }
  return {
    schemaVersion: RECOGNITION_TEMPLATE_SCHEMA_VERSION,
    referenceWidth: width,
    referenceHeight: height,
    templates: [
      {
        id: "unit",
        label: "Unit template",
        sourceImage: "unit.jpg",
        aspect: 1.5,
        cardWidthRatio: 0.08,
        geometry: {
          columns: {
            count: 8,
            startRatio: 0.1,
            pitchRatio: 0.11,
            widthRatio: 0.08,
            leftRatios: Array.from({ length: 8 }, (_, slot) => 0.1 + slot * 0.11),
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
        referenceOffsets,
        referenceData: btoa(binary),
      },
    ],
  };
}

describe("recognition templates", () => {
  it("parses a valid template file", () => {
    const parsed = parseRecognitionTemplateFile(buildTemplateFile());
    expect(parsed.templates).toHaveLength(1);
    expect(parsed.referenceWidth).toBe(8);
    expect(parsed.templates[0].id).toBe("unit");
  });

  it("rejects a template with the wrong reference sample count", () => {
    const file = buildTemplateFile();
    file.templates[0].referenceData = btoa("\u0001\u0002\u0003");
    expect(() => parseRecognitionTemplateFile(file)).toThrow(/reference samples/);
  });

  it("decodes quantized reference vectors for every card", () => {
    const decoded = decodeRecognitionTemplateFile(buildTemplateFile());
    expect(decoded.templates[0].references.size).toBe(52);
    const ace = decoded.templates[0].references.get("AC");
    expect(ace).toBeDefined();
    expect(ace?.length).toBe(64);
    expect(ace?.[0]).toBeCloseTo(-26 / 127, 5);
  });
});
