export interface CardAnimationRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface MovingCardGeometry {
  readonly documentLeft: number;
  readonly documentTop: number;
  readonly width: number;
  readonly height: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export const DEFAULT_HIGHLIGHT_DURATION_MS = 1_000;
export const DEFAULT_MOVE_DURATION_MS = 420;
export const DEFAULT_MOVE_STAGGER_MS = 45;
export const DEFAULT_MOVE_PAUSE_MS = 130;

export function scaledPlaybackDuration(
  durationAtOneTimes: number,
  playbackSpeed: number,
): number {
  const speed =
    Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1;
  return Math.max(0, durationAtOneTimes) / speed;
}

export function movingCardGeometry(
  source: CardAnimationRect,
  destination: CardAnimationRect,
  scrollX: number,
  scrollY: number,
): MovingCardGeometry {
  const width = Math.max(1, source.width);
  const height = Math.max(1, source.height);

  return {
    documentLeft: source.left + scrollX,
    documentTop: source.top + scrollY,
    width,
    height,
    translateX: destination.left - source.left,
    translateY: destination.top - source.top,
    scaleX: Math.max(1, destination.width) / width,
    scaleY: Math.max(1, destination.height) / height,
  };
}
