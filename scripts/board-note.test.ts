import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(
  new URL("../src/ui/app.ts", import.meta.url),
  "utf8",
);
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("board note", () => {
  it("removes the column ordering note while preserving the stack-badge explanation", () => {
    expect(appSource).not.toContain("Columns are shown bottom → top.");
    expect(appSource).toContain(
      "<span><strong>Stack badge</strong> marks a movable alternating run.</span>",
    );
  });

  it("preserves the board-note layout styles", () => {
    expect(styles).toMatch(/(?:^|\n)\s*\.board-note\s*\{/);
  });
});
