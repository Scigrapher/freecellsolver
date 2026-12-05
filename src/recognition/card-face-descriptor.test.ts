import { describe, expect, it } from "vitest";
import { parseCard } from "../solver/cards";
import type { RgbaImage } from "./board-geometry";
import {
  CARD_FACE_DESCRIPTOR_LAYOUT,
  extractCardFaceDescriptors,
} from "./card-face-descriptor";

function patternedCard(): RgbaImage {
  const width = 104;
  const height = 138;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const topPattern = y < height * 0.28 && x < width * 0.56;
      data[offset] = topPattern ? 20 : 245;
      data[offset + 1] = topPattern ? 20 : 245;
      data[offset + 2] = topPattern ? 20 : 245;
      data[offset + 3] = 255;
    }
  }
  return { data, width, height };
}

function expectDescriptorsEqual(
  left: ReturnType<typeof extractCardFaceDescriptors>,
  right: ReturnType<typeof extractCardFaceDescriptors>,
): void {
  expect(Array.from(left.rank)).toEqual(Array.from(right.rank));
  expect(Array.from(left.suit)).toEqual(Array.from(right.suit));
  expect(Array.from(left.strip)).toEqual(Array.from(right.strip));
}

function firstChangedRowAfterSample(
  height: number,
  sampledFraction: number,
): number {
  return Math.floor(height * sampledFraction) + 2;
}

describe("top visible card-strip descriptors", () => {
  it("ignores image content below the visible tableau strip", () => {
    const original = patternedCard();
    const changedBelowStrip = {
      ...original,
      data: new Uint8ClampedArray(original.data),
    };
    const maximumSampledFraction = Math.max(
      CARD_FACE_DESCRIPTOR_LAYOUT.rank.maximumBottom,
      CARD_FACE_DESCRIPTOR_LAYOUT.suit.maximumBottom,
      CARD_FACE_DESCRIPTOR_LAYOUT.strip.bottom,
    );
    const firstChangedRow = firstChangedRowAfterSample(
      original.height,
      maximumSampledFraction,
    );
    for (let y = firstChangedRow; y < original.height; y += 1) {
      for (let x = 0; x < original.width; x += 1) {
        const offset = (y * original.width + x) * 4;
        changedBelowStrip.data[offset] = 220;
        changedBelowStrip.data[offset + 1] = 30;
        changedBelowStrip.data[offset + 2] = 20;
      }
    }

    expectDescriptorsEqual(
      extractCardFaceDescriptors(original, parseCard("AS")),
      extractCardFaceDescriptors(changedBelowStrip, parseCard("AS")),
    );
  });

  it("caps the broad strip at the minimum visible tableau fraction", () => {
    const original = patternedCard();
    const changedBelowStrip = {
      ...original,
      data: new Uint8ClampedArray(original.data),
    };
    const firstChangedRow = firstChangedRowAfterSample(
      original.height,
      CARD_FACE_DESCRIPTOR_LAYOUT.strip.bottom,
    );
    for (let y = firstChangedRow; y < original.height; y += 1) {
      for (let x = 0; x < original.width; x += 1) {
        const offset = (y * original.width + x) * 4;
        changedBelowStrip.data[offset] = 220;
        changedBelowStrip.data[offset + 1] = 30;
        changedBelowStrip.data[offset + 2] = 20;
      }
    }

    expect(
      Array.from(
        extractCardFaceDescriptors(original, parseCard("7D")).strip,
      ),
    ).toEqual(
      Array.from(
        extractCardFaceDescriptors(changedBelowStrip, parseCard("7D")).strip,
      ),
    );
  });

  it("detects changes within the top glyph strip", () => {
    const original = patternedCard();
    const changedTop = {
      ...original,
      data: new Uint8ClampedArray(original.data),
    };
    for (let y = 0; y < original.height * 0.2; y += 1) {
      for (let x = 0; x < original.width * 0.3; x += 1) {
        const offset = (y * original.width + x) * 4;
        changedTop.data[offset] = 240;
        changedTop.data[offset + 1] = 240;
        changedTop.data[offset + 2] = 240;
      }
    }

    expect(
      Array.from(
        extractCardFaceDescriptors(original, parseCard("KH")).strip,
      ),
    ).not.toEqual(
      Array.from(
        extractCardFaceDescriptors(changedTop, parseCard("KH")).strip,
      ),
    );
  });
});
