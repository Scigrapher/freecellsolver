import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("moving card destination visibility", () => {
  it("hides destinations as part of the post-move board render", () => {
    expect(app).toMatch(
      /const movingCardCodes = new Set\([\s\S]*?sourceVisuals[\s\S]*?this\.currentState = destinationState;\s*this\.renderBoard\(true, movingCardCodes\);/,
    );
    expect(app).toMatch(
      /private renderBoard\(\s*preserveMovingCardAnimation = false,\s*hiddenCardCodes: ReadonlySet<string> = new Set\(\),\s*renderState = this\.currentState,\s*preservePlaybackWait = false,?\s*\): void/,
    );
    expect(app).toMatch(
      /private cardMarkup\([\s\S]*?hidden = false,[\s\S]*?hidden \? "is-animation-target" : ""/,
    );
    expect(
      app.match(/hiddenCardCodes\.has\(cardCode\(card\)\)/g),
    ).toHaveLength(3);
    expect(app).toMatch(
      /if \(!destination\) \{[\s\S]*?\}\s*this\.movingCardTargets\.add\(destination\);[\s\S]*?const newRect = destination\.getBoundingClientRect\(\);/,
    );
    expect(app).not.toMatch(/destination\.classList\.add\("is-animation-target"\)/);
  });

  it("makes hidden destination cards transparent immediately", () => {
    expect(styles).toMatch(
      /\.playing-card\.is-animation-target\s*\{[^}]*opacity:\s*0(?:\.0*)?\s*;/,
    );
  });
});
