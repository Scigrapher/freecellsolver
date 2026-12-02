import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("foundation stack badges", () => {
  it("does not render a stack-count badge on the main-board foundations", () => {
    expect(app).not.toMatch(/class="foundation-count"/);
    expect(styles).not.toMatch(/(?:^|\n)\.foundation-count\s*\{/);
  });

  it("renders foundation cards without a run badge", () => {
    expect(app).toMatch(
      /class="foundation-card-wrap"[\s\S]*?this\.cardMarkup\(\s*card,\s*"foundation-card",\s*"",\s*hiddenCardCodes\.has\(cardCode\(card\)\),\s*\)/,
    );
  });

  it("keeps run badges on movable tableau stacks", () => {
    expect(app).toMatch(
      /const badge = top && run > 1 \? `<span class="run-badge">×\$\{run\}<\/span>` : "";/,
    );
    expect(app).toMatch(
      /this\.cardMarkup\(\s*card,\s*`tableau-card \$\{top \? "is-top" : ""\}`,\s*badge,\s*hiddenCardCodes\.has\(cardCode\(card\)\),\s*\)/,
    );
    expect(styles).toMatch(/(?:^|\n)\.run-badge\s*\{/);
  });
});
