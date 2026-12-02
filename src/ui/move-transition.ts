import type { CardAnimationRect } from "./card-animation";

export interface TransitionPoint {
  readonly x: number;
  readonly y: number;
}

export interface TransitionArrowGeometry {
  readonly path: string;
  readonly start: TransitionPoint;
  readonly end: TransitionPoint;
  readonly control: TransitionPoint;
}

export function unionCardRects(
  rects: readonly CardAnimationRect[],
): CardAnimationRect | null {
  if (rects.length === 0) {
    return null;
  }

  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.left + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height));

  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Produces an upward quadratic connector from the center of the moving cards
 * to the center of their destination. The control point is raised above the
 * straight chord so the rendered curve itself never dips below that chord.
 */
export function transitionArrowGeometry(
  source: CardAnimationRect,
  destination: CardAnimationRect,
): TransitionArrowGeometry {
  const start = rectCenter(source);
  const end = rectCenter(destination);
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const lift = distance < 1
    ? 48
    : Math.min(48, Math.max(18, distance * 0.18));
  const control = {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2 - lift,
  };

  return {
    path:
      `M ${format(start.x)} ${format(start.y)} ` +
      `Q ${format(control.x)} ${format(control.y)} ` +
      `${format(end.x)} ${format(end.y)}`,
    start,
    end,
    control,
  };
}

function rectCenter(rect: CardAnimationRect): TransitionPoint {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function format(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}
