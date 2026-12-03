import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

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

describe("playback animation move preview", () => {
  it("shows the full transition UI during the pre-move highlight", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    expect(animate).toMatch(
      /if \(highlightBeforeMove\) \{\s*this\.playbackPreviewActive = true;\s*const sourceState = this\.currentState;\s*this\.currentState = destinationState;\s*this\.renderBoard\(\);\s*this\.appendTransitionOverlay\(\s*sourceState,\s*cards,\s*this\.findCardElements\(cards\),?\s*\);/,
    );
    expect(animate).toMatch(
      /this\.appendTransitionOverlay\([\s\S]*?const highlighted = await this\.waitForPlayback\([\s\S]*?this\.playbackPreviewActive = false;[\s\S]*?if \(!highlighted\) \{\s*return false;\s*\}\s*this\.clearTransitionOverlay\(\);/,
    );
  });

  it("removes all preview effects before creating the moving-card overlay", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    const clearPreview = animate?.indexOf(
      "this.clearTransitionOverlay();",
    ) ?? -1;
    const movingLayer = animate?.indexOf(
      'layer.className = "card-animation-layer";',
    ) ?? -1;
    expect(clearPreview).toBeGreaterThan(-1);
    expect(movingLayer).toBeGreaterThan(clearPreview);
    expect(animate?.slice(movingLayer)).toMatch(
      /wrapper\.className = "card-animation-layer-card";/,
    );
    expect(animate).not.toContain("is-move-highlight");
  });

  it("reuses the paused transition helper for its glow, destination copy, and arrow", () => {
    const paused = methodBody("renderPausedTransition");
    const overlay = methodBody("appendTransitionOverlay");

    expect(paused).toBeDefined();
    expect(paused).toMatch(
      /this\.appendTransitionOverlay\(\s*sourceState,\s*step\.cards,\s*this\.findCardElements\(step\.cards\),?\s*\);/,
    );
    expect(overlay).toBeDefined();
    expect(overlay).toContain("move-transition-source-card");
    expect(overlay).toContain('classList.add("is-transition-destination")');
    expect(overlay).toContain(
      "transitionArrowGeometry(localSource, localDestination)",
    );
    expect(overlay).toContain('class="move-transition-arrow"');
  });

  it("keeps the foundation-only suffix on the no-preview fast path", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    expect(animate).toMatch(
      /if \(highlightBeforeMove\) \{[\s\S]*?this\.appendTransitionOverlay\([\s\S]*?const highlighted = await this\.waitForPlayback\([\s\S]*?this\.clearTransitionOverlay\(\);\s*\}\s*const movingCardCodes/,
    );
  });

  it("pauses on the solution row currently highlighted during playback", () => {
    const toggle = methodBody("togglePlayback");
    const pause = methodBody("pausePlayback");

    expect(toggle).toBeDefined();
    expect(pause).toBeDefined();
    expect(toggle).toMatch(
      /if \(this\.isPlaying\) \{[\s\S]*?await this\.pausePlayback\(\);[\s\S]*?Playback paused/,
    );
    expect(pause).toMatch(
      /highlightedStep: this\.playbackHighlightStep,[\s\S]*?this\.settlePausedPlayback\(selectedPlaybackStep\);/,
    );
  });

  it("rebuilds the playback preview after a resize while highlighting", () => {
    const resize = methodBody("refreshTransitionAfterResize");

    expect(resize).toBeDefined();
    expect(resize).toMatch(
      /this\.isPlaying &&\s*this\.playbackPreviewActive &&\s*this\.playbackHighlightStep !== null[\s\S]*?this\.renderPausedTransition\(this\.playbackHighlightStep, true\);/,
    );
  });

  it("renders resize previews without overwriting canonical playback state", () => {
    const preview = methodBody("renderPausedTransition");

    expect(preview).toBeDefined();
    expect(preview).not.toContain("this.currentState =");
    expect(preview).not.toMatch(/this\.renderBoard/);
    expect(preview).toMatch(
      /playbackStateAtStep\([\s\S]*?this\.appendTransitionOverlay\(/,
    );
  });
});
