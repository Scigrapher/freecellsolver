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

describe("empty tableau column styles", () => {
  it("keeps the empty background inside a single card footprint", () => {
    expect(ruleFor(".tableau-column")).not.toMatch(/(?:border|background)\s*:/);
    expect(ruleFor(".tableau-column.is-empty").trim()).toBe("background: none;");

    const placeholder = ruleFor(".tableau-column.is-empty::before");
    expect(placeholder).toContain("width: 100%");
    expect(placeholder).toContain("aspect-ratio: 5 / 7");
    expect(placeholder).toContain("border: 1px dashed");
    expect(placeholder).toContain("background:");
    expect(placeholder).toContain("box-shadow:");
  });

  it("preserves the responsive full-column layout and hit area", () => {
    const column = ruleFor(".tableau-column");

    expect(column).toContain("height: 100%");
    expect(column).toContain("min-height: calc(");
    expect(column).toContain("--column-stack-step: clamp(");
    expect(styles).not.toContain("min-height: 420px");
    expect(styles).not.toContain("min-height: 380px");
    expect(styles).not.toContain("min-height: 300px");
  });
});
