import { describe, expect, it } from "vitest";
import { CARD_COUNT, RANK_LABELS, SUITS } from "../solver/cards";
import {
  CARD_FACE_PROFILE_QUANTIZATION_SCALE,
  decodeQuantizedDescriptor,
  encodeQuantizedDescriptor,
} from "./card-face-profile";
import {
  CARD_FACE_PROFILE_SUMMARIES,
  DEFAULT_CARD_FACE_PROFILE_ID,
  assertGeneratedProfileCoverage,
  getCardFaceProfile,
} from "./card-face-profiles";

describe("generated card-face profiles", () => {
  it("round-trips quantized descriptor data", () => {
    const values = Float32Array.from([
      -2.5, 0.25, -0.125, 1.75, 3.9375, -3.9375,
    ]);
    const encoded = encodeQuantizedDescriptor(
      values,
      CARD_FACE_PROFILE_QUANTIZATION_SCALE,
    );
    const decoded = decodeQuantizedDescriptor(
      encoded,
      values.length,
      CARD_FACE_PROFILE_QUANTIZATION_SCALE,
    );

    for (let index = 0; index < values.length; index += 1) {
      expect(decoded[index]).toBeCloseTo(values[index], 1);
    }
  });

  it("exposes complete bundled profiles without reference images", () => {
    expect(CARD_FACE_PROFILE_SUMMARIES).toContainEqual({
      id: DEFAULT_CARD_FACE_PROFILE_ID,
      label: "Microsoft Solitaire Classic",
      cardCount: CARD_COUNT,
    });

    const profile = getCardFaceProfile();
    expect(profile.id).toBe(DEFAULT_CARD_FACE_PROFILE_ID);
    expect(profile.rankTemplates).toHaveLength(RANK_LABELS.length);
    expect(profile.suitTemplates).toHaveLength(SUITS.length);
    expect(profile.stripTemplates).toHaveLength(CARD_COUNT);
    expect(profile.rankTemplates.every((templates) => templates.length > 0)).toBe(
      true,
    );
    expect(profile.layout.strip.bottom).toBeLessThan(0.3);
    expect(() => assertGeneratedProfileCoverage()).not.toThrow();
  });

  it("rejects unknown profile ids", () => {
    expect(() => getCardFaceProfile("missing-profile")).toThrow(
      'Unknown card-face profile "missing-profile".',
    );
  });
});
