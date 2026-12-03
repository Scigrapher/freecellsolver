import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GAME_STATE_ORIENTATION,
  GAME_STATE_SCHEMA_VERSION,
  isPotentialGameStateJson,
  looksLikeGameStateJson,
} from "../src/game-state/json";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const standardSchema = JSON.parse(
  readFileSync(
    new URL("../public/schemas/game-state.schema.v1.json", import.meta.url),
    "utf8",
  ),
);
const sidecarSchema = JSON.parse(
  readFileSync(
    new URL(
      "../test-content/game-state-sidecar.schema.v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

describe("image-import JSON paste support", () => {
  it("detects pasted JSON while continuing to prioritize screenshot files", () => {
    expect(isPotentialGameStateJson('{"schemaVersion":"x"}')).toBe(true);
    expect(
      looksLikeGameStateJson(
        JSON.stringify({ tableaus: [], freeCells: [], foundations: [] }),
      ),
    ).toBe(true);
    expect(app).toMatch(
      /const file = imageFileFromClipboard\(event\);\s*if \(file\) \{[\s\S]*?return this\.importImage\(file\);/,
    );
    expect(app).toMatch(
      /const text = clipboardTextFromEvent\(event\);[\s\S]*?this\.importJsonGameState\(text\);/,
    );
  });

  it("validates pasted JSON and opens the dialog when needed", () => {
    expect(app).toContain(
      'function clipboardTextFromEvent(event: ClipboardEvent): string',
    );
    expect(app).toMatch(
      /private importJsonGameState\(text: string\): void \{[\s\S]*?parseGameStateJson\(text\)/,
    );
    expect(app).toContain("if (!this.imageImportDialog.open) {");
    expect(app).toContain(
      "Invalid game-state JSON at ${result.errors[0].path}",
    );
    expect(app).toContain("Valid ${result.gameState.schemaVersion}");
  });

  it("routes a valid pasted state through the existing editor review flow", () => {
    expect(app).toMatch(
      /this\.editorState = editorPositionFromSnapshot\(this\.importedJsonSnapshot\);/,
    );
    expect(app).toContain(
      "Pasted game-state JSON loaded for review. Apply the position to start solving.",
    );
    expect(app).toContain('this.imageReviewButton.textContent = "Review pasted position";');
  });

  it("makes JSON paste discoverable in the dialog copy", () => {
    expect(app).toContain("freecell-game-state/v1</code> JSON object");
    expect(app).toContain(
      "Drop, paste, or capture a screenshot — or paste game-state JSON",
    );
    expect(app).toContain("JSON can be pasted anywhere while this dialog is open.");
  });

  it("publishes versioned schemas and fixed orientation", () => {
    expect(standardSchema.properties.schemaVersion.const).toBe(
      GAME_STATE_SCHEMA_VERSION,
    );
    expect(sidecarSchema.properties.schemaVersion.const).toBe(
      "freecell-test-content-game-state/v1",
    );
    expect(GAME_STATE_ORIENTATION).toEqual({
      tableau: "top-to-bottom",
      freeCells: "left-to-right",
      foundations: "rank-ascending",
    });
  });
});
