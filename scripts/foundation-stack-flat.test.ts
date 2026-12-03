import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = styles.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

describe("flat foundation stacks", () => {
  it("does not apply a rank-based vertical offset to foundation cards", () => {
    expect(app).toMatch(
      /class="foundation-card-wrap"\s+style="z-index:\$\{rank \+ 1\}"/,
    );
    expect(app).not.toMatch(/foundation-card-wrap[\s\S]{0,120}top:\$\{rank/);
  });

  it("anchors every foundation card at the same position", () => {
    const foundationCard = ruleFor(".foundation-card-wrap");
    expect(foundationCard).toContain("position: absolute;");
    expect(foundationCard).toContain("top: 0;");
    expect(foundationCard).toContain("left: 0;");
  });

  it("uses the standard card footprint without extra foundation height", () => {
    const foundationSlot = ruleFor(".foundation-slot");
    expect(foundationSlot).not.toMatch(/(?:^|\s)(?:height|aspect-ratio):/);
    expect(styles).not.toContain("--foundation-cell-extra-height");
  });

  it("retains per-rank z-order and the responsive card aspect ratio", () => {
    expect(app).toContain("z-index:${rank + 1}");
    expect(styles).toMatch(
      /\.card-slot,\s*\n\.slot-card-wrap\s*\{[\s\S]*?aspect-ratio: 5 \/ 7;/,
    );
  });
});
