import { describe, expect, it } from "vitest";
import {
  normalizeRankText,
  parseRecognizedGameNumber,
} from "./image-import";

describe("image import recognition helpers", () => {
  it("extracts a Microsoft deal number from noisy header OCR", () => {
    expect(parseRecognizedGameNumber("Game:\n#4885659")).toBe(4_885_659);
    expect(parseRecognizedGameNumber("Game # 617")).toBe(617);
    expect(parseRecognizedGameNumber("Game:\n#48856S9")).toBe(4_885_659);
  });

  it("rejects missing or out-of-range deal numbers", () => {
    expect(parseRecognizedGameNumber("Random 0:00")).toBeNull();
    expect(
      parseRecognizedGameNumber(
        "Solitaire & Casual Games\n0 XP\nMenu\nBack\nRandom 0:00",
      ),
    ).toBeNull();
    expect(parseRecognizedGameNumber("Game: #0")).toBeNull();
    expect(parseRecognizedGameNumber("Game: #2147483648")).toBeNull();
  });

  it("normalizes common rank OCR and template labels", () => {
    expect(normalizeRankText("10")).toBe("10");
    expect(normalizeRankText("1O")).toBe("10");
    expect(normalizeRankText("0")).toBe("10");
    expect(normalizeRankText("K")).toBe("K");
    expect(normalizeRankText("J7")).toBe("J");
    expect(normalizeRankText("")).toBeNull();
  });
});
