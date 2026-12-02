import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

describe("paused solution move transition", () => {
  it("builds a transition whenever a numbered step is selected", () => {
    const jumpToStep = app.match(
      /private async jumpToStep\(target: number\): Promise<void> \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(jumpToStep).toBeDefined();
    expect(jumpToStep).toMatch(/this\.stopPlayback\(\);/);
    expect(jumpToStep).toMatch(/this\.renderBoard\(\);/);
    expect(jumpToStep).toMatch(
      /this\.renderPausedTransition\(clamped\);/,
    );
  });

  it("does not build an overlay for the initial-state row or during playback", () => {
    const transition = app.match(
      /private renderPausedTransition\(selectedStep: number\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(transition).toBeDefined();
    expect(transition).toMatch(/this\.isPlaying/);
    expect(transition).toMatch(/selectedStep <= 0/);
    expect(transition).toMatch(/selectedStep > this\.steps\.length/);
    expect(transition).toMatch(/this\.clearTransitionOverlay\(\);/);
  });

  it("renders real source cards, faded destinations, and a connector", () => {
    expect(app).toContain('layer.className = "move-transition-layer"');
    expect(app).toContain("move-transition-source-card");
    expect(app).toContain('classList.add("is-transition-destination")');
    expect(app).toContain("transitionArrowGeometry(localSource, localDestination)");
    expect(app).toContain('class="move-transition-arrow"');
    expect(app).toContain('marker-end="url(#move-transition-arrowhead)"');
  });

  it("keeps previous and next selection non-animated", () => {
    expect(app).toMatch(
      /private async previousStep\(\): Promise<void> \{[\s\S]*?this\.jumpToStep\(this\.stepIndex - 1\)/,
    );
    expect(app).toMatch(
      /private async nextStep\(\): Promise<void> \{[\s\S]*?this\.jumpToStep\(this\.stepIndex \+ 1\)/,
    );
  });

  it("clears the overlay for playback, reset paths, rerenders, and resizes", () => {
    expect(app).toMatch(
      /private stopPlayback\(\): void \{\s*this\.clearTransitionOverlay\(\);/,
    );
    expect(app).toMatch(
      /private renderBoard\([\s\S]*?\{[\s\S]*?this\.clearTransitionOverlay\(\);/,
    );
    expect(app).toMatch(
      /private handleTransitionResize\(\): void \{[\s\S]*?this\.clearTransitionOverlay\(\);[\s\S]*?this\.renderPausedTransition\(this\.stepIndex\);/,
    );
    expect(app).toMatch(
      /this\.isPlaying = true;\s*this\.clearTransitionOverlay\(\);/,
    );
  });

  it("shows a source glow and thirty-percent destination opacity", () => {
    expect(styles).toMatch(
      /\.playing-card\.is-transition-destination\s*\{[^}]*opacity:\s*0\.3;/,
    );
    expect(styles).toMatch(
      /\.move-transition-source-card \.playing-card\s*\{[^}]*box-shadow:[^}]*rgba\(255, 209, 78/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrow-line\s*\{[^}]*stroke:\s*url\("#move-transition-arrow-gradient"\)/,
    );
  });
});
