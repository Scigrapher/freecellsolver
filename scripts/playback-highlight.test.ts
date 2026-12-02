import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("solution playback highlighting", () => {
  it("highlights the move being played in both the list and visible notation", () => {
    expect(app).toMatch(
      /this\.setPlaybackHighlightStep\(this\.stepIndex \+ 1\);[\s\S]*?const advancing = this\.advanceToStep\([\s\S]*?this\.stepIndex \+ 1,[\s\S]*?true,[\s\S]*?playbackSpeed,[\s\S]*?\);/,
    );
    expect(app).toMatch(
      /private updatePlaybackStepHighlight\(\): void \{[\s\S]*?\[data-step="\$\{step\}"\][\s\S]*?if \(!this\.notationContent\.hidden\)[\s\S]*?\[data-notation-step="\$\{step\}"\]/,
    );
    expect(app).toMatch(
      /private setNotationExpanded[\s\S]*?this\.updatePlaybackStepHighlight\(\)/,
    );
  });

  it("clears playback highlighting when playback stops or the solution changes", () => {
    expect(app).toMatch(
      /private stopPlayback\(\): void \{[\s\S]*?this\.setPlaybackHighlightStep\(null\)/,
    );
    expect(app).toMatch(
      /private clearSolution\(\): void \{[\s\S]*?this\.playbackHighlightStep = null/,
    );
    expect(app).toMatch(
      /private renderSteps\(\): void \{[\s\S]*?this\.playbackHighlightStep = null/,
    );
    expect(app).toMatch(
      /private updateStepSelection\(\): void \{[\s\S]*?this\.updatePlaybackStepHighlight\(\)/,
    );
  });

  it("keeps playback and hover/focus linkage as separate highlight states", () => {
    expect(app).toContain('"is-playback-highlight"');
    expect(app).toContain('"is-linked-highlight"');
    expect(styles).toMatch(
      /\.notation-move\.is-playback-highlight\s*\{[^}]*background:/,
    );
    expect(styles).toMatch(
      /\.step-item\.is-playback-highlight > button\s*\{[^}]*box-shadow:/,
    );
    expect(styles).toMatch(
      /\.notation-move\.is-linked-highlight\s*\{[^}]*background:/,
    );
    expect(styles).toMatch(
      /\.step-item\.is-linked-highlight > button\s*\{[^}]*box-shadow:/,
    );
  });
});
