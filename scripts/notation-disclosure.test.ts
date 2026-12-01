import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("standard notation disclosure", () => {
  it("starts collapsed with an accessible disclosure control and a separate Copy button", () => {
    expect(app).toContain('id="toggle-notation"');
    expect(app).toContain('aria-expanded="false"');
    expect(app).toContain('aria-controls="standard-notation-content"');
    expect(app).toMatch(
      /<div class="standard-notation-content" id="standard-notation-content" hidden>/,
    );
    expect(app).toMatch(
      /<button class="button button-quiet notation-copy" id="copy-notation"/,
    );
  });

  it("updates expanded and hidden state and resets it for each solution", () => {
    expect(app).toMatch(
      /setAttribute\("aria-expanded", String\(expanded\)\)/,
    );
    expect(app).toMatch(/this\.notationContent\.hidden = !expanded/);
    expect(app).toMatch(
      /private renderSolutionHeader[\s\S]*?this\.setNotationExpanded\(false\)/,
    );
    expect(app).toMatch(
      /private clearSolution[\s\S]*?this\.setNotationExpanded\(false\)/,
    );
  });

  it("hides collapsed content and shows a visible expansion indicator", () => {
    expect(styles).toMatch(
      /\.standard-notation-content\[hidden\]\s*\{[^}]*display:\s*none/,
    );
    expect(styles).toMatch(
      /\.notation-toggle\[aria-expanded="true"\]\s+\.notation-toggle-icon\s*\{[^}]*transform:/,
    );
  });
});
