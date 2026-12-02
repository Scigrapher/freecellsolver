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

  it("starts and ends outside the card groups", () => {
    const geometry = transitionArrowGeometry(
      { left: 10, top: 20, width: 80, height: 112 },
      { left: 300, top: 180, width: 80, height: 112 },
      12,
    );

    expect(geometry.start.x).toBeGreaterThan(90);
    expect(geometry.start.y).toBeLessThan(180);
    expect(geometry.end.x).toBeLessThan(300);
    expect(geometry.end.y).toBeGreaterThan(76);
    expect(geometry.path).toMatch(/^M .* C .*, .*, .*$/);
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
