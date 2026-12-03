import { describe, expect, it } from "vitest";
import { transitionArrowGeometry, unionCardRects } from "./move-transition";

describe("paused move transition geometry", () => {
  it("unions every card in a multi-card move", () => {
    expect(
      unionCardRects([
        { left: 20, top: 40, width: 80, height: 112 },
        { left: 20, top: 60, width: 80, height: 112 },
        { left: 20, top: 80, width: 80, height: 112 },
      ]),
    ).toEqual({
      left: 20,
      top: 40,
      width: 80,
      height: 152,
    });
  });

  it("starts and ends at the centers of the card groups", () => {
    const geometry = transitionArrowGeometry(
      { left: 10, top: 20, width: 80, height: 112 },
      { left: 300, top: 180, width: 80, height: 112 },
    );

    expect(geometry.start).toEqual({ x: 50, y: 76 });
    expect(geometry.end).toEqual({ x: 340, y: 236 });
    expect(geometry.path).toBe("M 50.00 76.00 Q 195.00 108.00 340.00 236.00");
  });

  it("recenters endpoints after a responsive layout resize", () => {
    const before = transitionArrowGeometry(
      { left: 20, top: 30, width: 80, height: 112 },
      { left: 320, top: 200, width: 80, height: 112 },
    );
    const after = transitionArrowGeometry(
      { left: 30, top: 45, width: 60, height: 84 },
      { left: 240, top: 150, width: 60, height: 84 },
    );

    expect(before.start).toEqual({ x: 60, y: 86 });
    expect(before.end).toEqual({ x: 360, y: 256 });
    expect(after.start).toEqual({ x: 60, y: 87 });
    expect(after.end).toEqual({ x: 270, y: 192 });
    expect(after.path).toBe("M 60.00 87.00 Q 165.00 97.24 270.00 192.00");
  });

  it("uses one uniform curved centerline for both shaft strokes", () => {
    const geometry = transitionArrowGeometry(
      { left: 10, top: 20, width: 80, height: 112 },
      { left: 300, top: 180, width: 80, height: 112 },
    );

    expect(geometry.path).toBe("M 50.00 76.00 Q 195.00 108.00 340.00 236.00");
    expect(geometry.start).toEqual({ x: 50, y: 76 });
    expect(geometry.end).toEqual({ x: 340, y: 236 });
  });

  it("keeps the curve midpoint above the straight chord", () => {
    const destinations = [
      { left: 300, top: 180, width: 80, height: 112 },
      { left: -180, top: -120, width: 80, height: 112 },
      { left: 300, top: -20, width: 80, height: 112 },
    ];

    for (const destination of destinations) {
      const geometry = transitionArrowGeometry(
        { left: 10, top: 20, width: 80, height: 112 },
        destination,
      );
      const chordMidpointY = (geometry.start.y + geometry.end.y) / 2;
      const curveMidpointY =
        geometry.start.y * 0.25 +
        geometry.control.y * 0.5 +
        geometry.end.y * 0.25;

      expect(geometry.control.y).toBeLessThanOrEqual(chordMidpointY);
      expect(curveMidpointY).toBeLessThanOrEqual(chordMidpointY);
    }
  });

  it("returns a finite curved path when source and destination overlap", () => {
    const geometry = transitionArrowGeometry(
      { left: 40, top: 50, width: 80, height: 112 },
      { left: 40, top: 50, width: 80, height: 112 },
    );

    expect(geometry.path).not.toContain("NaN");
    expect(geometry.path).not.toContain("Infinity");
    expect(Number.isFinite(geometry.start.x)).toBe(true);
    expect(Number.isFinite(geometry.end.y)).toBe(true);
  });
});
