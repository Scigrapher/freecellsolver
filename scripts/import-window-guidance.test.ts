import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(
  new URL("../src/ui/app.ts", import.meta.url),
  "utf8",
);
const imageImportSource = readFileSync(
  new URL("../src/ui/image-import.ts", import.meta.url),
  "utf8",
);

describe("image import failure guidance UI", () => {
  it("formats errors escaping the full board recognition boundary", () => {
    expect(imageImportSource).toMatch(
      /export async function recognizeGameImage\([\s\S]*?try \{[\s\S]*?return await recognizeGameImageInternal\(file, progress, options\);[\s\S]*?\} catch \(error\) \{[\s\S]*?throw new Error\(formatImageRecognitionError\(error\), \{ cause: error \}\);/,
    );
  });

  it("formats every unsolicited import failure for the status row", () => {
    expect(appSource).toMatch(
      /import \{[\s\S]*formatImageRecognitionError,[\s\S]*recognizeGameImage,[\s\S]*\} from "\.\/image-import";/,
    );
    expect(appSource).toMatch(
      /catch \(error\) \{\s*this\.importedRecognition = null;\s*this\.imageImportStatus\.dataset\.tone = "error";\s*this\.imageImportStatus\.textContent = formatImageRecognitionError\(error\);/,
    );
    expect(appSource).toContain(
      'this.imageImportProgressText.textContent = "Recognition failed";',
    );
  });
});
