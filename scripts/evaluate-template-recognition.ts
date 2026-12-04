import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import { decodeRecognitionTemplateFile } from "../src/recognition/templates";
import { recognizeWithTemplates } from "../src/recognition/template-recognizer";

interface SidecarState {
  tableaus: string[][];
  freeCells: Array<string | null>;
  foundations: string[][];
}

const testContentDirectory = fileURLToPath(
  new URL("../test-content/", import.meta.url),
);
const templatePath = fileURLToPath(
  new URL("../public/recognition/templates/ms-solitaire.v1.json", import.meta.url),
);
const directory = join(
  testContentDirectory,
  "Microsoft Solitaire and Casual Games",
);

function readSidecar(imageFile: string): SidecarState | null {
  try {
    const parsed = JSON.parse(
      readFileSync(join(directory, `${imageFile}.json`), "utf8"),
    ) as { gameState?: SidecarState };
    return parsed.gameState ?? null;
  } catch {
    return null;
  }
}

function tokenAt(pile: readonly string[], index: number): string | null {
  return pile[index] ?? null;
}

function compare(
  expected: SidecarState,
  actual: {
    tableaus: string[][];
    freeCells: Array<string | null>;
    foundations: string[][];
  },
): { matches: number; total: number; mismatches: string[] } {
  let matches = 0;
  let total = 0;
  const mismatches: string[] = [];
  for (let column = 0; column < 8; column += 1) {
    for (let index = 0; index < expected.tableaus[column].length; index += 1) {
      total += 1;
      const want = expected.tableaus[column][index];
      const got = tokenAt(actual.tableaus[column] ?? [], index);
      if (got === want) {
        matches += 1;
      } else {
        mismatches.push(`T${column + 1}[${index}] want ${want} got ${got ?? "?"}`);
      }
    }
  }
  for (let slot = 0; slot < 4; slot += 1) {
    total += 1;
    const want = expected.freeCells[slot];
    const got = actual.freeCells[slot] ?? null;
    if (got === want) {
      matches += 1;
    } else {
      mismatches.push(`FC${slot + 1} want ${want ?? "-"} got ${got ?? "-"}`);
    }
  }
  for (let suit = 0; suit < 4; suit += 1) {
    const want = expected.foundations[suit] ?? [];
    const got = actual.foundations[suit] ?? [];
    for (let index = 0; index < want.length; index += 1) {
      total += 1;
      if (got[index] === want[index]) {
        matches += 1;
      } else {
        mismatches.push(
          `F${"CDHS"[suit]} want ${want[index]} got ${got[index] ?? "?"}`,
        );
      }
    }
  }
  return { matches, total, mismatches };
}

const parsed = decodeRecognitionTemplateFile(
  JSON.parse(readFileSync(templatePath, "utf8")),
);
const decodedTemplates = parsed.templates;

let totalMatches = 0;
let totalCards = 0;
const imageFiles = readdirSync(directory, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".jpg"))
  .map((entry) =>
    relative(directory, join(entry.parentPath ?? directory, entry.name)).replaceAll(
      "\\",
      "/",
    ),
  )
  .sort();
for (const file of imageFiles) {
  const sidecar = readSidecar(file);
  const image = jpeg.decode(readFileSync(join(directory, file)), {
    useTArray: true,
  });
  if (!sidecar) {
    const result = (() => {
      try {
        return recognizeWithTemplates({
          data: new Uint8ClampedArray(image.data),
          width: image.width,
          height: image.height,
          templates: decodedTemplates,
        });
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    })();
    console.log(
      `${file}: unlabeled -> ${JSON.stringify(result).slice(0, 300)}`,
    );
    continue;
  }
  const result = recognizeWithTemplates({
    data: new Uint8ClampedArray(image.data),
    width: image.width,
    height: image.height,
    templates: decodedTemplates,
  });
  const score = compare(sidecar, result);
  totalMatches += score.matches;
  totalCards += score.total;
  console.log(
    `${file}: ${score.matches}/${score.total} (${(score.matches / score.total * 100).toFixed(1)}%) template=${result.templateId} ${score.mismatches.slice(0, 4).join(", ")}`,
  );
}
console.log(
  `TOTAL ${totalMatches}/${totalCards} (${(totalMatches / totalCards * 100).toFixed(1)}%)`,
);
