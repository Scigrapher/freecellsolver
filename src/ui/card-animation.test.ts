import { describe, expect, it } from "vitest";
import { movingCardGeometry } from "./card-animation";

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
