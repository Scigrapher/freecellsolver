# FreeCell Zobrist Solver

A TypeScript FreeCell solver with a browser interface, transposition-aware 64-bit position IDs, supermove support, and parallel Web Worker search.

## Run

Requirements: Node.js 20.19+ (20.x) or 22.12+.

```powershell
npm install
npm run dev
```

Production build:

```powershell
npm run build
npm run preview
```

`npm run dev` does not register the offline service worker. Use the production
build and preview commands when testing offline behavior.

Tests:

```powershell
npm test
```

Continuous headless benchmark:

```powershell
npm run benchmark
```

It generates random full deals and keeps running until you press `Ctrl+C`, then
prints the accumulated statistics. Use `--games` for a finite run:

```powershell
npm run benchmark -- --games 100 --seed 12345 --threads 8
```

Choose which move model to solve:

```powershell
# Default: run and compare both models
npm run benchmark -- --move-mode both

# Only supermoves
npm run benchmark -- --move-mode supermoves

# Only single-card tableau moves
npm run benchmark -- --move-mode single-card
```

To prove minimum-move solutions in the benchmark:

```powershell
npm run benchmark -- --games 10 --threads 8 --optimal
```

Use `npm run benchmark -- --help` for search-limit and output options.
Set `--max-expanded 0` or `--time-limit-ms 0` to disable that limit.
Use `--hash-bits 64` or `--hash-bits 128` to choose the position-key width.

Benchmark numbered Microsoft FreeCell deals instead of random deals:

```powershell
# Iterate seeds 1 through 1,000,000, inclusive
npm run benchmark -- --microsoft-seeds

# Benchmark a custom inclusive seed range
npm run benchmark -- --microsoft-seeds --start-seed 1000 --stop-seed 2000
```

`--start-seed` and `--stop-seed` accept Microsoft seeds from 1 through
2,147,483,647. Without `--games`, Microsoft seed mode runs the full selected
range; `--games` caps the number of deals taken from that range. Random-deal
benchmarks remain continuous by default and continue to use `--seed`.

Each worker branch uses a transposition table capped at 2,097,152 entries by
default to bound memory. Set `--max-table-entries 0` to remove that fixed cap;
the table will then grow until the process runs out of memory. Using
`--max-expanded 0` without an explicit table setting also removes the table cap.
The cap exists because the table is backed by contiguous typed arrays that
grow by power-of-two reallocations. At full capacity it uses roughly 24 MiB
with 64-bit keys or 40 MiB with 128-bit keys, per active worker table.

For a controlled single-thread comparison that alternates hash-width order:

```powershell
npm run benchmark:hash -- --games 100 --rounds 3 --seed 12345
```

The browser UI always uses the default weighted search. Optimal mode remains
available through the benchmark CLI's `--optimal` option, where it uses
unweighted A* with an admissible lower bound and waits for every root branch to
be solved or exhausted before reporting the shortest solution found.

The UI's **Move modes** selector defaults to **Supermoves only**. Choosing
**Both - compare** runs each search model and uses the shorter solution; the
other option runs only single-card tableau moves.

## Standard notation

