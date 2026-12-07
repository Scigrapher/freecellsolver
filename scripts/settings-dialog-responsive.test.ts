import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");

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

describe("mobile solver settings dialog", () => {
  it("reserves safe space and uses the dynamic usable viewport height", () => {
    const dialog = ruleFor(styles, ".settings-dialog");

    expect(dialog).toContain(
      "--settings-edge-x: max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px))",
    );
    expect(dialog).toContain(
      "--settings-edge-y: max(16px, env(safe-area-inset-top, 0px), env(safe-area-inset-bottom, 0px))",
    );
    expect(dialog).toContain(
      "calc(100vw - var(--settings-edge-x) - var(--settings-edge-x))",
    );
    expect(dialog).toContain(
      "max-height: calc(100vh - var(--settings-edge-y) - var(--settings-edge-y))",
    );
    expect(dialog).toContain(
      "max-height: calc(100dvh - var(--settings-edge-y) - var(--settings-edge-y))",
    );
    expect(index).toContain("viewport-fit=cover");
  });

  it("keeps desktop scrolling unchanged outside constrained viewports", () => {
    expect(ruleFor(styles, ".settings-form")).toContain("overflow: auto");
  });

  it("fixes the header and action buttons around an internal scroll area on small displays", () => {
    const constrained = mediaBlock(
      "max-width: 720px), (max-height: 620px",
    );

    expect(ruleFor(constrained, ".settings-form")).toContain("display: flex");
    expect(ruleFor(constrained, ".settings-form")).toContain("min-height: 0");
    expect(ruleFor(constrained, ".settings-form")).toContain("overflow: hidden");
    expect(ruleFor(constrained, ".settings-form")).toContain(
      "flex-direction: column",
    );
    expect(ruleFor(constrained, ".settings-header")).toContain("flex: 0 0 auto");
    expect(ruleFor(constrained, ".settings-actions")).toContain("flex: 0 0 auto");
    expect(ruleFor(constrained, ".settings-scroll")).toContain("flex: 1 1 auto");
    expect(ruleFor(constrained, ".settings-scroll")).toContain("min-height: 0");
    expect(ruleFor(constrained, ".settings-scroll")).toContain("overflow-y: auto");
    expect(ruleFor(constrained, ".settings-scroll")).toContain(
      "overscroll-behavior: contain",
    );
    expect(app).toMatch(
      /<\/fieldset>\s*<\/div>\s*<\/div>\s*<div class="settings-actions">/,
    );
  });

  it("adds conservative clearance around mobile browser controls", () => {
    const constrained = mediaBlock(
      "max-width: 720px), (max-height: 620px",
    );
    const short = mediaBlock("max-height: 620px");

    expect(ruleFor(constrained, ".settings-dialog")).toContain(
      "--settings-edge-y: max(24px, env(safe-area-inset-top, 0px), env(safe-area-inset-bottom, 0px))",
    );
    expect(ruleFor(short, ".settings-form")).toContain("padding: 14px 18px");
  });
});
