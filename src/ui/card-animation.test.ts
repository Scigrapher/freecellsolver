import { describe, expect, it } from "vitest";
import {
  ANIMATION_TIMING_BOUNDS,
  coerceAnimationTiming,
  DEFAULT_ANIMATION_TIMINGS,
  DEFAULT_HIGHLIGHT_DURATION_MS,
  movingCardGeometry,
  scaledPlaybackDuration,
} from "./card-animation";

describe("moving card overlay geometry", () => {
  it("converts viewport coordinates to document coordinates", () => {
    const geometry = movingCardGeometry(
      { left: 120, top: 240, width: 80, height: 112 },
      { left: 500, top: 360, width: 80, height: 112 },
      25,
      70,
    );

    expect(geometry).toMatchObject({
      documentLeft: 145,
      documentTop: 310,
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
      0,
      0,
    );

    expect(geometry.scaleX).toBe(0.5);
    expect(geometry.scaleY).toBe(0.5);
    expect(geometry.translateX).toBe(200);
    expect(geometry.translateY).toBe(50);
  });

  it("uses a visible one-pixel base for a collapsed source rectangle", () => {
    const geometry = movingCardGeometry(
      { left: 10, top: 20, width: 0, height: 0 },
      { left: 30, top: 50, width: 80, height: 112 },
      0,
      0,
    );

    expect(geometry.width).toBe(1);
    expect(geometry.height).toBe(1);
    expect(geometry.scaleX).toBe(80);
    expect(geometry.scaleY).toBe(112);
  });
});

describe("card animation timing", () => {
  it("holds the move highlight for one second at normal speed", () => {
    expect(DEFAULT_HIGHLIGHT_DURATION_MS).toBe(1_000);
    expect(
      scaledPlaybackDuration(DEFAULT_HIGHLIGHT_DURATION_MS, 1),
    ).toBe(1_000);
  });

  it("scales configurable highlight durations by playback speed", () => {
    expect(scaledPlaybackDuration(1_000, 0.5)).toBe(2_000);
    expect(scaledPlaybackDuration(1_000, 2)).toBe(500);
    expect(scaledPlaybackDuration(750, 1.5)).toBe(500);
    expect(scaledPlaybackDuration(1_000, 5)).toBe(200);
  });

  it("falls back to normal speed for invalid values", () => {
    expect(scaledPlaybackDuration(1_000, 0)).toBe(1_000);
    expect(scaledPlaybackDuration(1_000, Number.NaN)).toBe(1_000);
    expect(scaledPlaybackDuration(-50, 1)).toBe(0);
  });

  it("provides the requested one-times playback defaults", () => {
    expect(DEFAULT_ANIMATION_TIMINGS).toMatchObject({
      highlightMs: 1_000,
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