Every solved position is also rendered in the
[standard FreeCell notation](https://freecellgamesolutions.com/notation.html).
Sources and destinations use:

- `1` through `8` for tableau columns, numbered left to right.
- `a` through `d` for free cells, numbered left to right.
- `h` for the home cells (foundations).

For example, `26` means move from column 2 to column 6, `5a` means move from
column 5 to the first free cell, and `4h` means send the top card of column 4
to its foundation. A multi-card column move uses the same two-character form
as a single-card column move; the notation does not encode the number of cards.
Moves are output in solution order with ten moves per line.

The browser solution panel displays this notation below the playback controls
and provides a **Copy** button. The existing numbered move instructions and
descriptions remain unchanged. From the command line, pass
`--print-solutions` to the benchmark to print each solved game's notation:

```powershell
npm run benchmark -- --microsoft-seeds --start-seed 1941 --games 1 --print-solutions
```

The benchmark splits each solution's root moves across the requested Node
worker threads. `--threads` defaults to the number of CPUs reported by the
operating system. Increasing it can reduce wall-clock solve time, but the
search branches are not guaranteed to be equally difficult.

Benchmark definitions:

- `Solvable` means the search found a complete move sequence.
- `Unbeatable` means the search exhaustively ruled out every legal continuation.
- `Unresolved` means `--max-expanded`, `--time-limit-ms`, or the per-branch transposition-table capacity stopped the search before it could prove either `Solvable` or `Unbeatable`. The table defaults to 2,097,152 entries per branch; `--max-table-entries 0` removes that fixed cap, subject to available process memory. Unresolved games are included in attempt-time averages but not solve-time averages.
- Move counts are reported per solved game as minimum, average, and maximum for each selected move mode. Unbeatable and unresolved games do not contribute a move count.
- `States seen` counts transposition-table entries across the worker searches. The same position can be counted in more than one worker.
- By default each deal is solved once with supermoves and once with only single-card tableau moves. Set `--move-mode supermoves` or `--move-mode single-card` to run one model only.
- Solve times are monotonic wall-clock times from starting a mode's search until it finds a solution. `--time-limit-ms` applies separately to each move mode.

## Solution validation

Pass `--validate-solutions` to replay every solution found during a benchmark
from the original deal:

```powershell
npm run benchmark -- --microsoft-seeds --start-seed 1 --games 1 --validate-solutions
npm run benchmark -- --microsoft-seeds --start-seed 1941 --games 1 --validate-solutions
```

The replay facility checks every move with the ordinary legal-move rules. A
multi-card tableau move is expanded into a sequence of legal single-card moves;
the expanded sequence must also leave the same layout as the aggregate
supermove. Validation succeeds only when all cards reach the foundations.

The final report shows how many solutions passed and failed. Invalid moves are
reported with their 1-based solution-move and single-card-move indexes. If any
validated solution fails, the benchmark finishes its selected games, prints the
failure details, and exits with code 1 so the problem can be detected by
automation. Without `--validate-solutions`, benchmark output and exit behavior
are unchanged.

## Microsoft seed coverage

The PowerShell harness runs a seed range with supermoves and legal solution
validation, preserves a full log, and fails if any game is unresolved or any
replay is invalid:

```powershell
.\scripts\verify-microsoft-seeds.ps1 -StartSeed 1 -StopSeed 11981
.\scripts\verify-microsoft-seeds.ps1 -StartSeed 11983 -StopSeed 32000
```

The recorded result for seeds 1-32,000 is in
[`coverage/microsoft-seeds-1-32000.md`](coverage/microsoft-seeds-1-32000.md).
All 31,999 other seeds were solved and legally validated; seed 11982 was
exhaustively proved impossible.

## Features

- Load or build any position with the drag-and-drop editor. It starts from the current board, can move every card to spread-out foundation staging rows, edits one card at a time, supports insertion at any tableau depth, and validates deck/foundation structure after each edit. For rapid entry, select a tableau column and click cards from foundations, free cells, or other tableaus to stack them on that column in click order.
- Import, paste, or screen-capture a FreeCell game image. Recognition runs entirely in the browser, supports different window sizes and the supplied Microsoft Solitaire card themes, and loads the result into the position editor for review.
- Generate and solve normal 8-column FreeCell deals.
- Enter a Microsoft Solitaire deal seed in the toolbar to reproduce numbered Microsoft FreeCell deals.
- Solve the position currently shown on the board, including a partially replayed solution.
- Work offline after the production app has been loaded once; the app shell, fonts, and search worker are cached locally.
- Choose a 64-bit position hash for speed or a 128-bit hash for lower collision risk.
- Treat legal multi-card alternating-color runs as one supermove and prioritize longer stack moves during move generation.
- Use a weighted A* search with a compact custom transposition table, automatic safe foundation moves, and symmetry reductions for interchangeable empty columns and free cells.
- Use reversible in-place moves with one scratch board, so frontier nodes store parent links and hashes instead of complete board copies.
- Optionally use unweighted A* with an admissible lower bound to prove minimum-move solutions across every root branch.
- Split root moves across up to eight Web Workers. A worker is only started when it has a branch to search.
- Distinguish an exhaustively proved impossible position from a search that reached its node/time limit.
- Run the solver continuously on random deals without a UI, using a configurable Node worker-thread pool and live solved/unbeatable counts, state counts, move counts, and timing averages.
- Render foundation piles as persistent overlapping stacks instead of showing only the latest card.
- Replay solutions on demand with a three-second pre-move glow preview by default, per-move card animation, a precise instruction list, pause/play controls, speed selection, configurable 1× highlight/move/pause timings, and clickable steps.
- View and copy the complete solution in standard FreeCell notation, or print it from the command-line benchmark.
- Replay benchmark solutions through a reusable legality checker that expands supermoves into single-card moves and fails the process on an invalid result.

## Architecture

The solver has no DOM dependencies:

- `src/solver/state.ts` - board state, position validation, and incremental hash bookkeeping
- `src/solver/moves.ts` - legal move generation, supermove capacity, foundation auto-moves
- `src/solver/zobrist.ts` - deterministic 64-bit key tables and hash operations
- `src/solver/search.ts` - weighted best-first search with one mutable scratch board and a compact transposition table
- `src/solver/benchmark.ts` - headless random-game runner and accumulated statistics
- `src/solver/search.worker.ts` - worker-side branch search
- `src/solver/parallel.ts` - worker pool and branch partitioning API
- `src/solver/standard-notation.ts` - canonical two-character solution notation formatter
- `src/solver/validation.ts` - full-solution replay, legality checks, and supermove expansion
- `scripts/node-parallel.ts` - Node worker-thread branch partitioning for the headless runner
- `scripts/thread-search.worker.ts` - Node worker-side branch search
- `src/ui/` - position editor, local screenshot recognition, board renderer, timeline, and animation
- `vite.config.ts` - production build and generated offline service worker

The browser layer only calls the `ParallelSolver` API and consumes ordinary
move objects. Screenshot recognition produces the same `PositionSnapshot`
used by the editor and solver, so the image path does not touch the search
engine.

### Screenshot recognition

Choose **Import screenshot** in the game toolbar, paste an image from the
clipboard, or use **Capture game window** to select a screen, window, or browser tab
through the Screen Capture API. Images are decoded with the browser Canvas API
and never uploaded. The recognizer:

1. Identifies the source FreeCell app from the game header and tabletop theme.
   Known profiles cover Microsoft Solitaire desktop, Microsoft Solitaire iOS
   portrait and landscape, Solitaired, and Freecell.game. Each profile supplies
   proportional card, stack, top-cell, and empty-column-position hints.
2. Registers the fixed eight-column tableau grid to visible card evidence,
   using the recognized app profile as a prior. Card-face edges, aligned rank
   rows, top-cell faces, and observed column runs refine translation, pitch,
   tableau top, stack spacing, and top-cell regions for resized windows and
   fixed window chrome. Empty columns retain the registered profile lattice.
   When no app signature matches, it first locates visible rank/suit pairs with
   local OCR and glyph templates, estimates the tableau stack interval, groups
   aligned cards into columns, and fits the eight-slot lattice including empty
   columns. Top cells are classified from same-suit progress and alignment.
   Pixel-only grid and stack detection remains the fallback when that
   OCR-position inference is unavailable.
3. Reads the Microsoft game/deal number when it is present.
4. Reconstructs the exact opening layout for a recognized Microsoft deal.
5. For screenshots that do not show a deal number, reads card ranks and suits
   from original-resolution source crops. A bundled dual-head convolutional
   ONNX classifier scores ranks and suits from theme-normalized corner images;
   local Tesseract OCR and the existing glyph templates remain as fallbacks.
   The classifier prefers WebGPU and falls back to the bundled WASM runtime
   when WebGPU is unavailable. Weak corner crops are locally translated and
   rescaled to the detected glyph bounds before fallback classification.
6. Decodes the complete board with a constrained beam search over rank, suit,
   and candidate-card scores. The decoder assigns every deck card exactly once,
   materializes contiguous foundation prefixes, keeps one card per detected
   free cell, and respects the detected tableau positions and counts. It retains
   top alternatives for diagnostics and leaves genuinely ambiguous cards
   unknown instead of forcing a confident label.
7. If only part of the layout is readable, opens the position editor with every
   unresolved card staged and clearly marked as unknown in the foundations.
8. If recognition fails completely, preserves the detector or OCR error and
   advises importing just the game window rather than the whole screen.

OCR worker, core, and English language assets are served from
`public/tesseract/`. No image or recognition request goes to an external
service.

The card classifier model is generated entirely with Node/TypeScript from the
checked-in recognition corpus, theme glyph templates, and deterministic
scale/blur/contrast/dark-light/clipping/overlap augmentation:

```powershell
npm run train:recognition
```

The generated model and manifest are stored in `public/models/`. The current
model remains in the low-megabyte range and the total model-asset budget is
tested to stay below 10 MB.

### Template matching (primary path)

The default importer first runs a lightweight, fully local template-matching
pipeline and only falls back to the OCR/ONNX recognizer above when the
templates do not fit.

- Board geometry templates are generated from the screenshots in
  `test-content/Microsoft Solitaire and Casual Games` (including themed
  subfolders). Each template stores the eight column anchors, card width and
  height, tableau top, top-row top, and stack step as ratios of the image
  **width**. The card size scales with window width, so a template reproduces
  its source window exactly and still maps cards when the window is resized
  non-proportionally.
- A template's applicability is scored from its aspect ratio, card-width
  ratio, felt colour, card-face luminance, and a direct strip match, so the
  best-fitting template is selected for each screenshot.
- Reference card strips are extracted from the same screenshots. Only the
  portion commonly visible in a stacked tableau is used: the rank, the small
  suit, and the top of the face/pips. Matching compares contrast-normalized
  grayscale strips at a few small vertical offsets, which tolerates
  compression artifacts, antialiasing, minor scaling differences, and colour
  differences.
- Image decoding, geometry fitting, template selection, and strip extraction
  run in a Web Worker. Matching is split across up to four workers so the
  browser UI stays responsive.
- FreeCell deck constraints (exactly 52 distinct cards, one of each, and
  foundations implying all lower ranks of their suit) resolve duplicate reads.
  Cards whose score or margin is too low are reported as uncertain instead of
  being silently accepted.
- Screenshots and generated templates stay on the device. The templates live
  under `public/recognition/templates/` and are precached by the service worker
  for offline use.

Rebuild and evaluate templates after adding or moving reference screenshots:

```powershell
npm run templates:build
npm run benchmark:templates
```

`benchmark:templates` prints per-image card-placement accuracy for every
screenshot that has a `.json` sidecar.

### Recognition benchmark and diagnostics

The recognition benchmark uses a versioned ground-truth corpus and exercises
the browser/runtime path directly:

- `public/recognition/corpus.v1.json` contains representative Microsoft
  desktop light/dark, large-window card themes, a portrait-shaped desktop
  window, Microsoft iOS portrait/landscape, Solitaired opening and midgame
  layouts, Freecell.game, and a neutral no-profile generic regression image.
  Complete entries use known seeds or independent manual transcription rather
  than recognizer output as ground truth.
- `public/recognition/corpus.schema.v1.json` documents the JSON schema. Tableau
  arrays are bottom-to-top: index 0 is the card at the bottom of the pile,
  which appears highest in an overlapped screenshot. Foundations are
  rank-ascending and indexed Clubs, Diamonds, Hearts, Spades.
- `recognition-benchmark.html` is a development-only harness. It runs the
  actual browser `recognizeGameImage` path and can show an opt-in SVG overlay
  of detected column/top-cell rectangles, registered anchor evidence,
  refined rank crops, per-crop predictions, confidence values, and the
  constrained decoder's selected candidate, alternatives, margins, and
  accepted/rejected reasons.
- `npm run benchmark:recognition` starts a local Vite server and headless Edge,
  runs every corpus entry, and writes
  `coverage/recognition-baseline.json` plus
  `coverage/recognition-baseline.md`. Pass `--filter <entry-id-substring>` to
  run a subset and `--no-write` to skip updating `coverage/`.
- `coverage/recognition-model-training.json` records the deterministic Node
  training run, model checksum, architecture, augmentation, and corpus-fit
  metrics.

The report scores exact-board/card-placement accuracy, rank and suit
confusion, tableau-count accuracy, source-profile detection and profile
selection evidence, complete recognition, confidence, warnings, and runtime.
It also reports every source profile independently so a strong Microsoft
desktop result cannot hide a generic or iOS regression. Image processing stays
in the browser; the Node runner only coordinates Vite, Edge DevTools Protocol,
and report files. It uses PowerShell-compatible Node APIs and does not require
Python. The target is at least 98% exact boards across complete corpus entries;
the generated Markdown report lists every complete entry below that target with
its failure evidence.

## Offline use

The production build is an installable progressive web app. Service-worker
registration starts immediately rather than waiting for `window.load`, and the
solver waits for the shell worker to control the page before starting worker
threads. On the first online visit, `service-worker.js` precaches:

- the HTML, CSS, JavaScript, and local font files
- the Web Worker used by the solver
- the ONNX card-classifier model and manifest
- the pinned ONNX Runtime WebGPU/WASM client and JSEP WASM binary
- the manifest and icon

After that install completes, the app and solver can be reloaded and used with
no network connection. Concurrent searches share cache entries and in-flight
downloads for the versioned worker URL. A new build gets a new cache name; the
next online visit installs the new app shell and removes the old cache.

Tesseract core files are cached on first screenshot import, rather than being
precached with the app shell. After that first import, screenshot recognition
also works offline.

Service workers require a secure context. `localhost` and `127.0.0.1` are
accepted for local testing; a deployed site should use HTTPS.

To verify offline operation:

```powershell
npm run build
npm run preview
```

Open the preview URL, wait for the initial page load to finish, select
**Network > Offline** in the browser developer tools, and reload. Solving a deal
should still start the cached search worker.

## Deployment

1. Install exactly the locked dependencies:

   ```powershell
   npm ci
   ```

2. Run the tests and production build:

   ```powershell
   npm test
   npm run build
   ```

3. Publish the complete contents of `dist/`. Do not omit `service-worker.js`,
   `manifest.webmanifest`, or any files under `dist/assets/`, because the
   service worker precaches every generated asset by name.

4. Serve the site over HTTPS (or localhost). Any static web server works. The
   app is built with relative URLs, so it can be hosted at a domain root or in
   a subdirectory as long as the whole `dist/` tree is deployed together.

5. Configure caching headers:

   - `index.html`, `service-worker.js`, and `manifest.webmanifest`:
     `Cache-Control: no-cache`
   - everything under `assets/`: `Cache-Control: public, max-age=31536000, immutable`

6. Open the deployed site once while online, confirm the service worker is
   active, then reload once with the network disabled to verify the deployment.

The service worker only handles same-origin GET requests. All runtime resources
are local; there are no Google Fonts, CDN scripts, or remote OCR/model requests.
The bundled font license is at `public/fonts/OFL.txt`.

## Performance

The search hot path was profiled and benchmarked on a Windows machine with an
Intel i7-1185G7 (4 cores / 8 logical processors) and Node.js 26.13. The fixed
single-thread comparison below uses 20 games beginning at seed `12345`:

```powershell
npm run benchmark -- --games 20 --seed 12345 --threads 1 --move-mode supermoves
```

The optimization pass reduced the benchmark's average solve time from
approximately 109 ms to a 92 ms median across three post-change runs (about
16%). Measured benchmark wall time fell from 2.198 s to a 1.870 s median. A
10-game, eight-thread run dropped from 219 ms to 183 ms average solve time.
Single-thread runs produced the same 1,932 average states seen and 96.85
average moves before and after the change.

A broader single-thread validation solved all 100 deals beginning at seed
`12345` with no unresolved or limit outcomes; those runs averaged 95.35 moves
and 161 ms per deal over 16.1 seconds of benchmark wall time.

The main improvements are:

- State clones copy the already-maintained incremental hashes instead of rebuilding every Zobrist hash and then overwriting it.
- Empty-column, free-cell, and foundation counts are cached and updated incrementally.
- Move hashing uses reusable delta storage rather than allocating temporary hash objects.
- The transposition table starts small and grows geometrically instead of eagerly reserving up to 12 MB per search branch.
- The search applies generator-produced moves through a known-legal fast path, avoiding a second full legality check.
- Automatic foundation moves are reconstructed once when the goal is reached instead of being stored on every frontier node.
- Card rank, suit, and color lookups use fixed lookup tables.

These changes preserve move legality, hashing behavior, search limits, and the
exact single-thread search path. They primarily reduce allocation, garbage
collection, and transposition-table initialization overhead.

### 64-bit versus 128-bit hash

The controlled hash benchmark ran 100 fixed-seed deals for three rounds per
width with single-threaded, unlimited supermove searches. Both widths solved
all 300 runs and produced identical average expansions, transposition states,
and move counts.

| Hash width | Total solve time | Average per game | Median per game |
| --- | ---: | ---: | ---: |
| 64-bit | 33.00 s | 110.01 ms | 3.33 ms |
| 128-bit | 36.32 s | 121.07 ms | 3.44 ms |

The 128-bit path was **10.1% slower overall** and 3.3% slower at the median.
Initial state hash construction was 10.6% slower, but both values were below
0.05 ms. A 100-deal, one-worker end-to-end benchmark was 4.9% slower with
128-bit hashes (182 ms versus 191 ms average solve time); with eight workers the
difference was below the displayed timing resolution.

The cost comes from maintaining and comparing a second independent 64-bit
Zobrist lane. At the common one-million-slot transposition-table cap, key
storage increases from 8 MB to 16 MB; including costs, the table increases
from about 12 MB to 20 MB (67% more memory).

The birthday-collision probability for `n` distinct positions is
approximately:

```text
P(n) = 1 - exp(-n(n - 1) / (2 * 2^bits))
```

At 100 million distinct positions in one transposition table:

| Hash width | Collision probability | Odds |
| --- | ---: | ---: |
| 64-bit | 0.0271% | 1 in 3,690 |
| 128-bit | 1.47 x 10^-23 | 1 in 6.81 x 10^22 |

If the 100 million positions are distributed evenly across multiple independent
branch tables, the probability is reduced in proportion to the number of
tables. Evenly splitting across eight tables gives a 64-bit probability of
about 0.00339%, or 1 in 29,500. Eight tables at 100 million positions each would
instead be about 0.2166%, or 1 in 462.

The default table cap is 2,097,152 entries per branch. Eight full branch
tables would therefore contain at most 16.78 million keys and have a combined
64-bit collision probability of about 0.000095%, or 1 in 1.05 million.
Expressing 100 million entries as an aggregate would require at least 48 full
branch tables; if evenly distributed, that lowers the combined 64-bit collision
probability to about 0.000565%, or 1 in 177,000. The 128-bit probability remains
around `3.1 x 10^-25`.

For a typical 10,000-state weighted search, 64-bit collision risk is only about
`2.8 x 10^-12`. The default therefore remains 64-bit for weighted search and
speed. For optimal-proof searches that may evaluate hundreds of millions of
states, especially across thousands of attempts, 128-bit is the safer choice:
the measured search overhead is much lower than the remaining collision risk.

## Position hash

Each feature has a deterministic random 64-bit Zobrist key:

- Every `(card, card-below)` pair, including `(card, empty-column)`.
- Every card when it occupies a free cell.
- Every card when it has reached a foundation.

A tableau column's hash is the XOR of its bottom-to-top pair keys. Column hashes are combined with modular 64-bit addition, then XORed with free-cell and foundation keys. This makes column transpositions produce the same ID while avoiding cancellation if two identical column hashes occur. Free cells are intentionally slot-independent because swapping two free cells does not change the game state.

During a move, only the affected columns, free cells, and foundation entries are updated. The state hash is not rebuilt from all 52 cards, and a cloned search state copies the incremental hash values.

In 128-bit mode, a second independently seeded 64-bit Zobrist table is updated
alongside the primary key. The transposition table compares all four 32-bit
words before treating two positions as identical.

## Search notes

The search is weighted best-first rather than an exact minimum-move proof. Solutions are intended to be short, but are not guaranteed to be globally optimal. Automatic foundation moves are always replayed as explicit instructions. Public move application validates first; the search uses a known-legal fast path for moves just produced by the generator.

With optimal mode enabled, the search switches to unweighted A* with
`remaining cards` as its admissible lower bound. It compares all root branches
before choosing a solution, so it is usually much slower than the default
weighted search.

The current move set follows standard FreeCell restrictions: foundation cards are permanent, a move from an empty tableau column or an empty column reshuffle is considered a transposition, and supermove capacity is based on available free cells and empty columns.
