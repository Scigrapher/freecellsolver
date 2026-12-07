import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

function methodBody(name: string): string | undefined {
  const methodStart = app.search(new RegExp(`private (?:async )?${name}\\(`));
  if (methodStart < 0) {
    return undefined;
  }
  const bodyStart = app.indexOf("{", methodStart);
  const bodyEnd = app.indexOf("\n  }", bodyStart);
  return bodyStart >= 0 && bodyEnd >= 0
    ? app.slice(bodyStart + 1, bodyEnd)
    : undefined;
}

describe("scroll-safe playback animation positioning", () => {
  it("attaches the moving-card layer to the board after rendering the move", () => {
    const animate = methodBody("animateCardsToState");

    expect(animate).toBeDefined();
    expect(animate).not.toContain("document.body.append(layer)");
    expect(animate).toMatch(
      /this\.currentState = destinationState;\s*this\.renderBoard\(true, movingCardCodes\);\s*this\.board\.append\(layer\);/,
    );
  });

  it("positions moving cards from a board-local viewport origin", () => {
    const animate = methodBody("animateCardsToState");
    const origin = methodBody("boardAnimationOrigin");

    expect(animate).toBeDefined();
    expect(animate).not.toMatch(/window\.scroll[XY]/);
    expect(animate).toContain("wrapper.style.left = `${geometry.boardLeft}px`");
    expect(animate).toContain("wrapper.style.top = `${geometry.boardTop}px`");
    expect(origin).toBeDefined();
    expect(origin).toContain("this.board.getBoundingClientRect()");
    expect(origin).toContain("boardRect.left + this.board.clientLeft");
    expect(origin).toContain("boardRect.top + this.board.clientTop");
  });
});
