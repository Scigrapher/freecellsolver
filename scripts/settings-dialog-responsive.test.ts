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

describe("phone-safe dialogs", () => {
  it("reserves safe space and uses the dynamic usable viewport for every dialog", () => {
    const dialog = ruleFor(
      styles,
      ":is(.editor-dialog, .image-import-dialog, .settings-dialog)",
    );

    expect(dialog).toContain(
      "--dialog-edge-x: max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px))",
    );
    expect(dialog).toContain(
      "--dialog-edge-y: max(16px, env(safe-area-inset-top, 0px), env(safe-area-inset-bottom, 0px))",
    );
    expect(dialog).toContain(
      "max-width: calc(100vw - var(--dialog-edge-x) - var(--dialog-edge-x))",
    );
    expect(dialog).toContain(
      "max-height: calc(100vh - var(--dialog-edge-y) - var(--dialog-edge-y))",
    );
    expect(dialog).toContain(
      "max-height: calc(100dvh - var(--dialog-edge-y) - var(--dialog-edge-y))",
    );

    for (const selector of [
      ".settings-dialog",
      ".editor-dialog",
      ".image-import-dialog",
    ]) {
      expect(ruleFor(styles, selector)).toContain(
        "calc(100vw - var(--dialog-edge-x) - var(--dialog-edge-x))",
      );
    }
    expect(index).toContain("viewport-fit=cover");
  });

  it("keeps desktop scrolling and bounds the forms with the same dialog height", () => {
    for (const selector of [
      ".settings-form",
      ".editor-form",
      ".image-import-form",
    ]) {
      const form = ruleFor(styles, selector);
      expect(form).toContain("overflow: auto");
      expect(form).toContain(
        "max-height: calc(100dvh - var(--dialog-edge-y) - var(--dialog-edge-y))",
      );
    }
  });

  it("fixes headers and actions around an internal scroll region", () => {
    const constrained = mediaBlock(
      "max-width: 720px), (max-height: 620px",
    );
    const forms = ruleFor(
      constrained,
      ":is(.editor-form, .image-import-form, .settings-form)",
    );
    const headers = ruleFor(
      constrained,
      ":is(.editor-header, .image-import-header, .settings-header)",
    );
    const scrollRegions = ruleFor(
      constrained,
      ":is(.editor-scroll, .image-import-scroll, .settings-scroll)",
    );
    const actions = ruleFor(
      constrained,
      ":is(.editor-actions, .image-import-actions, .settings-actions)",
    );

    expect(forms).toContain("display: flex");
    expect(forms).toContain("min-height: 0");
    expect(forms).toContain("overflow: hidden");
    expect(forms).toContain("flex-direction: column");
    expect(headers).toContain("flex: 0 0 auto");
    expect(scrollRegions).toContain("flex: 1 1 auto");
    expect(scrollRegions).toContain("min-height: 0");
    expect(scrollRegions).toContain("overflow-y: auto");
    expect(scrollRegions).toContain("overscroll-behavior: contain");
    expect(actions).toContain("flex: 0 0 auto");
  });

  it("wraps the editor and importer contents without moving action buttons into the scroll region", () => {
    expect(app).toMatch(
      /<div class="editor-scroll">[\s\S]*<\/div>\s*<div class="editor-actions">/,
    );
    expect(app).toMatch(
      /<div class="image-import-scroll">[\s\S]*<\/div>\s*<div class="image-import-actions">/,
    );
    expect(app).toMatch(
      /<\/fieldset>\s*<\/div>\s*<\/div>\s*<div class="settings-actions">/,
    );
  });

  it("adapts editor grids and action rows at phone widths", () => {
    const narrow = mediaBlock("max-width: 720px");

    expect(ruleFor(narrow, ".column-editor")).toContain(
      "repeat(4, minmax(52px, 1fr))",
    );
    expect(ruleFor(narrow, ".freecell-editor")).toContain(
      "repeat(2, 1fr)",
    );
    expect(ruleFor(narrow, ".editor-actions")).toContain("flex-wrap: wrap");
    expect(ruleFor(narrow, ".image-import-summary")).toContain(
      "repeat(2, minmax(0, 1fr))",
    );
    expect(ruleFor(narrow, ".image-import-actions")).toContain(
      "flex-wrap: wrap",
    );
  });

  it("adds conservative clearance around mobile browser controls", () => {
    const constrained = mediaBlock(
      "max-width: 720px), (max-height: 620px",
    );
    const short = mediaBlock("max-height: 620px");

    expect(
      ruleFor(
        constrained,
        ":is(.editor-dialog, .image-import-dialog, .settings-dialog)",
      ),
    ).toContain(
      "--dialog-edge-y: max(24px, env(safe-area-inset-top, 0px), env(safe-area-inset-bottom, 0px))",
    );
    expect(
      ruleFor(
        short,
        ":is(.editor-form, .image-import-form, .settings-form)",
      ),
    ).toContain("padding: 14px 18px");
  });
});
