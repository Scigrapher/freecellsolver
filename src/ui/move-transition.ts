import type { CardAnimationRect } from "./card-animation";

export interface TransitionPoint {
  readonly x: number;
  readonly y: number;
}

export interface TransitionArrowGeometry {
  readonly path: string;
  readonly start: TransitionPoint;
  readonly end: TransitionPoint;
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
 * Produces a restrained curved connector between the outside edges of the
 * source and destination card groups. Anchoring to the group edges keeps the
 * arrowhead readable instead of burying it under the destination cards.
 */
export function transitionArrowGeometry(
  source: CardAnimationRect,
  destination: CardAnimationRect,
  gap = 10,
): TransitionArrowGeometry {
  const sourceCenter = rectCenter(source);
  const destinationCenter = rectCenter(destination);
  let dx = destinationCenter.x - sourceCenter.x;
  let dy = destinationCenter.y - sourceCenter.y;
  let distance = Math.hypot(dx, dy);

  if (distance < 1) {
    dx = 0;
    dy = 1;
    distance = Math.max(48, Math.min(source.height, destination.height) * 0.55);
  }

  const ux = dx / distance;
  const uy = dy / distance;
  const safeGap = Math.max(0, gap);
  const sourceEdge = rectBoundaryPoint(source, ux, uy);
  const destinationEdge = rectBoundaryPoint(destination, -ux, -uy);

  let start = {
    x: sourceEdge.x + ux * safeGap,
    y: sourceEdge.y + uy * safeGap,
  };
  let end = {
    x: destinationEdge.x - ux * safeGap,
    y: destinationEdge.y - uy * safeGap,
  };

  const availableDistance =
    (end.x - start.x) * ux + (end.y - start.y) * uy;
  if (availableDistance < safeGap * 2) {
    start = {
      x: sourceCenter.x + ux * safeGap,
      y: sourceCenter.y + uy * safeGap,
    };
    end = {
      x: destinationCenter.x - ux * safeGap,
      y: destinationCenter.y - uy * safeGap,
    };
  }

  const arrowDistance = Math.max(
    1,
    Math.hypot(end.x - start.x, end.y - start.y),
  );
  const bend = Math.min(52, Math.max(14, arrowDistance * 0.18));
  const nx = -uy;
  const ny = ux;
  const controlOne = {
    x: start.x + (end.x - start.x) * 0.32 + nx * bend,
    y: start.y + (end.y - start.y) * 0.32 + ny * bend,
  };
  const controlTwo = {
    x: start.x + (end.x - start.x) * 0.68 + nx * bend,
    y: start.y + (end.y - start.y) * 0.68 + ny * bend,
  };

  return {
    path:
      `M ${format(start.x)} ${format(start.y)} ` +
      `C ${format(controlOne.x)} ${format(controlOne.y)}, ` +
      `${format(controlTwo.x)} ${format(controlTwo.y)}, ` +
      `${format(end.x)} ${format(end.y)}`,
    start,
    end,
  };
}

function rectCenter(rect: CardAnimationRect): TransitionPoint {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function rectBoundaryPoint(
  rect: CardAnimationRect,
  ux: number,
  uy: number,
): TransitionPoint {
  const halfWidth = Math.max(1, rect.width) / 2;
  const halfHeight = Math.max(1, rect.height) / 2;
  const scaleX = Math.abs(ux) > 0.0001 ? halfWidth / Math.abs(ux) : Infinity;
  const scaleY = Math.abs(uy) > 0.0001 ? halfHeight / Math.abs(uy) : Infinity;
  const distance = Math.min(scaleX, scaleY);
  const center = rectCenter(rect);

  return {
    x: center.x + ux * distance,
    y: center.y + uy * distance,
  };
}

function format(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}
