# Recognition baseline

- Generated: 2026-12-03T00:35:08.882Z
- Git revision: `9d0149782238458651eaf355f7b7fda85a322f50`
- Branch: `task/recognition-phase4-profiles`
- Corpus schema: `freecell-recognition-corpus/v1`
- Browser: Microsoft Edge

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | 11 / 15 (73.3%) |
| Card placement accuracy | 87.3% |
| Rank accuracy | 88.9% |
| Suit accuracy | 89.5% |
| Tableau-count exactness | 93.3% |
| Tableau-count MAE | 0.01 cards |
| Source-profile accuracy | 100.0% |
| Complete recognition | 93.3% |
| Entries with warnings | 1 / 15 |
| Mean runtime | 2,584 ms |
| Median runtime | 938 ms |
| P95 runtime | 5,990 ms |

## Per profile

| Profile | Exact boards | Card accuracy | Profile accuracy | Mean runtime |
|---|---:|---:|---:|---:|
| Microsoft Solitaire desktop | 7 / 8 (87.5%) | 99.0% | 100.0% | 1,218 ms |
| Microsoft Solitaire iOS portrait | 1 / 1 (100.0%) | 100.0% | 100.0% | 5,610 ms |
| Microsoft Solitaire iOS landscape | 1 / 1 (100.0%) | 100.0% | 100.0% | 758 ms |
| Solitaired | 1 / 3 (33.3%) | 41.7% | 100.0% | 4,957 ms |
| Freecell.game | 1 / 1 (100.0%) | 100.0% | 100.0% | 2,231 ms |
| Generic / no profile | 0 / 1 (0.0%) | 92.3% | 100.0% | 5,551 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Evidence | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 877 ms |
| microsoft-desktop-dark-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | theme-and-aspect: The compact green tabletop and game toolbar match Microsoft Solitaire desktop. | yes | 98.0% | 709 ms |
| microsoft-ios-portrait-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | theme-and-aspect: The wide mobile screen ratio and tabletop theme match Microsoft Solitaire iOS portrait. | yes | 52.6% | 5,610 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | theme-and-aspect: The wide mobile screen ratio and tabletop theme match Microsoft Solitaire iOS landscape. | yes | 98.0% | 758 ms |
| solitaired-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Solitaired. | yes | 56.9% | 4,188 ms |
| freecell-game-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Freecell.game. | yes | 89.2% | 2,231 ms |
| microsoft-desktop-light-large-4885659 | no | 48/52 (92.3%) | 96.2% | 96.2% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 65.0% | 4,336 ms |
| microsoft-desktop-dark-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 670 ms |
| microsoft-desktop-classic-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 678 ms |
| microsoft-desktop-vintage-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 657 ms |
| microsoft-desktop-painterly-large-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 938 ms |
| microsoft-desktop-portrait-window-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | header: The game header identifies Microsoft Solitaire Collection. | yes | 98.0% | 882 ms |
| generic-neutral-solitaired-opening | no | 48/52 (92.3%) | 96.2% | 96.2% | exact | correct | fallback: No known app signature matched; using the generic layout detector. | yes | 52.3% | 5,551 ms |
| solitaired-midgame-133459 | no | 10/52 (19.2%) | 23.1% | 30.8% | exact | correct | header: The game header identifies Solitaired. | yes | 54.9% | 4,693 ms |
| solitaired-midgame-133640 | no | 3/52 (5.8%) | 18.8% | 18.8% | exact | correct | header: The game header identifies Solitaired. | no | 49.2% | 5,990 ms |

## Entries below the 98% exact-board target

- `microsoft-desktop-light-large-4885659`: 48/52 cards; first mismatch expected 9C, got 9S.
- `generic-neutral-solitaired-opening`: 48/52 cards; first mismatch expected 4H, got 6H.
- `solitaired-midgame-133459`: 10/52 cards; first mismatch expected KC, got 4D.
- `solitaired-midgame-133640`: 3/52 cards; 22 cards could not be placed from the image..

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
