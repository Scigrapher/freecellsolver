import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

describe("resize-safe playback arrows", () => {
  it("rebuilds the overlay synchronously in the ResizeObserver callback", () => {
    expect(app).toMatch(
      /private boardResizeObserver: ResizeObserver \| null = null;/,
    );
    expect(app).toMatch(
      /this\.boardResizeObserver = new ResizeObserver\(\(\) => \{\s*this\.handleTransitionResize\(\);\s*\}\);/,
    );
    expect(app).toMatch(/this\.boardResizeObserver\.observe\(this\.board\);/);
    const handleResize = app.match(
      /private handleTransitionResize\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];
    expect(handleResize).toBeDefined();
    expect(handleResize).toMatch(
      /void this\.runAction\([\s\S]*?this\.refreshTransitionAfterResize\(\)/,
    );
    expect(handleResize).not.toMatch(/requestAnimationFrame/);
    expect(handleResize).not.toMatch(/transitionResize/);
  });

  it("rebuilds paused and preview overlays from timeline state without mutation", () => {
    const refresh = app.match(
      /private refreshTransitionAfterResize\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];
    const paused = app.match(
      /private renderPausedTransition\(([\s\S]*?)\n  \}/,
    )?.[1];

    expect(refresh).toBeDefined();
    expect(refresh).not.toContain("this.currentState =");
    expect(refresh).toMatch(
      /this\.renderPausedTransition\(this\.playbackHighlightStep, true\);/,
    );
    expect(refresh).toMatch(/this\.renderPausedTransition\(this\.stepIndex\);/);
    expect(paused).toBeDefined();
    expect(paused).toMatch(/this\.clearTransitionOverlay\(\);/);
    expect(paused).toMatch(
      /playbackStateAtStep\([\s\S]*?this\.appendTransitionOverlay\(/,
    );
    expect(paused).toMatch(/this\.appendTransitionOverlay\(/);
    expect(paused).not.toMatch(/this\.renderBoard/);
    expect(paused).not.toContain("this.currentState =");
  });

  it("preserves the active highlight wait while rebuilding an overlay", () => {
    expect(app).toMatch(
      /private clearMovingCardAnimation\(cancelWait = true\): void \{\s*if \(cancelWait\) \{\s*this\.cancelPlaybackWait\(\);\s*\}/,
    );
    const paused = app.match(
      /private renderPausedTransition\(([\s\S]*?)\n  \}/,
    )?.[1];
    expect(paused).toBeDefined();
    expect(paused).not.toContain("renderBoard");
    expect(paused).not.toContain("clearMovingCardAnimation");
    expect(paused).not.toContain("cancelPlaybackWait");
  });

  it("uses the settled board size when rebuilding the SVG arrow layer", () => {
    expect(app).toContain(
      'viewBox="0 0 ${this.board.clientWidth} ${this.board.clientHeight}"',
    );
    expect(app).toMatch(
      /const boardRect = this\.board\.getBoundingClientRect\(\);[\s\S]*?const localSource = toLocalRect\(sourceBounds, originX, originY\);[\s\S]*?const localDestination = toLocalRect\([\s\S]*?originX,\s*originY,?\s*\);[\s\S]*?transitionArrowGeometry\(localSource, localDestination\)/,
    );
  });

  it("retargets live card animations to the resized destination", () => {
    const update = app.match(
      /private updateMovingCardAnimationForLayout\(\): void \{([\s\S]*?)\n  \}/,
    )?.[1];

    expect(update).toBeDefined();
    expect(update).toMatch(
      /destination\.getBoundingClientRect\(\)/,
    );
    expect(update).toMatch(
      /\(effect as KeyframeEffect\)\.setKeyframes\([\s\S]*?this\.movingCardAnimationKeyframes\([\s\S]*?entry\.sourceRect,[\s\S]*?destinationRect,/,
    );
    expect(update).toMatch(
      /if \(!destination\) \{[\s\S]*?entry\.animation\.cancel\(\);[\s\S]*?entry\.wrapper\.remove\(\);/,
    );
    expect(app).toMatch(
      /this\.movingCardAnimations = \[\];\s*this\.movingCardEntries = \[\];/,
    );
  });

  it("keeps resize overlays click-through", () => {
    expect(styles).toMatch(
      /\.card-animation-layer \*,\s*\.move-transition-layer \*\s*\{[^}]*pointer-events:\s*none;/,
    );
    expect(styles).toMatch(
      /\.move-transition-layer\s*\{[^}]*pointer-events:\s*none;/,
    );
  });
});
