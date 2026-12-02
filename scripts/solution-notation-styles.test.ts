import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("linked solution highlighting styles", () => {
  it("makes linked notation tokens and list rows visually distinct", () => {
    expect(styles).toMatch(
      /\.notation-move\.is-linked-highlight\s*\{[^}]*background:/,
    );
    expect(styles).toMatch(
      /\.step-item\.is-linked-highlight > button\s*\{[^}]*box-shadow:/,
    );
  });

  it("shows a visible keyboard focus treatment for notation tokens", () => {
    expect(styles).toMatch(
      /\.notation-move:focus-visible\s*\{[^}]*outline:/,
    );
  });

  it("keeps notation highlight bounds inside the scroll container", () => {
    const notationRule = styles.match(
      /\.standard-notation pre\s*\{([^}]*)\}/,
    )?.[1];

    expect(notationRule).toBeDefined();
    expect(notationRule).toMatch(/padding:\s*4px\s+10px/);
    expect(notationRule).toMatch(/overflow-x:\s*hidden/);
    expect(notationRule).toMatch(/overflow-y:\s*auto/);
  });
});
