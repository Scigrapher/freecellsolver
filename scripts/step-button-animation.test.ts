import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

function methodBody(name: string): string | undefined {
  const methodStart = app.search(
    new RegExp(`private (?:async )?${name}\\(`),
  );
  if (methodStart < 0) {
    return undefined;
  }
  const bodyStart = app.indexOf("{", methodStart);
  const bodyEnd = app.indexOf("\n  }", bodyStart);
  return bodyStart >= 0 && bodyEnd >= 0
    ? app.slice(bodyStart + 1, bodyEnd)
    : undefined;
}

describe("solution step button animation", () => {
  it("jumps instantly while playback is paused or stopped", () => {
    const previous = methodBody("previousStep");
    const next = methodBody("nextStep");

    expect(previous).toBeDefined();
    expect(next).toBeDefined();
    expect(previous).toMatch(
      /if \(this\.isPlaying\) \{[\s\S]*?await this\.pausePlaybackForManualStep\(\);[\s\S]*?await this\.animateCardsToState\([\s\S]*?\);[\s\S]*?this\.commitManualStep\(targetIndex\);[\s\S]*?return;[\s\S]*?\}\s*if \(this\.stepIndex === 0\) \{[\s\S]*?return;[\s\S]*?\}\s*await this\.jumpToStep\(this\.stepIndex - 1\);/,
    );
    expect(next).toMatch(
      /if \(this\.isPlaying\) \{[\s\S]*?await this\.pausePlaybackForManualStep\(\);[\s\S]*?await this\.advanceToStep\([\s\S]*?this\.stepIndex \+ 1,[\s\S]*?true,[\s\S]*?this\.speed,[\s\S]*?\);[\s\S]*?return;[\s\S]*?\}\s*if \(this\.stepIndex < this\.steps\.length\) \{[\s\S]*?await this\.jumpToStep\(this\.stepIndex \+ 1\);/,
    );
  });

  it("waits for an in-flight playback move before handling a manual step", () => {
    const playbackLoop = methodBody("play");
    const pauseForStep = methodBody("pausePlaybackForManualStep");

    expect(playbackLoop).toBeDefined();
    expect(pauseForStep).toBeDefined();
    expect(playbackLoop).toMatch(
      /const advancing = this\.advanceToStep\([\s\S]*?this\.activePlaybackAdvance = advancing;[\s\S]*?await advancing;/,
    );
    expect(pauseForStep).toMatch(
      /const activeAdvance = this\.activePlaybackAdvance;\s*this\.stopPlayback\(\);\s*const pausedGeneration = this\.playbackGeneration;\s*if \(activeAdvance\) \{\s*await activeAdvance;\s*\}\s*return !this\.isPlaying && this\.playbackGeneration === pausedGeneration;/,
    );
  });

  it("updates selection and the paused transition after a manual step", () => {
    const commit = methodBody("commitManualStep");
    const advance = methodBody("advanceToStep");

    expect(commit).toBeDefined();
    expect(advance).toBeDefined();
    expect(commit).toMatch(
      /this\.stepIndex = stepIndex;\s*this\.updateCaption\(\);\s*this\.updatePositionMeta\(\);\s*this\.updateStepSelection\(\);\s*this\.updateControls\(\);\s*this\.renderPausedTransition\(stepIndex\);/,
    );
    expect(advance).toMatch(
      /this\.stepIndex \+= 1;[\s\S]*?this\.updateCaption\(\);[\s\S]*?this\.updatePositionMeta\(\);[\s\S]*?this\.updateStepSelection\(\);[\s\S]*?this\.updateControls\(\);[\s\S]*?if \(!this\.isPlaying\) \{\s*this\.renderPausedTransition\(this\.stepIndex\);/,
    );
    expect(methodBody("jumpToStep")).toMatch(
      /this\.updateStepSelection\(\);\s*this\.updateControls\(\);\s*this\.renderPausedTransition\(clamped\);/,
    );
  });

  it("can reverse the selected move in the animation overlay", () => {
    const previous = methodBody("previousStep");

    expect(previous).toMatch(
      /const targetState = GameState\.fromSnapshot\(\s*step\.before,\s*this\.currentState\.hashBits,?\s*\);/,
    );
    expect(previous).toMatch(
      /await this\.animateCardsToState\(\s*step\.cards,\s*targetState,\s*true,\s*this\.speed,?\s*\);/,
    );
  });
});
