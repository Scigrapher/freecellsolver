import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const imageImport = readFileSync(
  new URL("../src/ui/image-import.ts", import.meta.url),
  "utf8",
);
const decodeBoard = readFileSync(
  new URL("../src/recognition/decode-board.ts", import.meta.url),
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

describe("partial image import review", () => {
  it("turns an incomplete assignment into a reviewable position", () => {
    expect(imageImport).toContain("reviewPosition: EditorPosition");
    expect(imageImport).toContain("isPartial: boolean");
    expect(decodeBoard).toContain(
      "export function buildPartialReviewPosition(",
    );
    expect(decodeBoard).toMatch(
      /reviewPosition = buildPartialReviewPosition\(\{[\s\S]*?knownFoundations: foundation\.counts,[\s\S]*?uncertainCards: uniqueUnknown,/,
    );
    expect(imageImport).toContain("isPartial: result.snapshot === null");
  });

  it("keeps a dead-end only when no board cards were detected", () => {
    expect(readFileSync(
      new URL("../src/recognition/recognize-screenshot.ts", import.meta.url),
      "utf8",
    )).toMatch(/nodes\.length < 6[\s\S]*?throw new Error\(/);
    expect(imageImport).toContain(
      "Import just the game window, not the whole screen.",
    );
  });

  it("falls back to a staged review position if assignment is incomplete", () => {
    expect(decodeBoard).toMatch(
      /nodes\.length === remainingDeck\.length[\s\S]*?maximumWeightAssignment[\s\S]*?else \{[\s\S]*?Unresolved cards were staged for review/,
    );
  });

  it("offers Review position and opens the imported review model", () => {
    expect(app).toMatch(/>\s*Review position\s*<\/button>/);
    expect(app).toMatch(/result\.isPartial[\s\S]*?"Review position"/);
    expect(app).toMatch(
      /this\.editorState = cloneEditorPosition\(result\.reviewPosition\)/,
    );
    expect(app).toContain(
      "Partial screenshot import: drag the marked cards into place until the position is valid.",
    );
  });

  it("labels unknown cards in every editor zone and in foundations", () => {
    expect(app).toContain('id="editor-review-notice"');
    expect(app).toMatch(
      /private editorCardMarkup\(card: Card\): string[\s\S]*?unknownCards\?\.includes\(card\)[\s\S]*?editor-unknown-badge/,
    );
    expect(app).toContain("${unknownInRow} unknown");
    expect(ruleFor(".editor-review-notice")).toContain(
      "background: rgba(217, 173, 97, 0.12)",
    );
    expect(ruleFor(".playing-card.is-import-unknown")).toContain(
      "outline: 2px solid rgba(201, 151, 77, 0.72)",
    );
    expect(ruleFor(".editor-unknown-badge")).toContain(
      "background: #f4c86c",
    );
  });
});
