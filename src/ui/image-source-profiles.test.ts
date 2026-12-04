import { describe, expect, it } from "vitest";
import {
  detectImageSourceProfile,
  IMAGE_SOURCE_PROFILES,
  profileColumnLattice,
  type ImageSourceSignals,
} from "./image-source-profiles";

function signals(
  overrides: Partial<ImageSourceSignals> = {},
): ImageSourceSignals {
  return {
    width: 1600,
    height: 900,
    headerText: "",
    theme: "neutral",
    greenBackground: false,
    ...overrides,
  };
}

describe("image source profiles", () => {
  it("detects Microsoft desktop from the game header", () => {
    const result = detectImageSourceProfile(
      signals({
        headerText: "Solitaire & Casual Games Menu Back 0 XP Random 0:00",
        theme: "green",
        greenBackground: true,
      }),
    );

    expect(result.profile.id).toBe("microsoft-solitaire-desktop");
    expect(result.profile.layout?.cardWidthRatio).toBeGreaterThan(0);
    expect(result.method).toBe("header");
  });

  it("uses separate portrait and landscape Microsoft iOS profiles", () => {
    const portrait = detectImageSourceProfile(
      signals({
        width: 1206,
        height: 2622,
        headerText: "Easy Game: #8446073 0:47",
        theme: "green",
        greenBackground: true,
      }),
    );
    const landscape = detectImageSourceProfile(
      signals({
        width: 2622,
        height: 1206,
        headerText: "Easy Game: #8446073 1:26",
        theme: "dark",
      }),
    );

    expect(portrait.profile.id).toBe("microsoft-solitaire-ios-portrait");
    expect(portrait.profile.orientation).toBe("portrait");
    expect(portrait.profile.layout?.topCellLayout).toBe("ios-portrait-row");
    expect(landscape.profile.id).toBe("microsoft-solitaire-ios-landscape");
    expect(landscape.profile.orientation).toBe("landscape");
    expect(landscape.profile.layout?.topCellLayout).toBe(
      "ios-landscape-columns",
    );
    expect(portrait.profile.id).not.toBe(landscape.profile.id);
  });

  it("detects Solitaired and Freecell.game from header signatures", () => {
    const solitaired = detectImageSourceProfile(
      signals({
        headerText: "https://solitaired.com/freecell FreeCell Baker's Game",
      }),
    );
    const freecellGame = detectImageSourceProfile(
      signals({
        headerText: "Freecell.game FreeCell Solitaire Card Game",
        theme: "purple",
      }),
    );

    expect(solitaired.profile.id).toBe("solitaired");
    expect(freecellGame.profile.id).toBe("freecell-game");
    expect(solitaired.profile.layout?.templatePrefixes).toContain(
      "solitaired",
    );
    expect(freecellGame.profile.layout?.templatePrefixes).toContain(
      "freecellGame",
    );
  });

  it("can identify Freecell.game from its purple theme without header text", () => {
    const result = detectImageSourceProfile(
      signals({
        theme: "purple",
      }),
    );

    expect(result.profile.id).toBe("freecell-game");
    expect(result.method).toBe("theme-and-aspect");
  });

  it("uses the generic detector when no app signature matches", () => {
    const result = detectImageSourceProfile(
      signals({
        headerText: "FreeCell",
        theme: "neutral",
      }),
    );

    expect(result.profile.id).toBe("generic");
    expect(result.profile.layout).toBeNull();
    expect(result.method).toBe("fallback");
    expect(result.confidence).toBeLessThan(0.5);
  });

  it("does not mistake an unknown widescreen dark app for Microsoft iOS", () => {
    const result = detectImageSourceProfile(
      signals({
        width: 2560,
        height: 1080,
        headerText: "Other Solitaire Dashboard",
        theme: "dark",
      }),
    );

    expect(result.profile.id).toBe("generic");
    expect(result.method).toBe("fallback");
    expect(result.reason).toContain("No known app signature");
  });

  it("keeps a plainer green FreeCell page on the generic fallback", () => {
    const result = detectImageSourceProfile(
      signals({
        width: 1440,
        height: 900,
        headerText: "FreeCell",
        theme: "green",
        greenBackground: true,
      }),
    );

    expect(result.profile.id).toBe("generic");
    expect(result.method).toBe("fallback");
  });

  it("recognizes the Microsoft shell from a compact green desktop tabletop", () => {
    const result = detectImageSourceProfile(
      signals({
        width: 1004,
        height: 966,
        headerText: "Menu 0 XP Game: 0:00",
        theme: "green",
        greenBackground: true,
      }),
    );

    expect(result.profile.id).toBe("microsoft-solitaire-desktop");
    expect(result.method).toBe("theme-and-aspect");
    expect(result.confidence).toBeGreaterThan(0.7);
  });

  it("recognizes a wide green Microsoft desktop shell from toolbar cues", () => {
    const result = detectImageSourceProfile(
      signals({
        width: 2880,
        height: 1824,
        headerText: "Game: Menu Back Random 16:38 #4885659",
        theme: "green",
        greenBackground: true,
      }),
    );

    expect(result.profile.id).toBe("microsoft-solitaire-desktop");
    expect(result.method).toBe("theme-and-aspect");
    expect(result.confidence).toBeGreaterThan(0.7);
  });

  it("uses profile proportions to recover empty columns around observed cards", () => {
    const profile = IMAGE_SOURCE_PROFILES["microsoft-solitaire-desktop"];
    const layout = profile.layout!;
    const pitch = 1000 * layout.columnPitchRatio;
    const width = 1000 * layout.cardWidthRatio;
    const base = 250;
    const observed = [0, 2, 4, 7].map((slot) => ({
      left: base + slot * pitch,
      width,
    }));

    const lattice = profileColumnLattice(profile, 1000, observed);

    expect(lattice).toHaveLength(8);
    expect(lattice?.map((column) => Math.round(column.left))).toEqual(
      Array.from({ length: 8 }, (_, slot) => Math.round(base + slot * pitch)),
    );
    expect(lattice?.map((column) => column.score)).toEqual([
      1, 0, 1, 0, 1, 0, 0, 1,
    ]);
  });

  it("scales profile column hints across different image widths", () => {
    const profile = IMAGE_SOURCE_PROFILES["microsoft-solitaire-ios-landscape"];
    const layout = profile.layout!;
    const widths = [800, 1600];

    for (const imageWidth of widths) {
      const pitch = imageWidth * layout.columnPitchRatio;
      const cardWidth = imageWidth * layout.cardWidthRatio;
      const base = imageWidth * layout.columnStartRatio;
      const observed = [0, 3, 7].map((slot) => ({
        left: base + slot * pitch,
        width: cardWidth,
      }));

      const lattice = profileColumnLattice(profile, imageWidth, observed);

      expect(lattice?.[0].left).toBeCloseTo(base, 3);
      expect(lattice?.[0].width).toBeCloseTo(cardWidth, 3);
      expect(lattice?.[7].left).toBeCloseTo(base + 7 * pitch, 3);
    }
  });

  it("falls back when observed columns do not fit the profile lattice", () => {
    const profile = IMAGE_SOURCE_PROFILES.solitaired;
    const observed = [
      { left: 5, width: 70 },
      { left: 1000, width: 70 },
    ];

    expect(profileColumnLattice(profile, 1000, observed)).toBeNull();
  });
});
