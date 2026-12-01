import { describe, expect, it } from "vitest";
import type { Move } from "../solver/moves";
import { notationMarkup, notationMoveTokens } from "./solution-notation";

describe("interactive solution notation", () => {
  const moves: Move[] = [
    { type: "tableau-to-tableau", from: 0, to: 1, count: 1 },
    { type: "tableau-to-freecell", from: 2, to: 0 },
    { type: "freecell-to-foundation", from: 0 },
  ];

  it("maps every move token to its one-based solution step", () => {
    expect(notationMoveTokens(moves)).toEqual([
      { step: 1, label: "12" },
      { step: 2, label: "3a" },
      { step: 3, label: "ah" },
    ]);
  });

  it("keeps multiple mapped tokens on their formatted row", () => {
    const markup = notationMarkup(notationMoveTokens(moves), 2);

    expect(markup).toContain('<span class="notation-line">');
    expect(markup).toContain('data-notation-step="1"');
    expect(markup).toContain('data-notation-step="2"');
    expect(markup).toContain('aria-label="Move 3: ah"');
    expect(markup.match(/class="notation-line"/g)).toHaveLength(2);
  });

  it("preserves one token per move when a row wraps visually", () => {
    const markup = notationMarkup(notationMoveTokens(moves), 10);

    expect(markup.match(/class="notation-move"/g)).toHaveLength(moves.length);
    expect(markup.match(/data-notation-step="\d+"/g)).toEqual([
      'data-notation-step="1"',
      'data-notation-step="2"',
      'data-notation-step="3"',
    ]);
  });
});
