import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("solution move highlight", () => {
  it("adds a visible glow around staged cards", () => {
    const glowRule = styles.match(
      /\.card-animation-layer-card\.is-move-highlight \.playing-card\s*\{([^}]*)\}/,
    );

    expect(glowRule).not.toBeNull();
    expect(glowRule?.[1]).toContain("box-shadow:");
    expect(glowRule?.[1]).toContain("filter: brightness");
  });
});
