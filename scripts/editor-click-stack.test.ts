import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const editor = readFileSync(
  new URL("../src/ui/position-editor.ts", import.meta.url),
  "utf8",
);
const css = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

describe("position editor click-to-stack workflow", () => {
  it("selects tableau columns and stacks clicked cards on their tops", () => {
    expect(editor).toContain("export function moveEditorCardToColumnTop(");
    expect(editor).toContain("return moveEditorCard(position, source, {");
    expect(app).toContain("moveEditorCardToColumnTop");
    expect(app).toContain(
      'this.editorDialog.addEventListener("click", (event) =>',
    );
    expect(app).toMatch(
      /private handleEditorClick\(event: MouseEvent\): void[\s\S]*?target\.closest<HTMLElement>\(\s*["']\[data-editor-zone="column"\]["']/,
    );
    expect(app).toMatch(
      /this\.editorState = moveEditorCardToColumnTop\(\s*this\.editorState,\s*source,\s*this\.editorSelectedColumn,/,
    );
    expect(app).toMatch(
      /private selectEditorColumn\(columnIndex: number\): void[\s\S]*?this\.editorSelectedColumn = columnIndex;[\s\S]*?this\.renderEditor\(\)/,
    );
  });

  it("shows a persistent selected target and clear instructions", () => {
    expect(app).toMatch(
      /click a tableau column to choose a stacking target, then click any\s+card to move it to the top/i,
    );
    expect(app).toContain('id="editor-click-help"');
    expect(app).toMatch(
      /this\.editorSelectedColumn === columnIndex \? "is-click-target" : ""/,
    );
    expect(app).toContain('class="editor-target-badge">Stack target');
    expect(app).toContain("is the stacking target. Click any card to add it");
    expect(ruleFor(".editor-column-zone.is-click-target")).toContain(
      "border-style: solid",
    );
    expect(ruleFor(".editor-target-badge")).toContain("pointer-events: none");
  });

  it("suppresses click-to-stack after an HTML drag operation", () => {
    expect(app).toContain(
      "this.editorDragSuppressClickUntil = Number.POSITIVE_INFINITY;",
    );
    expect(app).toContain(
      "this.editorDragSuppressClickUntil = performance.now() + 250;",
    );
    expect(app).toMatch(
      /if \(performance\.now\(\) < this\.editorDragSuppressClickUntil\) \{\s*return;\s*\}/,
    );
  });
});
