import type { CardAnimationRect } from "./card-animation";

export interface TransitionPoint {
  readonly x: number;
  readonly y: number;
}

export interface TransitionArrowGeometry {
  readonly path: string;
  readonly shaftPath: string;
  readonly shaftWidths: {
    readonly start: number;
    readonly middle: number;
    readonly end: number;
  };
  readonly start: TransitionPoint;
  readonly end: TransitionPoint;
  readonly control: TransitionPoint;
}

const SHAFT_START_WIDTH = 16;
const SHAFT_MIDDLE_BULGE = 22;
const SHAFT_END_WIDTH = 8;
const SHAFT_SAMPLE_COUNT = 18;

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
  const shaftWidths = {
    start: SHAFT_START_WIDTH,
    middle:
      SHAFT_START_WIDTH +
      (SHAFT_END_WIDTH - SHAFT_START_WIDTH) / 2 +
      SHAFT_MIDDLE_BULGE,
    end: SHAFT_END_WIDTH,
  };

  return {
    path:
      `M ${format(start.x)} ${format(start.y)} ` +
      `Q ${format(control.x)} ${format(control.y)} ` +
      `${format(end.x)} ${format(end.y)}`,
    shaftPath: transitionShaftPath(start, control, end),
    shaftWidths,
    start,
    end,
    control,
  };
}

/**
 * Builds a closed ribbon around the quadratic centerline. Its width grows
 * toward the middle to create a raised, foreshortened look, then narrows under
 * the arrowhead. A short cubic cap rounds the source end without forming a
 * separate circle or dot.
 */
function transitionShaftPath(
  start: TransitionPoint,
  control: TransitionPoint,
  end: TransitionPoint,
): string {
  const samples = Array.from({ length: SHAFT_SAMPLE_COUNT + 1 }, (_, index) => {
    const t = index / SHAFT_SAMPLE_COUNT;
    const point = quadraticPoint(start, control, end, t);
    const tangent = quadraticTangent(start, control, end, t);
    const normal = pointNormal(tangent);
    const width = shaftWidthAt(t);
    const halfWidth = width / 2;

    return {
      left: {
        x: point.x + normal.x * halfWidth,
        y: point.y + normal.y * halfWidth,
      },
      right: {
        x: point.x - normal.x * halfWidth,
        y: point.y - normal.y * halfWidth,
      },
    };
  });

  const first = samples[0];
  const last = samples[samples.length - 1];
  const startTangent = quadraticTangent(start, control, end, 0);
  const startTangentLength = Math.hypot(startTangent.x, startTangent.y) || 1;
  const backward = {
    x: -startTangent.x / startTangentLength,
    y: -startTangent.y / startTangentLength,
  };
  const capDepth = SHAFT_START_WIDTH / 2;
  const rightCapControl = pointOffset(first.right, backward, capDepth);
  const leftCapControl = pointOffset(first.left, backward, capDepth);

  const leftEdge = samples
    .slice(1)
    .map(({ left }) => `L ${formatPoint(left)}`)
    .join(" ");
  const rightEdge = samples
    .slice(0, -1)
    .reverse()
    .map(({ right }) => `L ${formatPoint(right)}`)
    .join(" ");

  return (
    `M ${formatPoint(first.left)} ${leftEdge} ` +
    `L ${formatPoint(last.right)} ${rightEdge} ` +
    `C ${formatPoint(rightCapControl)} ` +
    `${formatPoint(leftCapControl)} ${formatPoint(first.left)} Z`
  );
}

function quadraticPoint(
  start: TransitionPoint,
  control: TransitionPoint,
  end: TransitionPoint,
  t: number,
): TransitionPoint {
  const inverse = 1 - t;

  return {
    x:
      inverse * inverse * start.x +
      2 * inverse * t * control.x +
      t * t * end.x,
    y:
      inverse * inverse * start.y +
      2 * inverse * t * control.y +
      t * t * end.y,
  };
}

function quadraticTangent(
  start: TransitionPoint,
  control: TransitionPoint,
  end: TransitionPoint,
  t: number,
): TransitionPoint {
  return {
    x: 2 * (1 - t) * (control.x - start.x) + 2 * t * (end.x - control.x),
    y: 2 * (1 - t) * (control.y - start.y) + 2 * t * (end.y - control.y),
  };
}

function pointNormal(tangent: TransitionPoint): TransitionPoint {
  const length = Math.hypot(tangent.x, tangent.y) || 1;

  return {
    x: -tangent.y / length,
    y: tangent.x / length,
  };
}

function shaftWidthAt(t: number): number {
  const taper =
    SHAFT_START_WIDTH + (SHAFT_END_WIDTH - SHAFT_START_WIDTH) * t;
  const bulge = SHAFT_MIDDLE_BULGE * Math.sin(Math.PI * t);

  return taper + bulge;
}

function pointOffset(
  point: TransitionPoint,
  direction: TransitionPoint,
  distance: number,
): TransitionPoint {
  return {
    x: point.x + direction.x * distance,
    y: point.y + direction.y * distance,
  };
}

function formatPoint(point: TransitionPoint): string {
  return `${format(point.x)} ${format(point.y)}`;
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
