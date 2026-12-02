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

describe("foundation finish playback", () => {
  it("passes the suffix preview decision into playback at five-times speed", () => {
    const play = methodBody("play");

    expect(play).toBeDefined();
    expect(play).toMatch(
      /const playbackSpeed = effectivePlaybackSpeed\([\s\S]*?const highlightBeforeMove = shouldHighlightPlaybackMove\([\s\S]*?foundationFinishStart,[\s\S]*?this\.stepIndex,[\s\S]*?\);[\s\S]*?this\.advanceToStep\([\s\S]*?playbackSpeed,[\s\S]*?highlightBeforeMove,?\s*\);/,
    );
  });

  it("skips the transition preview and highlight wait entirely when requested", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    expect(animate).toMatch(
      /if \(highlightBeforeMove\) \{\s*this\.playbackPreviewActive = true;[\s\S]*?this\.appendTransitionOverlay\([\s\S]*?const highlighted = await this\.waitForPlayback\([\s\S]*?this\.playbackPreviewActive = false;[\s\S]*?if \(!highlighted\) \{\s*return false;\s*\}\s*this\.clearTransitionOverlay\(\);\s*\}/,
    );
    expect(animate).toMatch(
      /wrapper\.className = "card-animation-layer-card";/,
    );
    expect(animate).not.toContain("is-move-highlight");
  });

  it("preserves cancellable waits and the selected playback speed outside the suffix", () => {
    const animate = methodBody("animateCardsToState");

    expect(app).toMatch(
      /private async advanceToStep\([\s\S]*?highlightBeforeMove = true,/,
    );
    expect(app).toMatch(
      /private async animateCardsToState\([\s\S]*?highlightBeforeMove = true,/,
    );
    expect(animate).toMatch(
      /scaledPlaybackDuration\(\s*this\.animationTimings\.highlightMs,\s*playbackSpeed,?\s*\)/,
    );
    expect(animate).toMatch(
      /scaledPlaybackDuration\(\s*this\.animationTimings\.moveMs,\s*playbackSpeed,?\s*\)/,
    );
    expect(animate).toMatch(
      /scaledPlaybackDuration\(\s*index \* this\.animationTimings\.staggerMs,\s*playbackSpeed,?\s*\)/,
    );
  });
});
