# FreeCell Zobrist Solver

A TypeScript FreeCell solver with a browser interface, transposition-aware 64-bit position IDs, supermove support, and parallel Web Worker search.

## Run

```powershell
npm install
npm run dev
```

Production build:

```powershell
npm run build
npm run preview
```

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

The browser UI exposes the same mode with the **Optimal solution** checkbox.
Optimal mode uses unweighted A* with an admissible lower bound and waits for
every root branch to be solved or exhausted before reporting the shortest
solution found. If any branch reaches a search limit, the game is reported as
unresolved rather than claiming optimality.

The UI's **Move modes** selector defaults to **Both · compare**. In both mode
it runs each selected search model and uses the shorter solution; the other
options run only supermoves or only single-card tableau moves.

The benchmark splits each solution's root moves across the requested Node
worker threads. `--threads` defaults to the number of CPUs reported by the
operating system. Increasing it can reduce wall-clock solve time, but the
search branches are not guaranteed to be equally difficult.

Benchmark definitions:

- `Solvable` means the search found a complete move sequence.
- `Unbeatable` means the search exhaustively ruled out every legal continuation.
- `Unresolved` means `--max-expanded` or `--time-limit-ms` stopped the search before it could prove either `Solvable` or `Unbeatable`. Unresolved games are included in attempt-time averages but not solve-time averages.
- `States seen` counts transposition-table entries across the worker searches. The same position can be counted in more than one worker.
- By default each deal is solved once with supermoves and once with only single-card tableau moves. Set `--move-mode supermoves` or `--move-mode single-card` to run one model only.
- Solve times are monotonic wall-clock times from starting a mode's search until it finds a solution. `--time-limit-ms` applies separately to each move mode.

## Features

- Load any valid midgame position with the drag-and-drop editor. Move tableau stacks, free-cell cards, and the top foundation card between drop zones.
- Generate and solve normal 8-column FreeCell deals.
- Enter a Microsoft Solitaire deal seed in the toolbar to reproduce numbered Microsoft FreeCell deals.
- Solve the position currently shown on the board, including a partially replayed solution.
- Treat legal multi-card alternating-color runs as one supermove and prioritize longer stack moves during move generation.
- Use a weighted A* search with a compact custom transposition table, automatic safe foundation moves, and symmetry reductions for interchangeable empty columns and free cells.
- Optionally use unweighted A* with an admissible lower bound to prove minimum-move solutions across every root branch.
- Split root moves across up to eight Web Workers. A worker is only started when it has a branch to search.
- Distinguish an exhaustively proved impossible position from a search that reached its node/time limit.
- Run the solver continuously on random deals without a UI, using a configurable Node worker-thread pool and live solved/unbeatable counts, state counts, move counts, and timing averages.
- Render foundation piles as persistent overlapping stacks instead of showing only the latest card.
- Replay solutions with per-move card animation, a precise instruction list, pause/play controls, speed selection, and clickable steps.

## Architecture

The solver has no DOM dependencies:

- `src/solver/state.ts` - board state, position validation, and incremental hash bookkeeping
- `src/solver/moves.ts` - legal move generation, supermove capacity, foundation auto-moves
- `src/solver/zobrist.ts` - deterministic 64-bit key tables and hash operations
- `src/solver/search.ts` - weighted best-first search and compact transposition table
- `src/solver/benchmark.ts` - headless random-game runner and accumulated statistics
- `src/solver/search.worker.ts` - worker-side branch search
- `src/solver/parallel.ts` - worker pool and branch partitioning API
- `scripts/node-parallel.ts` - Node worker-thread branch partitioning for the headless runner
- `scripts/thread-search.worker.ts` - Node worker-side branch search
- `src/ui/` - position editor, board renderer, timeline, and animation

The browser layer only calls the `ParallelSolver` API and consumes ordinary move objects. A future image recognizer can therefore produce a `PositionSnapshot` and feed the same solver without touching the search engine.

## Position hash

Each feature has a deterministic random 64-bit Zobrist key:

- Every `(card, card-below)` pair, including `(card, empty-column)`.
- Every card when it occupies a free cell.
- Every card when it has reached a foundation.

A tableau column's hash is the XOR of its bottom-to-top pair keys. Column hashes are combined with modular 64-bit addition, then XORed with free-cell and foundation keys. This makes column transpositions produce the same ID while avoiding cancellation if two identical column hashes occur. Free cells are intentionally slot-independent because swapping two free cells does not change the game state.

During a move, only the affected columns, free cells, and foundation entries are updated. The state hash is not rebuilt from all 52 cards.

## Search notes

The search is weighted best-first rather than an exact minimum-move proof. Solutions are intended to be short, but are not guaranteed to be globally optimal. Automatic foundation moves are always replayed as explicit instructions. Legal-card validation is applied again immediately before any move mutates a state.

With optimal mode enabled, the search switches to unweighted A* with
`remaining cards` as its admissible lower bound. It compares all root branches
before choosing a solution, so it is usually much slower than the default
weighted search.

The current move set follows standard FreeCell restrictions: foundation cards are permanent, a move from an empty tableau column or an empty column reshuffle is considered a transposition, and supermove capacity is based on available free cells and empty columns.
