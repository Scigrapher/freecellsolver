import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

describe("solution playback reset", () => {
  it("returns the active and completed step selection to the initial state", () => {
    const resetMethod = app.match(
      /private resetPlayback\(render = true\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(resetMethod).toBeDefined();
    expect(resetMethod).toMatch(
      /this\.stopPlayback\(\);\s*this\.stepIndex = 0;\s*this\.setLinkedHoverStep\(null\);\s*this\.setLinkedFocusStep\(null\);/,
    );
    expect(resetMethod).toMatch(
      /this\.currentState = this\.initialState\.clone\(\);/,
    );
    expect(resetMethod).toMatch(/this\.updateStepSelection\(\);/);
    expect(resetMethod).toMatch(/this\.updateControls\(\);/);
  });

  it("refreshes active and completed classes plus notation highlights", () => {
    expect(app).toMatch(
      /private updateStepSelection\(\): void \{[\s\S]*?element\.classList\.toggle\("is-active", step === this\.stepIndex\);[\s\S]*?element\.classList\.toggle\("is-complete", step < this\.stepIndex\);[\s\S]*?this\.updatePlaybackStepHighlight\(\);/,
    );
    expect(app).toMatch(
      /private updateLinkedStepHighlight\(\): void \{[\s\S]*?this\.stepsList[\s\S]*?\.classList\.add\("is-linked-highlight"\);[\s\S]*?this\.notationOutput[\s\S]*?\.classList\.add\("is-linked-highlight"\);/,
    );
  });
});
