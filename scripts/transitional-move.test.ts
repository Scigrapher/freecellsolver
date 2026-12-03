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
      /private renderPausedTransition\(([\s\S]*?)\n  \}/,
    )?.[1];

    expect(transition).toBeDefined();
    expect(transition).toMatch(/this\.isPlaying && !duringPlayback/);
    expect(transition).toMatch(/duringPlayback = false/);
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
    expect(app).toContain('<path class="move-transition-arrow-outline"');
    expect(app).toContain('d="${arrow.path}"');
    expect(app).toContain('<path class="move-transition-arrow-shaft"');
    expect(app).toContain('<path class="move-transition-arrow-marker"');
    expect(app).not.toContain('class="move-transition-arrow-origin"');
    expect(app).not.toContain("move-transition-arrow-halo");
    expect(app).not.toContain("move-transition-arrow-line");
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
      /private stopPlayback\(\): void \{[\s\S]*?this\.clearTransitionOverlay\(\);/,
    );
    expect(app).toMatch(
      /private renderBoard\([\s\S]*?\{[\s\S]*?this\.clearTransitionOverlay\(\);/,
    );
    expect(app).toMatch(
      /private handleTransitionResize\(\): void \{[\s\S]*?refreshTransitionAfterResize\(\)/,
    );
    expect(app).not.toMatch(/this\.transitionResize\w+/);
    expect(app).toMatch(
      /private refreshTransitionAfterResize\(\): void \{[\s\S]*?this\.renderPausedTransition\(this\.playbackHighlightStep, true\);[\s\S]*?this\.renderPausedTransition\(this\.stepIndex\);[\s\S]*?this\.updateMovingCardAnimationForLayout\(\);[\s\S]*?this\.clearTransitionOverlay\(\);/,
    );
    expect(app).toMatch(
      /this\.isPlaying = true;\s*this\.clearTransitionOverlay\(\);/,
    );
  });

  it("shows a source glow and fifty-percent destination opacity", () => {
    expect(styles).toMatch(
      /\.playing-card\.is-transition-destination\s*\{[^}]*opacity:\s*0\.5;/,
    );
    expect(styles).toMatch(
      /\.move-transition-source-card \.playing-card\s*\{[^}]*box-shadow:[^}]*rgba\(255, 209, 78/,
    );
  });

  it("draws a raised, outlined yellow arrow above the cards", () => {
    expect(app).toMatch(
      /markerWidth="30" markerHeight="30" refX="27" refY="15"[\s\S]*?overflow="visible"/,
    );
    expect(app).toMatch(
      /class="move-transition-arrowhead"[\s\S]*?d="M 2 2 L 27 15 L 2 28 L 7 15 Z"/,
    );
    expect(app).not.toContain("move-transition-arrow-gradient");
    expect(styles).toMatch(
      /\.move-transition-arrow\s*\{[^}]*z-index:\s*100;/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrow-outline,\s*\.move-transition-arrow-shaft\s*\{[^}]*fill:\s*none;[^}]*stroke-linecap:\s*round;[^}]*stroke-linejoin:\s*round;/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrow-outline\s*\{[^}]*stroke:\s*#201d15;[^}]*stroke-width:\s*9;/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrow-shaft\s*\{[^}]*stroke:\s*#ffd84d;[^}]*stroke-width:\s*5\.5;[^}]*drop-shadow/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrow-marker\s*\{[^}]*fill:\s*none;[^}]*stroke:\s*transparent;/,
    );
    expect(styles).toMatch(
      /\.move-transition-arrowhead\s*\{[^}]*fill:\s*#ffd84d;[^}]*stroke:\s*#201d15;[^}]*stroke-width:\s*2\.8;/,
    );
  });
});
