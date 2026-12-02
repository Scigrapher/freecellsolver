# Recognition baseline

- Generated: 2026-12-02T16:59:28.978Z
- Git revision: `fdfaa5d8e2b14c887aecbadc0f4d2625b4e46c5a`
- Branch: `task/recognition-phase0-benchmark`
- Corpus schema: `freecell-recognition-corpus/v1`
- Browser: Microsoft Edge

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | 2 / 6 (33.3%) |
| Card placement accuracy | 66.7% |
| Rank accuracy | 73.6% |
| Suit accuracy | 76.9% |
| Tableau-count exactness | 50.0% |
| Tableau-count MAE | 0.31 cards |
| Source-profile accuracy | 83.3% |
| Complete recognition | 33.3% |
| Entries with warnings | 4 / 6 |
| Mean runtime | 2,656 ms |
| Median runtime | 2,019 ms |
| P95 runtime | 4,671 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 852 ms |
| microsoft-desktop-dark-4885659 | no | 0/52 (0.0%) | 6.7% | 23.3% | 8·8·7·7·7·7·7·1 | generic (wanted microsoft-solitaire-desktop) | no | 51.0% | 3,598 ms |
| microsoft-ios-portrait-8446073 | no | 5/52 (9.6%) | 36.8% | 42.1% | 6·6·6·6·6·6·6·6 | correct | no | 56.0% | 4,671 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | yes | 98.0% | 862 ms |
| solitaired-opening | no | 49/52 (94.2%) | 98.0% | 96.1% | exact | correct | no | 90.0% | 3,932 ms |
| freecell-game-opening | no | 50/52 (96.2%) | 100.0% | 100.0% | exact | correct | no | 89.5% | 2,019 ms |

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Diagnostics crop rectangles and per-cell predictions are stored in the JSON
  report beside this summary.
