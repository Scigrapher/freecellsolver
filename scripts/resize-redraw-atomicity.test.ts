import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

function methodBody(name: string): string | undefined {
  const methodStart = app.search(new RegExp(`private (?:async )?${name}\\(`));
  if (methodStart < 0) {
    return undefined;
  }
  const bodyStart = app.indexOf("{", methodStart);
  if (bodyStart < 0) {
    return undefined;
  }
  const bodyEnd = app.indexOf("\n  }", bodyStart);
  return bodyEnd >= 0 ? app.slice(bodyStart + 1, bodyEnd) : undefined;
}

describe("atomic resize redraw", () => {
  it("never rebuilds the board DOM from the resize path", () => {
    const handleResize = methodBody("handleTransitionResize");
    const refresh = methodBody("refreshTransitionAfterResize");
    const overlay = methodBody("renderPausedTransition");

    expect(handleResize).toBeDefined();
    expect(refresh).toBeDefined();
    expect(overlay).toBeDefined();
    expect(handleResize).not.toContain("renderBoard");
    expect(refresh).not.toContain("renderBoard");
    expect(overlay).not.toContain("renderBoard");
    expect(overlay).not.toContain("this.currentState =");
    expect(app.match(/this\.board\.innerHTML/g)).toHaveLength(1);
  });

  it("rebuilds the overlay in a single synchronous task with no rAF", () => {
    const handleResize = methodBody("handleTransitionResize");

    expect(handleResize).toBeDefined();
    expect(handleResize).not.toMatch(/requestAnimationFrame/);
    expect(handleResize).not.toMatch(/setTimeout/);
    expect(handleResize).not.toMatch(/queueMicrotask/);
    expect(handleResize).not.toMatch(/transitionResize/);
    expect(handleResize).toMatch(
      /void this\.runAction\([\s\S]*?this\.refreshTransitionAfterResize\(\)/,
    );
  });

  it("makes the overlay layout-driven instead of pixel-absolute", () => {
    const overlay = methodBody("appendTransitionOverlay");
    const replica = methodBody("transitionSourceReplicaMarkup");

    expect(overlay).toBeDefined();
    expect(replica).toBeDefined();
    expect(overlay).toContain("transitionSourceReplicaMarkup");
    expect(overlay).not.toMatch(/wrapper\.style|style\.left|style\.top|style\.width|style\.height/);
    expect(replica).toContain("tableau-card-wrap");
    expect(replica).toContain("tableau-grid");
    expect(replica).toContain("--card-index:");
    expect(replica).toContain("--card-count:");
    // The free-cell and foundation cells come from a pure helper whose unit
    // tests assert that every slot keeps a sized cell.
    expect(replica).toContain("transitionReplicaTopRowCells");
    expect(replica).not.toMatch(/getBoundingClientRect|clientWidth|clientHeight/);
  });

  it("keeps the replica styles layout-driven in CSS", () => {
    expect(styles).toMatch(
      /\.move-transition-layer\s*\{[^}]*display:\s*flex/,
    );
    // Gap and padding must be inherited from `.board`: recomputing them
    // resolves container units against the wrong box and misplaces the clone.
    expect(styles).toMatch(
      /\.move-transition-layer\s*\{[^}]*gap:\s*inherit/,
    );
    expect(styles).toMatch(
      /\.move-transition-layer\s*\{[^}]*padding:\s*inherit/,
    );
    const cloneRule = styles.match(
      /\.move-transition-source-card\s*\{([^}]*)\}/,
    )?.[1];
    expect(cloneRule).toBeDefined();
    expect(cloneRule).not.toMatch(/position\s*:\s*absolute/);
  });
});
