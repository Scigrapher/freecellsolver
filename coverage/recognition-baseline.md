# Recognition baseline

- Generated: 2026-12-03T17:10:18.921Z
- Git revision: `98cf32eda54c66616c60b2928f83b2ab1d7db9c7`
- Branch: `task/recognition-phase4-profiles`
- Corpus schema: `freecell-recognition-corpus/v1`
- Browser: Microsoft Edge

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | 10 / 15 (66.7%) |
| Card placement accuracy | 87.9% |
| Rank accuracy | 94.0% |
| Suit accuracy | 90.0% |
| Tableau-count exactness | 93.3% |
| Tableau-count MAE | 0.01 cards |
| Source-profile accuracy | 100.0% |
| Complete recognition | 93.3% |
| Entries with warnings | 1 / 15 |
| Mean runtime | 2,795 ms |
| Median runtime | 1,544 ms |
| P95 runtime | 6,226 ms |

## Per profile

| Profile | Exact boards | Card accuracy | Profile accuracy | Mean runtime |
|---|---:|---:|---:|---:|
| Microsoft Solitaire desktop | 7 / 8 (87.5%) | 99.5% | 100.0% | 1,521 ms |
| Microsoft Solitaire iOS portrait | 1 / 1 (100.0%) | 100.0% | 100.0% | 5,665 ms |
| Microsoft Solitaire iOS landscape | 1 / 1 (100.0%) | 100.0% | 100.0% | 787 ms |
| Solitaired | 0 / 3 (0.0%) | 43.6% | 100.0% | 5,303 ms |
| Freecell.game | 1 / 1 (100.0%) | 100.0% | 100.0% | 1,872 ms |
| Generic / no profile | 0 / 1 (0.0%) | 92.3% | 100.0% | 5,515 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Evidence | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 1,283 ms |
| microsoft-desktop-dark-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | theme-and-aspect: The compact green tabletop and game toolbar match Microsoft Solitaire desktop. | yes | 98.0% | 1,544 ms |
| microsoft-ios-portrait-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | theme-and-aspect: The wide mobile screen ratio and tabletop theme match Microsoft Solitaire iOS portrait. | yes | 52.6% | 5,665 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | theme-and-aspect: The wide mobile screen ratio and tabletop theme match Microsoft Solitaire iOS landscape. | yes | 98.0% | 787 ms |
| solitaired-opening | no | 41/52 (78.8%) | 82.7% | 88.5% | exact | correct | header: The game header identifies Solitaired. | yes | 57.1% | 3,938 ms |
| freecell-game-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Freecell.game. | yes | 89.2% | 1,872 ms |
| microsoft-desktop-light-large-4885659 | no | 50/52 (96.2%) | 96.2% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 65.4% | 4,802 ms |
| microsoft-desktop-dark-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 866 ms |
| microsoft-desktop-classic-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 713 ms |
| microsoft-desktop-vintage-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 687 ms |
| microsoft-desktop-painterly-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 1,092 ms |
| microsoft-desktop-portrait-window-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 1,184 ms |
| generic-neutral-solitaired-opening | no | 48/52 (92.3%) | 96.2% | 96.2% | exact | correct | fallback: No known app signature matched; using the generic layout detector. | yes | 52.1% | 5,515 ms |
| solitaired-midgame-133459 | no | 14/52 (26.9%) | 73.1% | 32.7% | exact | correct | header: The game header identifies Solitaired. | yes | 50.2% | 5,743 ms |
| solitaired-midgame-133640 | no | 13/52 (25.0%) | 62.5% | 33.3% | exact | correct | header: The game header identifies Solitaired. | no | 51.8% | 6,226 ms |

## Entries below the 98% exact-board target

- `solitaired-opening`: 41/52 cards; first mismatch expected 3C, got KS.
- `microsoft-desktop-light-large-4885659`: 50/52 cards; first mismatch expected 5S, got 10S.
- `generic-neutral-solitaired-opening`: 48/52 cards; first mismatch expected 4H, got 6H.
- `solitaired-midgame-133459`: 14/52 cards; first mismatch expected KC, got 9D.
- `solitaired-midgame-133640`: 13/52 cards; 4 cards could not be placed from the image..

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
