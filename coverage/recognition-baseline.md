# Recognition baseline

- Generated: 2026-12-02T17:39:29.923Z
- Git revision: `20d5f3171843ae47874a1e518dca77875c332e78`
- Branch: `task/recognition-phase1-localization`
- Corpus schema: `freecell-recognition-corpus/v1`
- Browser: Microsoft Edge

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | 4 / 6 (66.7%) |
| Card placement accuracy | 98.4% |
| Rank accuracy | 99.7% |
| Suit accuracy | 99.3% |
| Tableau-count exactness | 83.3% |
| Tableau-count MAE | 0.02 cards |
| Source-profile accuracy | 100.0% |
| Complete recognition | 66.7% |
| Entries with warnings | 2 / 6 |
| Mean runtime | 2,133 ms |
| Median runtime | 999 ms |
| P95 runtime | 4,388 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 999 ms |
| microsoft-desktop-dark-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 767 ms |
| microsoft-ios-portrait-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 75.4% | 4,388 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | yes | 98.0% | 864 ms |
| solitaired-opening | no | 49/52 (94.2%) | 98.0% | 96.1% | exact | correct | no | 90.0% | 3,461 ms |
| freecell-game-opening | no | 50/52 (96.2%) | 100.0% | 100.0% | exact | correct | no | 89.5% | 2,319 ms |

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
