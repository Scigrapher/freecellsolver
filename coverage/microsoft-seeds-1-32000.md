# Microsoft FreeCell seeds 1-32,000 coverage

Verification date: 2026-12-01

## Environment

- Windows PowerShell
- Node.js 26.13.0
- npm 11.20.0
- 8 logical processors
- 16 GiB physical memory

## Procedure

Each range was run with eight worker threads, supermoves enabled, a
500,000-expansion cap per branch, a 180-second cap per mode, and legal replay
validation for every solved game:

```powershell
.\scripts\verify-microsoft-seeds.ps1 `
  -StartSeed 1 `
  -StopSeed 11981 `
  -Threads 8 `
  -MaxExpanded 500000 `
  -TimeLimitMs 180000

.\scripts\verify-microsoft-seeds.ps1 `
  -StartSeed 11983 `
  -StopSeed 32000 `
  -Threads 8 `
  -MaxExpanded 500000 `
  -TimeLimitMs 180000
```

The harness runs the benchmark with `--move-mode supermoves
--validate-solutions`, writes a full per-game log under `coverage/`, reports the
first unresolved or invalid seed, and fails if the expected game count is not
completed. Full logs are reproducible and intentionally not committed (`*.log`
is ignored).

## Results

| Seed range | Games | Solved | Validated | Unresolved | Invalid | Benchmark time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1-11,981 | 11,981 | 11,981 | 11,981 | 0 | 0 | 3,043.888 s |
| 11,983-32,000 | 20,018 | 20,018 | 20,018 | 0 | 0 | 4,300.797 s |
| **Total** | **31,999** | **31,999** | **31,999** | **0** | **0** | **7,344.685 s** |

Total harness wall time, including process startup and summaries, was
7,346.360 s (2 h 2 min 26 s).

Aggregate solver statistics:

- Seeds 1-11,981: 7,585 average states/game; 77/95.96/115 minimum/average/maximum
  moves; 0.251 s average solve time.
- Seeds 11,983-32,000: 7,580 average states/game; 75/96.06/117
  minimum/average/maximum moves; 0.212 s average solve time.
- No run hit the expansion, time, table-capacity, or stop limits.

## Seed 3470 heuristic regression

The initial coverage run used the previous weighted-A* default of `1.28`.
Seed 3470 then hit the 500,000-expansion branch cap after 13,598,809 states,
despite having a known valid solution. A controlled comparison showed:

- Weight `1.0`: solved in 0.827 s after 366,417 states.
- Weight `1.28`: hit the expansion cap.
- Weights `1.5` and `2.0`: also hit the expansion cap.

The default search weight is now `1.0`. This is a generic search-setting fix,
not a seed special case. A regression test solves Microsoft seed 3470 with the
default weight and validates the complete solution, including expansion of
supermoves into legal single-card moves.

After changing the default, seeds 3460-3480 were rerun through the harness:
21/21 solved, 21/21 solutions validated, zero unresolved, 4.411 s benchmark
time.

## Seed 11982 impossibility proof

Seed 11982 was checked separately with a disabled time limit and a larger
exhaustion budget:

```powershell
npm run benchmark -- `
  --microsoft-seeds `
  --start-seed 11982 `
  --games 1 `
  --threads 8 `
  --move-mode supermoves `
  --max-expanded 4000000 `
  --max-table-entries 4194304 `
  --time-limit-ms 0
```

Result:

- Solvable: 0 / 1
- Unbeatable (exhaustively proved): 1 / 1
- Unresolved: 0 / 1
- States searched: 479,730
- Search time: 2.157 s
- Benchmark wall time: 2.184 s

Thus all 31,999 other seeds in 1-32,000 were solved and legally validated,
while seed 11982 was exhaustively proved impossible.
