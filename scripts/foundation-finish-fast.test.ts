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

  it("skips the highlight wait and glow entirely when requested", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    expect(animate).toMatch(
      /wrapper\.className = highlightBeforeMove\s*\? "card-animation-layer-card is-move-highlight"\s*: "card-animation-layer-card";/,
    );
    expect(animate).toMatch(
      /if \(highlightBeforeMove\) \{\s*const highlighted = await this\.waitForPlayback\([\s\S]*?if \(!highlighted \|\| this\.movingCardLayer !== layer\) \{\s*return false;\s*\}\s*\}/,
    );
    expect(animate).toMatch(
      /\}\s*for \(const \{ wrapper \} of movingCards\) \{\s*wrapper\.classList\.remove\("is-move-highlight"\);\s*\}\s*for \(const target of this\.movingCardTargets\)/,
    );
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
