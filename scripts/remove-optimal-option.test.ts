import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const parallelSolver = readFileSync(
  new URL("../src/solver/parallel.ts", import.meta.url),
  "utf8",
);
const benchmark = readFileSync(
  new URL("./benchmark.ts", import.meta.url),
  "utf8",
);

describe("browser solver settings", () => {
  it("removes the Optimal solution field and its UI-only state", () => {
    expect(app).not.toContain('id="optimal-solution"');
    expect(app).not.toContain("optimalCheckbox");
    expect(app).not.toContain("settings-optimal");
    expect(app).not.toContain("Optimal solution");
    expect(app).not.toMatch(/interface SolverSettings \{[\s\S]*?optimal:\s*boolean;/);
    expect(styles).not.toContain(".settings-optimal");
    expect(styles).not.toContain(".optimal-toggle");
  });

  it("uses the solver's default non-optimal search from the browser", () => {
    const browserSolveOptions =
      app.match(
        /this\.solver\.solve\(solveStartState\.toSnapshot\(\), \{([\s\S]*?)\n\s*onProgress:/,
      )?.[1] ?? "";
    expect(browserSolveOptions).toContain("weight: settings.weight,");
    expect(browserSolveOptions).toContain("supermoves,");
    expect(browserSolveOptions).not.toContain("optimal:");
    expect(app).not.toContain("Preparing optimal search");
    expect(app).not.toContain("Optimal search");
  });

  it("documents the weighted browser default while retaining CLI optimal mode", () => {
    expect(readme).toContain("The browser UI always uses the default weighted search.");
    expect(readme).toContain(
      "available through the benchmark CLI's `--optimal` option",
    );
    expect(parallelSolver).toContain("optimal?: boolean;");
    expect(benchmark).toContain('case "--optimal":');
  });
});
