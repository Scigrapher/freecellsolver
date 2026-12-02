import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("solution move highlight", () => {
  it("adds the preview glow around the source cards", () => {
    const glowRule = styles.match(
      /\.move-transition-source-card \.playing-card\s*\{([^}]*)\}/,
    );

    expect(glowRule).not.toBeNull();
    expect(glowRule?.[1]).toContain("box-shadow:");
    expect(glowRule?.[1]).toContain("filter: brightness");
  });

  it("does not use a competing glow on the moving-card layer", () => {
    expect(styles).not.toContain(
      ".card-animation-layer-card.is-move-highlight",
    );
  });
});
