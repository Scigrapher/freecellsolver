export interface CardAnimationRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface MovingCardGeometry {
  readonly boardLeft: number;
  readonly boardTop: number;
  readonly width: number;
  readonly height: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface BoardAnimationOrigin {
  readonly left: number;
  readonly top: number;
}

export const DEFAULT_HIGHLIGHT_DURATION_MS = 3_000;
export const DEFAULT_MOVE_DURATION_MS = 420;
export const DEFAULT_MOVE_STAGGER_MS = 45;
export const DEFAULT_MOVE_PAUSE_MS = 130;
export const FOUNDATION_FINISH_SPEED = 5;

export interface PlaybackMoveLike {
  readonly type: string;
}

export interface AnimationTimings {
  highlightMs: number;
  moveMs: number;
  staggerMs: number;
  pauseMs: number;
}

export type ConfigurableAnimationTiming =
  | "highlightMs"
  | "moveMs"
  | "pauseMs";

export interface AnimationTimingBounds {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const DEFAULT_ANIMATION_TIMINGS: Readonly<AnimationTimings> =
  Object.freeze({
    highlightMs: DEFAULT_HIGHLIGHT_DURATION_MS,
    moveMs: DEFAULT_MOVE_DURATION_MS,
    staggerMs: DEFAULT_MOVE_STAGGER_MS,
    pauseMs: DEFAULT_MOVE_PAUSE_MS,
  });

export const ANIMATION_TIMING_BOUNDS: Readonly<
  Record<ConfigurableAnimationTiming, AnimationTimingBounds>
> = Object.freeze({
  highlightMs: Object.freeze({ min: 0, max: 5_000, step: 50 }),
  moveMs: Object.freeze({ min: 50, max: 5_000, step: 10 }),
  pauseMs: Object.freeze({ min: 0, max: 5_000, step: 10 }),
});

export function coerceAnimationTiming(
  value: string | number,
  bounds: AnimationTimingBounds,
  fallbackMs: number,
): number {
  const normalize = (candidate: number): number => {
    if (!Number.isFinite(candidate)) {
      return bounds.min;
    }
    const clamped = Math.min(bounds.max, Math.max(bounds.min, candidate));
    const step = bounds.step > 0 ? bounds.step : 1;
    const stepped = bounds.min + Math.round((clamped - bounds.min) / step) * step;
    return Math.min(bounds.max, Math.max(bounds.min, stepped));
  };
  const numeric =
    typeof value === "string" && value.trim() === ""
      ? Number.NaN
      : Number(value);
  const safeFallback = normalize(fallbackMs);
  if (!Number.isFinite(numeric)) {
    return safeFallback;
  }
  return normalize(numeric);
}

export function scaledPlaybackDuration(
  durationAtOneTimes: number,
  playbackSpeed: number,
): number {
  const speed =
    Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1;
  return Math.max(0, durationAtOneTimes) / speed;
}

/**
 * Returns the first step in the timeline's foundation-only suffix, or null
 * when the timeline contains any later non-foundation move.
 */
export function foundationFinishStartIndex(
  moves: readonly PlaybackMoveLike[],
): number | null {
  let index = moves.length;
  while (
    index > 0 &&
    (moves[index - 1].type === "tableau-to-foundation" ||
      moves[index - 1].type === "freecell-to-foundation")
  ) {
    index -= 1;
  }
  return index < moves.length ? index : null;
}

/**
 * During playback, the foundation-only ending runs at at least 5x while every
 * other step retains the selected speed.
 */
export function effectivePlaybackSpeed(
  selectedPlaybackSpeed: number,
  foundationFinishStart: number | null,
  stepIndex: number,
): number {
  const selected =
    Number.isFinite(selectedPlaybackSpeed) && selectedPlaybackSpeed > 0
      ? selectedPlaybackSpeed
      : 1;
  return foundationFinishStart !== null && stepIndex >= foundationFinishStart
    ? Math.max(FOUNDATION_FINISH_SPEED, selected)
    : selected;
}

/**
 * Foundation finish moves start moving immediately at the accelerated speed.
 * Moves before that suffix retain the normal source-card preview.
 */
export function shouldHighlightPlaybackMove(
  foundationFinishStart: number | null,
  stepIndex: number,
): boolean {
  return foundationFinishStart === null || stepIndex < foundationFinishStart;
}

/**
 * Converts viewport-anchored card rectangles into the board's local coordinate
 * space so the moving-card overlay follows the board when the page scrolls.
 */
export function movingCardGeometry(
  source: CardAnimationRect,
  destination: CardAnimationRect,
  boardOrigin: BoardAnimationOrigin,
): MovingCardGeometry {
  const width = Math.max(1, source.width);
  const height = Math.max(1, source.height);
  const sourceLeft = source.left - boardOrigin.left;
  const sourceTop = source.top - boardOrigin.top;
  const destinationLeft = destination.left - boardOrigin.left;
  const destinationTop = destination.top - boardOrigin.top;

  return {
    boardLeft: sourceLeft,
    boardTop: sourceTop,
    width,
    height,
    translateX: destinationLeft - sourceLeft,
    translateY: destinationTop - sourceTop,
    scaleX: Math.max(1, destination.width) / width,
    scaleY: Math.max(1, destination.height) / height,
  };
}
