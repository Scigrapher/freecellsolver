import { describe, expect, it } from "vitest";
import {
  ANIMATION_TIMING_BOUNDS,
  coerceAnimationTiming,
  DEFAULT_ANIMATION_TIMINGS,
  DEFAULT_HIGHLIGHT_DURATION_MS,
  effectivePlaybackSpeed,
  FOUNDATION_FINISH_SPEED,
  foundationFinishStartIndex,
  movingCardGeometry,
  scaledPlaybackDuration,
  shouldHighlightPlaybackMove,
} from "./card-animation";

describe("moving card overlay geometry", () => {
  it("anchors moving cards to the board regardless of page scroll", () => {
    const boardOrigin = { left: 100, top: 200 };
    const source = { left: 120, top: 240, width: 80, height: 112 };
    const destination = { left: 500, top: 360, width: 80, height: 112 };
    const scrollX = 25;
    const scrollY = 70;

    const unscrolled = movingCardGeometry(source, destination, boardOrigin);
    const scrolled = movingCardGeometry(
      {
        ...source,
        left: source.left + scrollX,
        top: source.top + scrollY,
      },
      {
        ...destination,
        left: destination.left + scrollX,
        top: destination.top + scrollY,
      },
      {
        left: boardOrigin.left + scrollX,
        top: boardOrigin.top + scrollY,
      },
    );

    expect(scrolled).toEqual(unscrolled);
    expect(unscrolled).toMatchObject({
      boardLeft: 20,
      boardTop: 40,
      translateX: 380,
      translateY: 120,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it("scales the moving card to its destination geometry", () => {
    const geometry = movingCardGeometry(
      { left: 10, top: 20, width: 100, height: 140 },
      { left: 210, top: 70, width: 50, height: 70 },
      { left: 0, top: 0 },
    );

    expect(geometry.scaleX).toBe(0.5);
    expect(geometry.scaleY).toBe(0.5);
    expect(geometry.translateX).toBe(200);
    expect(geometry.translateY).toBe(50);
  });

  it("recomputes the destination transform after a responsive resize", () => {
    const source = { left: 40, top: 80, width: 80, height: 112 };
    const before = movingCardGeometry(
      source,
      { left: 400, top: 160, width: 80, height: 112 },
      { left: 0, top: 0 },
    );
    const after = movingCardGeometry(
      source,
      { left: 280, top: 120, width: 60, height: 84 },
      { left: 0, top: 0 },
    );

    expect(before.translateX).toBe(360);
    expect(before.translateY).toBe(80);
    expect(after.translateX).toBe(240);
    expect(after.translateY).toBe(40);
    expect(after.scaleX).toBe(0.75);
    expect(after.scaleY).toBe(0.75);
  });

  it("uses a visible one-pixel base for a collapsed source rectangle", () => {
    const geometry = movingCardGeometry(
      { left: 10, top: 20, width: 0, height: 0 },
      { left: 30, top: 50, width: 80, height: 112 },
      { left: 0, top: 0 },
    );

    expect(geometry.width).toBe(1);
    expect(geometry.height).toBe(1);
    expect(geometry.scaleX).toBe(80);
    expect(geometry.scaleY).toBe(112);
  });
});

describe("card animation timing", () => {
  it("holds the move highlight for three seconds at normal speed", () => {
    expect(DEFAULT_HIGHLIGHT_DURATION_MS).toBe(3_000);
    expect(
      scaledPlaybackDuration(DEFAULT_HIGHLIGHT_DURATION_MS, 1),
    ).toBe(3_000);
  });

  it("scales configurable highlight durations by playback speed", () => {
    expect(scaledPlaybackDuration(3_000, 0.5)).toBe(6_000);
    expect(scaledPlaybackDuration(3_000, 2)).toBe(1_500);
    expect(scaledPlaybackDuration(750, 1.5)).toBe(500);
    expect(scaledPlaybackDuration(3_000, 5)).toBe(600);
  });

  it("falls back to normal speed for invalid values", () => {
    expect(scaledPlaybackDuration(1_000, 0)).toBe(1_000);
    expect(scaledPlaybackDuration(1_000, Number.NaN)).toBe(1_000);
    expect(scaledPlaybackDuration(-50, 1)).toBe(0);
  });

  it("provides the requested one-times playback defaults", () => {
    expect(DEFAULT_ANIMATION_TIMINGS).toMatchObject({
      highlightMs: 3_000,
      moveMs: 420,
      pauseMs: 130,
    });
  });

  it("clamps numeric settings to their supported bounds", () => {
    expect(
      coerceAnimationTiming(
        -100,
        ANIMATION_TIMING_BOUNDS.highlightMs,
        DEFAULT_ANIMATION_TIMINGS.highlightMs,
      ),
    ).toBe(0);
    expect(
      coerceAnimationTiming(
        9_999,
        ANIMATION_TIMING_BOUNDS.moveMs,
        DEFAULT_ANIMATION_TIMINGS.moveMs,
      ),
    ).toBe(5_000);
    expect(
      coerceAnimationTiming(
        321.7,
        ANIMATION_TIMING_BOUNDS.pauseMs,
        DEFAULT_ANIMATION_TIMINGS.pauseMs,
      ),
    ).toBe(320);
    expect(
      coerceAnimationTiming(
        426,
        ANIMATION_TIMING_BOUNDS.moveMs,
        DEFAULT_ANIMATION_TIMINGS.moveMs,
      ),
    ).toBe(430);
  });

  it("uses a bounded default for blank and invalid numeric settings", () => {
    expect(
      coerceAnimationTiming(
        "",
        ANIMATION_TIMING_BOUNDS.pauseMs,
        DEFAULT_ANIMATION_TIMINGS.pauseMs,
      ),
    ).toBe(DEFAULT_ANIMATION_TIMINGS.pauseMs);
    expect(
      coerceAnimationTiming(
        "not-a-number",
        ANIMATION_TIMING_BOUNDS.moveMs,
        DEFAULT_ANIMATION_TIMINGS.moveMs,
      ),
    ).toBe(DEFAULT_ANIMATION_TIMINGS.moveMs);
    expect(
      coerceAnimationTiming(
        Number.POSITIVE_INFINITY,
        ANIMATION_TIMING_BOUNDS.highlightMs,
        -50,
      ),
    ).toBe(0);
  });
});

describe("foundation-only playback ending", () => {
  it("finds the suffix where every remaining move sends a card to a foundation", () => {
    const moves = [
      { type: "tableau-to-tableau" },
      { type: "tableau-to-freecell" },
      { type: "freecell-to-foundation" },
      { type: "tableau-to-foundation" },
      { type: "freecell-to-foundation" },
    ];

    expect(foundationFinishStartIndex(moves)).toBe(2);
  });

  it("returns null when any move after the foundation run is not a foundation move", () => {
    const moves = [
      { type: "tableau-to-foundation" },
      { type: "freecell-to-foundation" },
      { type: "freecell-to-tableau" },
    ];

    expect(foundationFinishStartIndex(moves)).toBeNull();
    expect(foundationFinishStartIndex([])).toBeNull();
  });

  it("uses at least five-times speed only for the foundation suffix", () => {
    expect(effectivePlaybackSpeed(1, 3, 2)).toBe(1);
    expect(effectivePlaybackSpeed(1, 3, 3)).toBe(FOUNDATION_FINISH_SPEED);
    expect(effectivePlaybackSpeed(0.5, 3, 4)).toBe(FOUNDATION_FINISH_SPEED);
    expect(effectivePlaybackSpeed(5, 3, 4)).toBe(5);
    expect(effectivePlaybackSpeed(6, 3, 4)).toBe(6);
    expect(effectivePlaybackSpeed(1, null, 4)).toBe(1);
  });

  it("applies five-times speed to every animation timing component", () => {
    const playbackSpeed = effectivePlaybackSpeed(1, 0, 0);
    const timings = {
      highlightMs: 3_000,
      moveMs: 420,
      staggerMs: 45,
      pauseMs: 130,
    };

    expect(
      scaledPlaybackDuration(timings.highlightMs, playbackSpeed),
    ).toBe(600);
    expect(scaledPlaybackDuration(timings.moveMs, playbackSpeed)).toBe(84);
    expect(scaledPlaybackDuration(timings.staggerMs, playbackSpeed)).toBe(9);
    expect(scaledPlaybackDuration(timings.pauseMs, playbackSpeed)).toBe(26);
  });

  it("skips the source preview only during the foundation suffix", () => {
    expect(shouldHighlightPlaybackMove(3, 2)).toBe(true);
    expect(shouldHighlightPlaybackMove(3, 3)).toBe(false);
    expect(shouldHighlightPlaybackMove(3, 4)).toBe(false);
    expect(shouldHighlightPlaybackMove(null, 4)).toBe(true);
  });
});
