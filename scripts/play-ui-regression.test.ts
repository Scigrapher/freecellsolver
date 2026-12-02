import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function methodBody(name: string): string | undefined {
  const methodStart = app.search(new RegExp(`private (?:async )?${name}\\(`));
  if (methodStart < 0) {
    return undefined;
  }
  const bodyStart = app.indexOf("{", methodStart);
  const bodyEnd = app.indexOf("\n  }", bodyStart);
  return bodyStart >= 0 && bodyEnd >= 0
    ? app.slice(bodyStart + 1, bodyEnd)
    : undefined;
}

describe("playback control responsiveness", () => {
  it("keeps playback controls available independently of playing state", () => {
    const controls = methodBody("updateControls");

    expect(controls).toBeDefined();
    expect(controls).toContain("const playingControls = this.steps.length > 0;");
    expect(controls).toContain("this.playButton.disabled = !playingControls;");
    expect(controls).toContain(
      "this.previousButton.disabled = !playingControls || this.stepIndex === 0;",
    );
    expect(controls).toContain(
      "this.nextButton.disabled = !playingControls || this.stepIndex >= this.steps.length;",
    );
    expect(controls).not.toMatch(/playButton\.disabled\s*=\s*this\.isPlaying/);
  });

  it("cancels pending highlight and pause delays when playback stops", () => {
    const clearAnimation = methodBody("clearMovingCardAnimation");
    const stopPlayback = methodBody("stopPlayback");
    const highlight = methodBody("animateCardsToState");
    const play = methodBody("play");

    expect(clearAnimation).toBeDefined();
    expect(stopPlayback).toBeDefined();
    expect(highlight).toBeDefined();
    expect(play).toBeDefined();
    expect(clearAnimation).toMatch(
      /this\.cancelPlaybackWait\(\);\s*for \(const animation of this\.movingCardAnimations\)/,
    );
    expect(stopPlayback).toContain("this.clearMovingCardAnimation();");
    expect(highlight).toMatch(
      /const highlighted = await this\.waitForPlayback\([\s\S]*?this\.playbackPreviewActive = false;[\s\S]*?if \(!highlighted\) \{\s*return false;/,
    );
    expect(play).toMatch(
      /const paused = await this\.waitForPlayback\([\s\S]*?if \(!paused\) \{\s*break;/,
    );
  });

  it("does not run a stale manual step after playback resumes", () => {
    const pauseForStep = methodBody("pausePlaybackForManualStep");
    const previous = methodBody("previousStep");
    const next = methodBody("nextStep");

    expect(pauseForStep).toBeDefined();
    expect(previous).toBeDefined();
    expect(next).toBeDefined();
    expect(pauseForStep).toMatch(
      /const pausedGeneration = this\.playbackGeneration;[\s\S]*?if \(activeAdvance\) \{\s*await activeAdvance;\s*\}\s*return !this\.isPlaying && this\.playbackGeneration === pausedGeneration;/,
    );
    expect(previous).toMatch(
      /const paused = await this\.pausePlaybackForManualStep\(\);\s*if \(!paused\) \{\s*return;\s*\}/,
    );
    expect(next).toMatch(
      /const paused = await this\.pausePlaybackForManualStep\(\);\s*if \(!paused\) \{\s*return;\s*\}/,
    );
  });

  it("makes every animation overlay descendant ignore pointer input", () => {
    expect(styles).toMatch(
      /\.card-animation-layer \*,\s*\.move-transition-layer \*\s*\{[^}]*pointer-events:\s*none;/,
    );
    expect(styles).toMatch(
      /\.card-animation-layer\s*\{[^}]*pointer-events:\s*none;/,
    );
    expect(styles).toMatch(
      /\.move-transition-layer\s*\{[^}]*pointer-events:\s*none;/,
    );
  });
});
