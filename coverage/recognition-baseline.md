# Recognition baseline

- Generated: 2026-12-02T19:04:46.980Z
- Git revision: `013ee1c20cfc837d805b2a5b7a3b368fe2e1dfb8`
- Branch: `task/recognition-phase2-onnx-classifier`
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
| Mean runtime | 2,185 ms |
| Median runtime | 1,026 ms |
| P95 runtime | 4,472 ms |

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| microsoft-desktop-light-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 884 ms |
| microsoft-desktop-dark-4885659 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 98.0% | 754 ms |
| microsoft-ios-portrait-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 81.0% | 4,472 ms |
| microsoft-ios-landscape-8446073 | yes | 52/52 (100.0%) | 100.0% | 100.0% | 8·7·7·7·6·6·6·6 | correct | yes | 98.0% | 1,026 ms |
| solitaired-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 90.0% | 3,684 ms |
| freecell-game-opening | yes | 52/52 (100.0%) | 100.0% | 100.0% | exact | correct | yes | 89.2% | 2,288 ms |

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
