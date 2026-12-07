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
  getAllCardFaceProfiles,
  getCardFaceProfile,
  getCardFaceProfilesForPlatformAndSize,
  resolveCardFaceProfiles,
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
    const defaultSummary = CARD_FACE_PROFILE_SUMMARIES.find(
      (profile) => profile.id === DEFAULT_CARD_FACE_PROFILE_ID,
    );
    expect(defaultSummary).toMatchObject({
      id: DEFAULT_CARD_FACE_PROFILE_ID,
      label: "Microsoft Solitaire UWP Large Classic",
      platform: "uwp",
      size: "large",
      cardCount: CARD_COUNT,
    });
    expect(CARD_FACE_PROFILE_SUMMARIES).toHaveLength(69);
    expect(
      CARD_FACE_PROFILE_SUMMARIES.every(
        (profile) => profile.cardCount === CARD_COUNT,
      ),
    ).toBe(true);

    const profile = getCardFaceProfile();
    expect(profile.id).toBe(DEFAULT_CARD_FACE_PROFILE_ID);
    expect(profile.rankTemplates).toHaveLength(RANK_LABELS.length);
    expect(profile.suitTemplates).toHaveLength(SUITS.length);
    expect(
      profile.suitTemplates.every((templates) => templates.length > 0),
    ).toBe(true);
    expect(profile.stripTemplates).toHaveLength(CARD_COUNT);
    expect(profile.rankTemplates.every((templates) => templates.length > 0)).toBe(
      true,
    );
    expect(profile.layout.strip.bottom).toBeLessThan(0.3);
    expect(() => assertGeneratedProfileCoverage()).not.toThrow();
  });

  it("loads every bundled Microsoft Solitaire theme", () => {
    const profiles = getAllCardFaceProfiles();
    expect(profiles.map((profile) => profile.id)).toEqual(
      CARD_FACE_PROFILE_SUMMARIES.map((profile) => profile.id),
    );
    expect(
      profiles.every(
        (profile) =>
          profile.rankTemplates.length === RANK_LABELS.length &&
          profile.suitTemplates.length === SUITS.length &&
          profile.suitTemplates.every((templates) => templates.length > 0) &&
          profile.stripTemplates.length === CARD_COUNT,
      ),
    ).toBe(true);
  });

  it("keeps desktop profiles on UWP large assets", () => {
    const desktopProfiles = getCardFaceProfilesForPlatformAndSize(
      "uwp",
      "large",
    );
    expect(desktopProfiles.length).toBeGreaterThan(0);
    expect(
      desktopProfiles.every(
        (profile) =>
          profile.platform === "uwp" && profile.size === "large",
      ),
    ).toBe(true);
  });

  it("auto-selects every theme unless a profile override is supplied", () => {
    const allProfiles = getAllCardFaceProfiles();
    expect(resolveCardFaceProfiles().map((profile) => profile.id)).toEqual(
      allProfiles.map((profile) => profile.id),
    );
    expect(
      resolveCardFaceProfiles("ms-windows-50").map((profile) => profile.id),
    ).toEqual(["ms-windows-50"]);
  });

  it("rejects unknown profile ids", () => {
    expect(() => getCardFaceProfile("missing-profile")).toThrow(
      'Unknown card-face profile "missing-profile".',
    );
  });
});
