import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = styles.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

describe("inline card corner rank and suit", () => {
  it("lays out both corner symbols on one compact horizontal line", () => {
    const corner = ruleFor(".card-corner");
    expect(corner).toContain("display: flex");
    expect(corner).toContain("flex-direction: row");
    expect(corner).toContain("align-items: center");
    expect(corner).toContain("gap: clamp(");
    expect(corner).toContain("line-height: 1");
    expect(corner).toContain("white-space: nowrap");
  });

  it("keeps the corner inside the readable strip of tightly stacked cards", () => {
    expect(ruleFor(".card-corner.top-left")).toMatch(/top:\s*4%/);
    expect(ruleFor(".card-corner.top-left")).toMatch(/left:\s*6%/);
  });

  it("removes the old vertical suit spacing while preserving center-suit sizing", () => {
    expect(ruleFor(".card-suit")).toContain("margin-top: 0");
    expect(ruleFor(".card-suit")).toContain("line-height: 1");
    expect(ruleFor(".card-suit")).toContain(
      "font-size: clamp(0.5rem, calc(var(--card-width) * 0.14), 0.86rem)",
    );
    expect(ruleFor(".card-rank")).toContain(
      "font-size: clamp(0.6rem, calc(var(--card-width) * 0.18), 1.1rem)",
    );
    expect(ruleFor(".card-center")).toContain("font-size: calc(var(--card-width) * 0.43)");
  });
});
