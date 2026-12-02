# Recognition baseline

- Generated: 2026-12-02T19:19:09.187Z
- Git revision: `cfff61fce4dd5c115b5701ba6ae9bd7afd7c97cb`
- Branch: `task/recognition-phase3-decoding`
- Corpus schema: `freecell-recognition-corpus/v1`
- Browser: Microsoft Edge

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | 6 / 6 (100.0%) |
| Card placement accuracy | 100.0% |
| Rank accuracy | 100.0% |
| Suit accuracy | 100.0% |
| Tableau-count exactness | 83.3% |
| Tableau-count MAE | 0.02 cards |
| Source-profile accuracy | 100.0% |
| Complete recognition | 100.0% |
| Entries with warnings | 0 / 6 |
| Mean runtime | 2,301 ms |
| Median runtime | 840 ms |
| P95 runtime | 5,051 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 840 ms |
| microsoft-desktop-dark-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 673 ms |
| microsoft-ios-portrait-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 49.0% | 5,051 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | yes | 98.0% | 764 ms |
| solitaired-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 53.2% | 4,067 ms |
| freecell-game-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 50.3% | 2,408 ms |

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
