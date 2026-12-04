import {
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import {
  validateTestContentGameStateSidecar,
  type TestContentGameStateSidecar,
} from "../src/game-state/test-content-fixtures";

const testContentDirectory = fileURLToPath(
  new URL("../test-content/", import.meta.url),
);
const files = readdirSync(testContentDirectory, {
  recursive: true,
  withFileTypes: true,
})
  .filter((entry) => entry.isFile())
  .map((entry) =>
    relative(
      testContentDirectory,
      join(entry.parentPath ?? testContentDirectory, entry.name),
    ).replaceAll("\\", "/"),
  )
  .sort();
const imageFiles = files.filter((file) =>
  /\.(jpe?g|png|webp|avif|bmp)$/i.test(file),
);
const sidecarFiles = files.filter((file) => file.endsWith(".jpg.json"));
// Screenshots dropped into test-content for recognizer evaluation may not have
// a hand-transcribed sidecar yet. Every sidecar that exists must still match an
// image and validate; unlabeled images are simply recognition targets.
const labeledImages = imageFiles.filter((image) =>
  sidecarFiles.includes(`${image}.json`),
);
const sidecars = labeledImages.map((image) => {
  const sidecarPath = join(testContentDirectory, `${image}.json`);
  const sidecar = JSON.parse(
    readFileSync(sidecarPath, "utf8"),
  ) as TestContentGameStateSidecar;
  const decoded = jpeg.decode(readFileSync(join(testContentDirectory, image)), {
    useTArray: true,
  });
  return {
    image,
    sidecar,
    decoded,
    validation: validateTestContentGameStateSidecar(sidecar, {
      image,
      imageWidth: decoded.width,
      imageHeight: decoded.height,
    }),
  };
});

describe("test-content sidecar game-state fixtures", () => {
  it("validates every labeled image sidecar", () => {
    expect(
      sidecars.map(({ image }) => `${image}.json`).sort(),
    ).toEqual(sidecarFiles);
    expect(labeledImages.length).toBeGreaterThan(0);
    expect(imageFiles.length).toBeGreaterThanOrEqual(labeledImages.length);
    for (const { image, validation } of sidecars) {
      expect(validation.errors, image).toEqual([]);
      expect(validation.valid, image).toBe(true);
    }
  });

  it("matches each sidecar image name, dimensions, and tableau counts", () => {
    for (const { image, sidecar, decoded } of sidecars) {
      expect(sidecar.image).toBe(image);
      expect(sidecar.imageWidth).toBe(decoded.width);
      expect(sidecar.imageHeight).toBe(decoded.height);
      const state =
        sidecar.representation === "standard-game-state"
          ? sidecar.gameState
          : sidecar.visibleState;
      expect(
        sidecar.tableauCounts,
        `${image}: tableauCounts must match the stored piles`,
      ).toEqual(state?.tableaus.map((pile) => pile.length));
    }
  });

  it("uses consistent top-to-bottom ordering for opening and partial boards", () => {
    const opening = sidecars.find(
      ({ image }) =>
        image === "Freecell.game/Screenshot 2026-12-01 091855.jpg",
    )!;
    const partial = sidecars.find(
      ({ image }) =>
        image === "Freecell.game/Screenshot 2026-12-02 192117.jpg",
    )!;
    expect(opening.sidecar.gameState?.orientation.tableau).toBe(
      "top-to-bottom",
    );
    expect(partial.sidecar.orientation.tableau).toBe("top-to-bottom");
    expect(opening.sidecar.gameState?.tableaus[0].at(0)).toBe("4S");
    expect(opening.sidecar.gameState?.tableaus[0].at(-1)).toBe("9H");
    expect(partial.sidecar.visibleState?.tableaus[0].at(0)).toBe("2H");
    expect(partial.sidecar.visibleState?.tableaus[0].at(-1)).toBe("5D");
  });

  it("records explicit complete and partial coverage counts", () => {
    const complete = sidecars.filter(
      ({ sidecar }) => sidecar.completeness === "complete",
    ).length;
    const partial = sidecars.filter(
      ({ sidecar }) => sidecar.completeness === "partial",
    ).length;
    const notAPosition = sidecars.filter(
      ({ sidecar }) => sidecar.completeness === "not-a-position",
    ).length;
    expect(complete).toBeGreaterThan(0);
    expect(partial).toBeGreaterThan(0);
    expect(complete + partial + notAPosition).toBe(sidecars.length);
  });

  it("requires an explanation whenever visible cards repeat", () => {
    for (const { image, sidecar } of sidecars) {
      const state = sidecar.visibleState;
      if (!state) continue;
      const tokens = [
        ...state.tableaus.flat(),
        ...state.freeCells.filter(
          (token): token is string => token !== null,
        ),
        ...state.foundations.flat(),
      ];
      if (new Set(tokens).size !== tokens.length) {
        expect(
          sidecar.duplicateExplanation,
          `${image}: duplicate cards need duplicateExplanation`,
        ).toBeTruthy();
      }
    }
  });
});
