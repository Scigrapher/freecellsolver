# FreeCell game-state JSON v1

`freecell-game-state/v1` is the interchange format accepted by the image-import
dialog. It describes one complete, playable FreeCell position: exactly 52
distinct cards, eight tableau piles, four free cells, and four foundations.

```json
{
  "$schema": "../public/schemas/game-state.schema.v1.json",
  "schemaVersion": "freecell-game-state/v1",
  "orientation": {
    "tableau": "top-to-bottom",
    "freeCells": "left-to-right",
    "foundations": "rank-ascending"
  },
  "metadata": {
    "dealNumber": 4885659,
    "source": "Microsoft Solitaire Collection",
    "title": "Microsoft deal 4885659 opening",
    "notes": "Optional provenance"
  },
  "tableaus": [
    ["6D", "9C", "KS", "5S", "KH", "9D", "3S"],
    ["2D", "8C", "7H", "8H", "3C", "9S", "2C"],
    ["QH", "7C", "JD", "6C", "KC", "8S", "JH"],
    ["QD", "4H", "10C", "5D", "10S", "KD", "10H"],
    ["JS", "4S", "AS", "9H", "6S", "AD"],
    ["3H", "7S", "AC", "4D", "JC", "8D"],
    ["10D", "2H", "QS", "3D", "2S", "5C"],
    ["QC", "6H", "AH", "5H", "4C", "7D"]
  ],
  "freeCells": [null, null, null, null],
  "foundations": [[], [], [], []]
}
```

## Orientation and order

- **Tableaus** are always eight arrays and are ordered **top-to-bottom**. Index
  0 is the visually highest card in an overlapped pile; the last array element
  is the exposed/top card used by gameplay and appears lowest on screen.
- **Free cells** are exactly four entries ordered **left-to-right**. Use `null`
  for an empty cell.
- **Foundations** are exactly four arrays in **Clubs, Diamonds, Hearts, Spades**
  order and are ordered **rank-ascending**. Every foundation starts with its
  ace and cannot skip a rank. An in-progress foundation may be empty or end
  before the king.
- **Cards** are uppercase rank-first tokens: `AS`, `10D`, `QH`. Do not use
  suit-first tokens, lowercase, jokers, or a bare `10` glyph such as `0D`.

## Metadata

`metadata` is required and may be `{}`. Optional fields carry bootstrapping and
provenance information rather than changing the position:

- `dealNumber`: Microsoft FreeCell seed from 1 through 2147483647.
- `source`: application or screenshot source.
- `title`: human-readable position title.
- `notes`: free-form provenance, progress, or review notes.

## Validation

The browser parser reports field paths and actionable messages. It rejects:

- malformed JSON, unknown fields, and unsupported schema versions;
- missing/extra tableau, free-cell, or foundation piles;
- invalid or lowercase card tokens;
- duplicate cards;
- omitted cards (a standard document must contain all 52);
- wrong-suit, out-of-order, or rank-skipping foundations.

It accepts any legal in-progress position, including empty columns, occupied
free cells, and foundations that end before a king.

## Test-content sidecars

Every image under `test-content/` has a sidecar in the same directory. For an
image named `image001.jpg`, the game data is stored as `image001.jpg.json`
next to it. Complete images embed the standard `gameState` above. Partial,
duplicated, or illustrative screenshots use `visibleState` and explicit
completeness/notes metadata; this records only observable cards rather than
guessing hidden cards.

The sidecar contract is
`test-content/game-state-sidecar.schema.v1.json`. Coverage, image dimensions,
card tokens, pile counts, and duplicate explanations are verified by
`scripts/validate-test-content-game-states.ts` and the matching Vitest test.

The machine-readable schema is
`public/schemas/game-state.schema.v1.json`. The parser and semantic validation
live in `src/game-state/json.ts`.
