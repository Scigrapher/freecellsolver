import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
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

describe("responsive board sizing", () => {
  it("fits eight tableau columns and both four-card top zones horizontally", () => {
    const board = ruleFor(styles, ".board");

    expect(board).toContain("--card-width-horizontal: min(");
    expect(board).toContain("var(--card-gap) * 7");
    expect(board).toContain("var(--top-row-gap) - var(--card-gap) * 6");
    expect(board).toContain("--card-width: clamp(");
    expect(ruleFor(styles, ".tableau-grid")).toContain(
      "grid-template-columns: repeat(8, var(--card-width))",
    );
  });

  it("sizes card height and stack spacing to fit a fifteen-card tableau", () => {
    const board = ruleFor(styles, ".board");
    const grid = ruleFor(styles, ".tableau-grid");
    const column = ruleFor(styles, ".tableau-column");
    const card = ruleFor(styles, ".tableau-card-wrap");

    expect(board).toContain("--card-width-vertical: calc(");
    expect(board).toContain("var(--tableau-min-step) * 14");
    expect(board).toContain("--board-min-height: calc(");
    expect(grid).toContain("min-height: calc(");
    expect(grid).toContain("var(--tableau-min-step) * 14");
    expect(column).toContain("--column-stack-step: clamp(");
    expect(column).toContain("var(--card-count, 1) - 1");
    expect(card).toContain(
      "top: calc(var(--card-index, 0) * var(--column-stack-step))",
    );
  });

  it("uses fixed-height container queries on the desktop workspace", () => {
    const desktop = mediaBlock("min-width: 961px");

    expect(ruleFor(desktop, ".board-frame")).toContain(
      "flex-direction: column",
    );
    expect(ruleFor(desktop, ".board")).toContain("container-type: size");
    expect(ruleFor(desktop, ".tableau-grid")).toContain("min-height: 0");
    expect(ruleFor(desktop, ".tableau-column")).toContain("min-height: 0");
  });

  it("reserves a caption row below the board instead of overlaying cards", () => {
    const frame = ruleFor(styles, ".board-frame");
    const caption = ruleFor(styles, ".move-caption");

    expect(frame).toContain("display: flex");
    expect(frame).toContain("flex-direction: column");
    expect(caption).toContain("position: relative");
    expect(caption).toContain("flex: 0 0 auto");
    expect(caption).toContain("width: 100%");
    expect(caption).not.toMatch(/(?:^|\s)(?:top|right|bottom|left)\s*:/);
    expect(caption).not.toContain("position: absolute");
  });

  it("removes fixed-width mobile overflow and uses CSS stack positions", () => {
    const mobile = mediaBlock("max-width: 720px");
    const mobileBoard = ruleFor(mobile, ".board");

    expect(mobileBoard).not.toContain("min-width: 580px");
    expect(ruleFor(mobile, ".board-frame")).not.toContain("overflow-x: auto");
    expect(app).toContain('style="--card-index:${cardIndex};--card-count:${column.length};z-index:');
    expect(app).toContain('style="--card-count:${column.length}"');
    expect(app).not.toContain("private cardStep(");
  });

  it("keeps the complete calculated board in short desktop windows", () => {
    const shortMedia = styles.slice(
      styles.indexOf("@media (min-width: 961px) and (max-height: 760px)"),
    );

    expect(shortMedia).toContain("overflow: hidden");
    expect(shortMedia).toMatch(
      /\.app-header\s*\{[^}]*padding:\s*0 2px 10px;/,
    );
    expect(shortMedia).toMatch(
      /\.toolbar-actions \.button,[\s\S]*?min-height:\s*34px;/,
    );
    expect(shortMedia).toMatch(
      /\.board\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;/,
    );
    expect(shortMedia).toMatch(
      /\.board\s*\{[^}]*container-type:\s*size;/,
    );
  });
});
