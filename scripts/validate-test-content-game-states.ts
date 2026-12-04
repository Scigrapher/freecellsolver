import {
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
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
const images = files.filter((file) =>
  /\.(jpe?g|png|webp|avif|bmp)$/i.test(file),
);
const actualSidecars = files.filter((file) => file.endsWith(".jpg.json")).sort();
const labeledImages = images.filter((image) =>
  actualSidecars.includes(`${image}.json`),
);
const expectedSidecars = labeledImages.map((image) => `${image}.json`).sort();
const errors: string[] = [];
let complete = 0;
let partial = 0;
let notAPosition = 0;

if (
  expectedSidecars.length !== actualSidecars.length ||
  expectedSidecars.some((file, index) => file !== actualSidecars[index])
) {
  const missing = expectedSidecars.filter(
    (file) => !actualSidecars.includes(file),
  );
  const extra = actualSidecars.filter(
    (file) => !expectedSidecars.includes(file),
  );
  errors.push(
    `Sidecar coverage mismatch. Missing: ${missing.join(", ") || "(none)"}. Extra: ${extra.join(", ") || "(none)"}.`,
  );
}

for (const image of labeledImages) {
  const sidecarPath = join(testContentDirectory, `${image}.json`);
  let sidecar: TestContentGameStateSidecar;
  try {
    sidecar = JSON.parse(
      readFileSync(sidecarPath, "utf8"),
    ) as TestContentGameStateSidecar;
  } catch (error) {
    errors.push(
      `${image}: could not read ${sidecarPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    continue;
  }
  const decoded = jpeg.decode(readFileSync(join(testContentDirectory, image)), {
    useTArray: true,
  });
  const validation = validateTestContentGameStateSidecar(sidecar, {
    image,
    imageWidth: decoded.width,
    imageHeight: decoded.height,
  });
  errors.push(...validation.errors.map((message) => `${image}: ${message}`));
  if (sidecar.completeness === "complete") complete += 1;
  else if (sidecar.completeness === "partial") partial += 1;
  else notAPosition += 1;
}

if (errors.length > 0) {
  console.error(`Fixture validation failed:\n${errors.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log(
    `Validated ${labeledImages.length} image sidecars ` +
      `(${images.length - labeledImages.length} unlabeled image(s) skipped): ` +
      `${complete} complete, ${partial} partial, ${notAPosition} not-a-position.`,
  );
  console.log(`Directory: ${testContentDirectory}`);
}
