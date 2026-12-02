import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

describe("default move mode", () => {
  it("selects supermoves only in the rendered settings", () => {
    expect(app).toContain(
      'const DEFAULT_MOVE_MODE: MoveSelectionMode = "supermoves";',
    );
    expect(app).toMatch(
      /<option value="both">Both · compare<\/option>\s*<option value="supermoves" selected>Supermoves only<\/option>/,
    );
  });

  it("initializes and restores the selector from the shared default", () => {
    expect(app).toMatch(
      /bindElements\(\): void \{[\s\S]*?this\.moveModeSelect\.value = DEFAULT_MOVE_MODE;/,
    );
    expect(app).toMatch(
      /restoreSettingsDefaults\(\): void \{[\s\S]*?this\.moveModeSelect\.value = DEFAULT_MOVE_MODE;/,
    );
  });
});
