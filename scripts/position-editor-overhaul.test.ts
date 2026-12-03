import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const editor = readFileSync(
  new URL("../src/ui/position-editor.ts", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = styles.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

describe("position setup editor overhaul", () => {
  it("opens with the current board and provides a clear-to-foundations command", () => {
    expect(app).toMatch(
      /this\.editorState = editorPositionFromSnapshot\(this\.currentState\.toSnapshot\(\)\)/,
    );
    expect(app).toMatch(/id="editor-clear"[\s\S]*?Clear to foundations/);
    expect(app).toMatch(
      /#editor-clear[\s\S]*?addEventListener\("click", \(\) => \{\s*void this\.runAction\("Clear the editor to foundations", \(\) =>\s*this\.clearEditorPosition\(\),\s*\);\s*\}\);/,
    );
    expect(app).toMatch(
      /clearEditorPositionToFoundations\(this\.editorState\)/,
    );
  });

  it("renders foundations as four spread-out, sorted rank rows", () => {
    expect(app).toMatch(
      /class="editor-drop-zone editor-foundation-row[\s\S]*?class="editor-foundation-cards"/,
    );
    expect(app).toMatch(
      /Array\.from\(\{ length: 13 \}, \(_, rank\) =>[\s\S]*?data-drag-kind="foundation"[\s\S]*?data-card-index="\$\{cardIndex\}"/,
    );
    expect(app).not.toMatch(/editor-foundation-card[^\n]*is-top/);

    expect(ruleFor(".foundation-editor")).toContain("grid-template-columns: 1fr");
    expect(ruleFor(".editor-foundation-cards")).toContain(
      "grid-template-columns: repeat(13, minmax(0, 1fr))",
    );
    expect(ruleFor(".editor-foundation-card")).toContain("position: relative");
    expect(ruleFor(".editor-foundation-card")).toContain("cursor: grab");
  });

  it("moves only one card and supports insertion across every tableau gap", () => {
    const remove = editor.match(
      /function removeEditorCard\(([\s\S]*?)\n\}/,
    )?.[1];
    expect(remove).toBeDefined();
    expect(remove).toContain("return column.splice(cardIndex, 1)[0];");
    expect(remove).not.toMatch(/column\.splice\(cardIndex\)/);

    expect(editor).toContain("export function moveEditorCard(");
    expect(editor).toContain("target.insertIndex ?? column.length");
    expect(editor).toContain("column.splice(insertIndex, 0, card)");
    expect(editor).toContain("source.cardIndex < target.insertIndex");
    expect(app).toContain('style="--editor-card-count:${column.length}"');
    expect(ruleFor(".editor-column-zone")).toContain(
      "var(--editor-card-count) * 22px",
    );
  });

  it("shows a half-opacity insertion card and shifts later tableau cards", () => {
    expect(app).toMatch(
      /className = "editor-insertion-preview"[\s\S]*?dataset\.insertIndex = String\(insertIndex\)/,
    );
    expect(app).toMatch(
      /Number\(cardElement\.dataset\.cardIndex\) >= insertIndex[\s\S]*?is-preview-shifted/,
    );
    expect(ruleFor(".editor-insertion-preview")).toContain("opacity: 0.5");
    expect(ruleFor(".editor-insertion-preview")).toContain(
      "top: calc(18px + var(--preview-index) * 22px)",
    );
    expect(ruleFor(".editor-card-wrap.is-preview-shifted")).toContain(
      "+ 22px",
    );
  });

  it("validates after every edit and exposes a polite, human-readable result", () => {
    expect(app).toMatch(
      /id="editor-validation" role="status" aria-live="polite"/,
    );
    expect(app).toMatch(
      /this\.editorState = moveEditorCard\(this\.editorState, source, target\);[\s\S]*?this\.renderEditor\(\)/,
    );
    expect(app).toMatch(
      /const validation = validateEditorPosition\(this\.readEditorPosition\(\)\)[\s\S]*?applyButton\.disabled = !validation\.valid/,
    );
    expect(editor).toContain(
      "foundation has the ${rankSymbol(suit, firstHigherRank)} but is missing the ${rankSymbol(suit, expectedRank)}.",
    );
    expect(editor).toContain("GameState.fromSnapshot(snapshot, hashBits)");
  });

  it("keeps the clear action separated from cancel and apply", () => {
    expect(ruleFor(".editor-actions .editor-clear")).toContain(
      "margin-right: auto",
    );
  });
});
