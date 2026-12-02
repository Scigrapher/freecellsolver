import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

describe("solution complete entry", () => {
  it("renders a complete entry after all numbered solution moves", () => {
    const renderSteps = app.match(
      /private renderSteps\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(renderSteps).toBeDefined();
    expect(renderSteps).toMatch(
      /<li class="step-item step-item-complete" data-step="\$\{this\.steps\.length\}">[\s\S]*?<span class="step-short">Complete<\/span>[\s\S]*?All cards in foundations/,
    );
    expect(renderSteps).toMatch(
      /this\.stepsList\.innerHTML =\s*initialStep \+[\s\S]*?\.join\(""\) \+\s*completeStep/,
    );
    expect(renderSteps).toMatch(
      /item\?\.classList\.contains\("step-item-complete"\)/,
    );
  });

  it("jumps to complete, applies every move, and skips move effects", () => {
    const jumpToComplete = app.match(
      /private async jumpToComplete\(\): Promise<void> \{([\s\S]*?)\n  \}/,
    )?.[1];
    const showComplete = app.match(
      /private showCompleteSelection\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(jumpToComplete).toBeDefined();
    expect(jumpToComplete).toMatch(/this\.stopPlayback\(\);/);
    expect(jumpToComplete).toMatch(/this\.showCompleteSelection\(\);/);
    expect(jumpToComplete).toMatch(
      /this\.setStatus\("success", "Solution complete"\);/,
    );
    expect(showComplete).toBeDefined();
    expect(showComplete).toMatch(/this\.clearTransitionOverlay\(\);/);
    expect(showComplete).toMatch(/this\.stepIndex = this\.steps\.length;/);
    expect(showComplete).toMatch(/this\.selectedCompleteEntry = true;/);
    expect(showComplete).toMatch(
      /this\.initialState\.clone\(\);[\s\S]*?for \(const step of this\.steps\)[\s\S]*?applyMove\(this\.currentState, step\.move\)/,
    );
    expect(showComplete).toMatch(/this\.renderBoard\(\);/);
    expect(showComplete).toMatch(/this\.updateCaption\(\);/);
    expect(showComplete).toMatch(/this\.updatePositionMeta\(\);/);
    expect(showComplete).toMatch(/this\.updateStepSelection\(\);/);
    expect(showComplete).toMatch(/this\.updateControls\(\);/);
    expect(showComplete).not.toMatch(/renderPausedTransition/);
  });

  it("keeps the last numbered move and complete entry independently selectable", () => {
    const updateSelection = app.match(
      /private updateStepSelection\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(updateSelection).toBeDefined();
    expect(updateSelection).toMatch(
      /element\.classList\.toggle\("is-active", step === this\.stepIndex\);\s*element\.classList\.toggle\("is-complete", step < this\.stepIndex\);/,
    );
    expect(updateSelection).toMatch(
      /const completeEntry = element\.classList\.contains\("step-item-complete"\)/,
    );
    expect(updateSelection).toMatch(
      /this\.selectedCompleteEntry && step === this\.steps\.length/,
    );
    expect(updateSelection).toMatch(
      /element\.classList\.toggle\("is-complete", this\.selectedCompleteEntry\)/,
    );
    expect(updateSelection).toMatch(
      /else if \(this\.selectedCompleteEntry\) \{\s*element\.classList\.remove\("is-active"\);/,
    );
  });

  it("selects complete when playback naturally finishes", () => {
    expect(app).toMatch(
      /if \(this\.stepIndex >= this\.steps\.length\) \{\s*this\.stopPlayback\(\);\s*this\.showCompleteSelection\(\);\s*this\.setStatus\("success", "Solution complete"\);/,
    );
    expect(app).toMatch(
      /private updateCaption\(\): void \{[\s\S]*?if \(this\.selectedCompleteEntry\) \{[\s\S]*?<span class="caption-step">Complete<\/span>/,
    );
  });

  it("does not link the complete entry to a standard-notation move", () => {
    expect(app).toMatch(
      /if \(item\.classList\.contains\("step-item-complete"\)\) \{\s*return null;/,
    );
    expect(app).toMatch(
      /private renderPausedTransition\(selectedStep: number\): void \{[\s\S]*?this\.selectedCompleteEntry \|\|/,
    );
  });

  it("allows previous navigation from complete back to a numbered step", () => {
    expect(app).toMatch(
      /private async previousStep\(\): Promise<void> \{[\s\S]*?if \(this\.stepIndex === 0\) \{[\s\S]*?await this\.jumpToStep\(this\.stepIndex - 1\)/,
    );
  });
});
