import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function ruleFor(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

function mediaBlock(query: string): string {
  const marker = `@media (${query})`;
  const start = styles.indexOf(marker);
  if (start < 0) {
    throw new Error(`Missing media query ${marker}`);
  }

  const open = styles.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < styles.length; index += 1) {
    if (styles[index] === "{") {
      depth += 1;
    } else if (styles[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return styles.slice(open + 1, index);
      }
    }
  }
  throw new Error(`Unclosed media query ${marker}`);
}

describe("game status layout", () => {
  it("gives the status pill its own stable row beneath the toolbar buttons", () => {
    const toolbar = ruleFor(styles, ".game-toolbar");
    const actions = ruleFor(styles, ".toolbar-actions");

    expect(toolbar).toContain("--game-status-width: 42rem");
    expect(toolbar).toContain("display: grid");
    expect(toolbar).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(actions).toContain("width: 100%");
  });

  it("keeps the status pill at a stable size without shrinking, clipping, or wrapping", () => {
    const pill = ruleFor(styles, ".status-pill");
    const text = ruleFor(styles, ".status-pill .status-text");

    expect(pill).toContain("flex: 0 0 auto");
    expect(pill).toContain("width: min(var(--game-status-width), 100%)");
    expect(pill).toContain("min-height: 42px");
    expect(pill).toContain("white-space: nowrap");
    expect(pill).not.toMatch(/(?:^|\s)overflow(?:-x|-y)?\s*:\s*hidden/);
    expect(text).toContain("overflow-wrap: normal");
  });

  it("uses the full row at narrow responsive widths while keeping status text visible", () => {
    const narrow = mediaBlock("max-width: 720px");

    expect(ruleFor(narrow, ".game-toolbar")).toContain("align-items: stretch");
    expect(ruleFor(narrow, ".status-pill")).toContain("width: 100%");
    expect(ruleFor(narrow, ".status-pill .status-text")).toContain(
      "overflow-wrap: anywhere",
    );
  });
});
