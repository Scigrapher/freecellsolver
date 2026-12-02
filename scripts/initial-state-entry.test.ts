import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

describe("solution initial-state entry", () => {
  it("renders the initial state before numbered solution moves", () => {
    const renderSteps = app.match(
      /private renderSteps\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(renderSteps).toBeDefined();
    expect(renderSteps).toMatch(
      /<li class="step-item step-item-initial" data-step="0">[\s\S]*?<span class="step-short">Initial state<\/span>/,
    );
    expect(renderSteps).toMatch(
      /this\.stepsList\.innerHTML =\s*initialStep \+[\s\S]*?this\.steps\s*\.map/,
    );
  });

  it("uses step zero to restore and select the initial game state", () => {
    const jumpToStep = app.match(
      /private async jumpToStep\(target: number\): Promise<void> \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(jumpToStep).toBeDefined();
    expect(jumpToStep).toMatch(/this\.stopPlayback\(\);/);
    expect(jumpToStep).toMatch(
      /Math\.max\(0, Math\.min\(this\.steps\.length, target\)\)/,
    );
    expect(jumpToStep).toMatch(
      /if \(clamped === 0\) \{\s*this\.setLinkedHoverStep\(null\);\s*this\.setLinkedFocusStep\(null\);/,
    );
    expect(jumpToStep).toMatch(
      /this\.currentState = this\.initialState\.clone\(\);[\s\S]*?for \(let index = 0; index < clamped; index \+= 1\)/,
    );
    expect(jumpToStep).toMatch(/this\.updateStepSelection\(\);/);
    expect(jumpToStep).toMatch(/this\.updateControls\(\);/);
  });

  it("allows the initial row to highlight in the list without a notation token", () => {
    expect(app).toMatch(
      /if \(scope !== "notation"\) \{[\s\S]*?return Number\.isInteger\(step\) && step >= 0 \? step : null;/,
    );
    expect(app).toMatch(
      /const token = target\.closest<HTMLElement>\("\[data-notation-step\]"\);[\s\S]*?return Number\.isInteger\(step\) && step > 0 \? step : null;/,
    );
    expect(app).toMatch(
      /this\.notationOutput[\s\S]*?querySelector<HTMLElement>\(`\[data-notation-step="\$\{step\}"\]`\)[\s\S]*?classList\.add\("is-linked-highlight"\)/,
    );
  });

  it("selects the initial row whenever the timeline is at step zero", () => {
    expect(app).toMatch(
      /private updateStepSelection\(\): void \{[\s\S]*?const step = Number\(element\.dataset\.step\);[\s\S]*?element\.classList\.toggle\("is-active", step === this\.stepIndex\);[\s\S]*?element\.classList\.toggle\("is-complete", step < this\.stepIndex\);/,
    );
  });
});
