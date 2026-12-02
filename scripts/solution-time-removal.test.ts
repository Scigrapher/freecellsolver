import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(
  new URL("../src/ui/app.ts", import.meta.url),
  "utf8",
);
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("solution header", () => {
  it("does not render or populate a solution-time element", () => {
    expect(appSource).not.toContain('class="solution-time"');
    expect(appSource).not.toContain('id="solution-time"');
    expect(appSource).not.toContain("#solution-time");
  });

  it("keeps solver statistics and status timing", () => {
    expect(appSource).toContain('data-stat="workers"');
    expect(appSource).toContain("formatDuration(result.stats.elapsedMs)");
  });

  it("removes the CSS used only by the solution-time element", () => {
    expect(styles).not.toMatch(/(?:^|\n)\s*\.solution-time\s*\{/);
  });
});
