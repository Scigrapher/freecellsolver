import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { parseCard } from "../src/solver/cards";
import { matchVisibleCardStrip } from "../src/recognition/card-matcher";
import {
  DEFAULT_CARD_FACE_PROFILE_ID,
  getCardFaceProfile,
} from "../src/recognition/card-face-profiles";
import type { RgbaImage } from "../src/recognition/board-geometry";

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

describe("card-face descriptor pipeline", () => {
  it("does not load card images in the runtime worker", () => {
    const worker = source("src/recognition/screenshot-recognizer.worker.ts");
    const protocol = source(
      "src/recognition/screenshot-recognizer-protocol.ts",
    );
    const imageImport = source("src/ui/image-import.ts");

    expect(worker).not.toContain("fetch(");
    expect(worker).not.toContain("cardBaseUrl");
    expect(protocol).not.toContain("cardBaseUrl");
    expect(imageImport).not.toContain("recognition/cards/");
    expect(existsSync("public/recognition/cards")).toBe(false);
    expect(DEFAULT_CARD_FACE_PROFILE_ID).toBe("ms-classic");
  });

  it("matches a reference card using only the generated profile", () => {
    const path = join(
      "test-content",
      "MS Solitaire classic cards",
      "AS.png",
    );
    const png = PNG.sync.read(readFileSync(path));
    const image: RgbaImage = {
      width: png.width,
      height: png.height,
      data: new Uint8ClampedArray(
        png.data.buffer,
        png.data.byteOffset,
        png.data.byteLength,
      ),
    };
    const match = matchVisibleCardStrip(
      image,
      { x: 0, y: 0, width: image.width, height: image.height },
      getCardFaceProfile(),
      image.height,
    );

    expect(match.candidates[0].card).toBe(parseCard("AS"));
  });
});
