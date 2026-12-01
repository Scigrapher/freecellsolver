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
