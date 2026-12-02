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
  if (bodyStart < 0) {
    return undefined;
  }

  let depth = 0;
  for (let index = bodyStart; index < app.length; index += 1) {
    if (app[index] === "{") {
      depth += 1;
    } else if (app[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return app.slice(bodyStart + 1, index);
      }
    }
  }
  return undefined;
}

describe("pause/resume state consistency", () => {
  it("waits for the in-flight animation before settling paused state", () => {
    const pause = methodBody("pausePlayback");

    expect(pause).toBeDefined();
    expect(pause).toMatch(
      /resolvePausedPlaybackStep\(\{[\s\S]*?completedStepIndex: this\.stepIndex,[\s\S]*?highlightedStep: this\.playbackHighlightStep,[\s\S]*?stepCount: this\.steps\.length,/,
    );
    expect(pause).toMatch(
      /const activeAdvance = this\.activePlaybackAdvance;\s*this\.stopPlayback\(\);[\s\S]*?if \(activeAdvance\) \{\s*await activeAdvance;\s*\}\s*if \([\s\S]*?this\.settlePausedPlayback\(selectedPlaybackStep\);/,
    );
  });

  it("commits stepIndex and currentState from the same paused step", () => {
    const settle = methodBody("settlePausedPlayback");

    expect(settle).toBeDefined();
    expect(settle).toMatch(
      /resolvePausedPlaybackState\([\s\S]*?this\.initialState,[\s\S]*?this\.steps,[\s\S]*?selectedPlaybackStep,[\s\S]*?null,/,
    );
    expect(settle).toMatch(
      /this\.stepIndex = pausedState\.stepIndex;[\s\S]*?this\.selectedCompleteEntry = false;[\s\S]*?this\.currentState = pausedState\.currentState;[\s\S]*?this\.renderBoard\(\);[\s\S]*?this\.updateCaption\(\);[\s\S]*?this\.updateStepSelection\(\);[\s\S]*?this\.updateControls\(\);[\s\S]*?this\.renderPausedTransition\(this\.stepIndex\);/,
    );
    expect(settle).toMatch(
      /this\.renderPausedTransition\(this\.stepIndex\);\s*this\.updatePositionMeta\(\);/,
    );
  });

  it("does not permit resume until paused state is fully settled", () => {
    const toggle = methodBody("togglePlayback");
    const play = methodBody("play");
    const previous = methodBody("previousStep");
    const next = methodBody("nextStep");
    const manualPause = methodBody("pausePlaybackForManualStep");

    expect(toggle).toMatch(
      /if \(this\.isPlaying\) \{[\s\S]*?await this\.pausePlayback\(\);[\s\S]*?if \(paused\) \{[\s\S]*?Playback paused[\s\S]*?return;[\s\S]*?if \(this\.pausePlaybackTask\) \{\s*await this\.pausePlaybackTask;\s*\}\s*await this\.play\(\);/,
    );
    expect(play).toMatch(
      /if \(this\.pausePlaybackTask\) \{\s*await this\.pausePlaybackTask;\s*\}/,
    );
    expect(previous).toMatch(
      /if \(this\.pausePlaybackTask\) \{\s*await this\.pausePlaybackTask;\s*\}/,
    );
    expect(next).toMatch(
      /if \(this\.pausePlaybackTask\) \{\s*await this\.pausePlaybackTask;\s*\}/,
    );
    expect(manualPause).toContain("return this.pausePlayback();");
  });

  it("rebuilds paused transition endpoints from timeline snapshots", () => {
    const transition = methodBody("renderPausedTransition");

    expect(transition).toBeDefined();
    expect(transition).toMatch(
      /const sourceState = playbackStateAtStep\(\s*this\.initialState,\s*this\.steps,\s*selectedStep - 1,\s*\);/,
    );
    expect(transition).toMatch(
      /const destinationState = playbackStateAtStep\(\s*this\.initialState,\s*this\.steps,\s*selectedStep,\s*\);/,
    );
    expect(transition).not.toMatch(/for \(let index = 0; index < selectedStep/);
  });
});
