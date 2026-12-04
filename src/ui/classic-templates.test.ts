import { describe, expect, it } from "vitest";
import { CLASSIC_RANK_TEMPLATES } from "./classic-rank-templates";
import { CLASSIC_SUIT_TEMPLATES } from "./classic-suit-templates";
import { LIGHT_RANK_TEMPLATES } from "./light-rank-templates";

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["C", "D", "H", "S"];

function expectValidMasks(
  templates: Record<string, string[]>,
  keys: readonly string[],
): void {
  for (const key of keys) {
    const masks = templates[key];
    expect(masks, key).toBeDefined();
    expect(masks.length, key).toBeGreaterThan(0);
    for (const mask of masks) {
      const bytes = Uint8Array.from(atob(mask), (character) =>
        character.charCodeAt(0),
      );
      expect(bytes.length, key).toBe(28 * 28);
      expect(bytes.some((value) => value !== 0), key).toBe(true);
    }
  }
}

describe("classic Microsoft card templates", () => {
  it("provides a non-empty 28x28 rank mask for every rank", () => {
    expectValidMasks(
      CLASSIC_RANK_TEMPLATES,
      RANKS.map((rank) => `classic|${rank}`),
    );
  });

  it("provides a non-empty 28x28 suit mask for every suit", () => {
    expectValidMasks(
      CLASSIC_SUIT_TEMPLATES,
      SUITS.map((suit) => `classicPips|${suit}`),
    );
  });

  it("provides a non-empty 28x28 light-theme rank mask for every rank", () => {
    expectValidMasks(
      LIGHT_RANK_TEMPLATES,
      RANKS.map((rank) => `light|${rank}`),
    );
  });
});
