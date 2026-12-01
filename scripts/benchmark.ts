import {
  MICROSOFT_FREECELL_MAX_SEED,
  randomSeed,
} from "../src/solver/cards";
import {
  BenchmarkAccumulator,
  type BenchmarkGameResult,
  type BenchmarkSummary,
  type DealSource,
  type MoveMode,
  type MoveSelectionMode,
} from "../src/solver/benchmark";
import {
  DEFAULT_MAX_TABLE_ENTRIES,
  DEFAULT_SEARCH_WEIGHT,
  MIN_TABLE_ENTRIES,
} from "../src/solver/search";
import type { HashBits } from "../src/solver/zobrist";
import { defaultThreadCount, type NodeParallelProgress } from "./node-parallel";
import { solveRandomGameThreaded } from "./threaded-benchmark";

const DEFAULT_MICROSOFT_START_SEED = 1;
const DEFAULT_MICROSOFT_STOP_SEED = 1_000_000;

interface CliOptions {
  games: number;
  maxExpanded: number;
  maxTableEntries: number;
  timeLimitMs: number;
  weight: number;
  optimal: boolean;
  dealSource: DealSource;
  moveMode: MoveSelectionMode;
  hashBits: HashBits;
  seed: number;
  startSeed: number;
  stopSeed: number;
  threads: number;
  refreshMs: number;
  printSolutions: boolean;
  validateSolutions: boolean;
  help: boolean;
}

let options: CliOptions;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
if (options.help) {
  printHelp();
  process.exit(0);
}

const accumulator = new BenchmarkAccumulator();
const startedAt = Date.now();
let skipping = false;
let lastRenderAt = 0;
let renderedLineCount = 0;

process.on("SIGINT", () => {
  if (skipping) {
    process.exit(130);
  }
  skipping = true;
  renderLive();
});

const plannedGames = plannedGameCount(options);

console.log(
  `FreeCell ${options.dealSource === "microsoft" ? "Microsoft-seed" : "random-game"} benchmark`,
);
console.log(
  `Games: ${formatGameCount(plannedGames)} | ` +
    `threads/game: ${formatInteger(options.threads)} | ` +
    `max expansions/branch: ${formatExpansionLimit(options.maxExpanded)} | ` +
    `table entries/branch: ${formatTableLimit(options.maxTableEntries)} | ` +
    `time limit/mode: ${formatDuration(options.timeLimitMs)} | ` +
    `search: ${options.optimal ? "optimal" : "weighted"} | ` +
    `hash: ${options.hashBits}-bit | ` +
    `move modes: ${formatMoveMode(options.moveMode)} | ` +
    (options.dealSource === "microsoft"
      ? `seed range: ${formatInteger(options.startSeed)}-${formatInteger(options.stopSeed)}`
      : `base seed: ${options.seed}`),
);
console.log("Press Ctrl+C to stop and print final statistics.");
console.log("");

let gameIndex = 0;
while (!skipping && gameIndex < plannedGames) {
  const seed = options.dealSource === "microsoft"
    ? options.startSeed + gameIndex
    : (options.seed + gameIndex) >>> 0;

  const result = await solveRandomGameThreaded(seed, {
    threads: options.threads,
    maxExpanded: options.maxExpanded,
    maxTableEntries: options.maxTableEntries,
    weight: options.weight,
    optimal: options.optimal,
    dealSource: options.dealSource,
    moveMode: options.moveMode,
    hashBits: options.hashBits,
    timeLimitMs: options.timeLimitMs,
    validateSolutions: options.validateSolutions,
    shouldStop: () => skipping,
    onProgress: (progress, mode) => {
      if (process.stdout.isTTY) {
        renderLive(seed, mode, progress);
      }
    },
  });
  if (skipping) {
    break;
  }

  accumulator.add(result);
  gameIndex += 1;
  if (options.validateSolutions) {
    clearLive();
    printInvalidSolutionValidations(result);
  }
  renderLive();
  if (options.printSolutions) {
    printGameSolutions(result);
  }

  // Let Node deliver Ctrl+C and process any pending terminal events.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

const summary = accumulator.summary;
clearLive();
console.log("");
printSummary(summary, Date.now() - startedAt);
if (summary.invalidSolutions > 0) {
  console.error(
    `Solution validation failed for ${formatInteger(summary.invalidSolutions)} ` +
      `of ${formatInteger(summary.solutionsValidated)} solved solution(s).`,
  );
  process.exitCode = 1;
}

function renderLive(
  seed?: number,
  mode?: MoveMode,
  progress?: NodeParallelProgress,
): void {
  const summary = accumulator.summary;
  const hasSupermoves = options.moveMode !== "single-card";
  const hasSingleCard = options.moveMode !== "supermoves";
  const seedLabel = options.dealSource === "microsoft"
    ? "Microsoft seed"
    : "seed";
  const current = seed === undefined
    ? ["Current: waiting for next deal", ""]
    : [
        `Current: ${seedLabel} ${seed} (${mode === "with-supermoves" ? "with" : "without"} supermoves)`,
        `Progress: ${formatNumber(progress?.expanded ?? 0)} expanded | ` +
          `${formatInteger(progress?.workers ?? options.threads)} workers | ` +
          `${formatSeconds(progress?.elapsedMs ?? 0)} elapsed`,
      ];
  const lines = [
    `Games completed: ${formatInteger(summary.games)} | ` +
      `solvable: ${formatInteger(summary.solvable)} (${summary.solvablePercent.toFixed(2)}%)`,
    `Unbeatable: ${formatInteger(summary.unbeatable)} (${summary.unbeatablePercent.toFixed(2)}%) | ` +
      `unresolved/limit: ${formatInteger(summary.unresolved)} | ` +
      `table capacity: ${formatInteger(summary.unresolvedByTableCapacity)} | ` +
      `max expansions: ${formatInteger(summary.unresolvedByMaxExpanded)} | ` +
      `time limit: ${formatInteger(summary.unresolvedByTimeLimit)}`,
    options.moveMode === "both"
      ? `Avg states seen (with/without): ` +
        `${formatNumber(summary.averageStatesSeenWithSupermoves)} / ` +
        `${formatNumber(summary.averageStatesSeenWithoutSupermoves)}`
      : `Avg states seen (${options.moveMode}): ` +
        `${formatNumber(
          hasSupermoves
            ? summary.averageStatesSeenWithSupermoves
            : summary.averageStatesSeenWithoutSupermoves,
        )}`,
    options.moveMode === "both"
      ? `Moves per game (min / avg / max), with supermoves: ` +
        `${formatMoveStatistics(
          summary.minimumSupermoveMoveCount,
          summary.averageSupermoveMoveCount,
          summary.maximumSupermoveMoveCount,
          summary.solvedWithSupermoves,
        )} | without supermoves: ` +
        `${formatMoveStatistics(
          summary.minimumSingleCardMoveCount,
          summary.averageSingleCardMoveCount,
          summary.maximumSingleCardMoveCount,
          summary.solvedWithoutSupermoves,
        )} | ` +
        `solve: ${formatSolvedSeconds(summary.averageSolveTimeWithSupermovesMs, summary.solvedWithSupermoves)} / ` +
        `${formatSolvedSeconds(summary.averageSolveTimeWithoutSupermovesMs, summary.solvedWithoutSupermoves)}`
      : `Moves per game (min / avg / max, ${options.moveMode}): ` +
        `${formatMoveStatistics(
          hasSupermoves
            ? summary.minimumSupermoveMoveCount
            : summary.minimumSingleCardMoveCount,
          hasSupermoves
            ? summary.averageSupermoveMoveCount
            : summary.averageSingleCardMoveCount,
          hasSupermoves
            ? summary.maximumSupermoveMoveCount
            : summary.maximumSingleCardMoveCount,
          hasSupermoves
            ? summary.solvedWithSupermoves
            : summary.solvedWithoutSupermoves,
        )} | solve: ` +
        `${formatSolvedSeconds(
          hasSupermoves
            ? summary.averageSolveTimeWithSupermovesMs
            : summary.averageSolveTimeWithoutSupermovesMs,
          hasSupermoves
            ? summary.solvedWithSupermoves
            : summary.solvedWithoutSupermoves,
        )}`,
    ...(options.validateSolutions
      ? [
          `Solution validation: ${formatInteger(summary.validSolutions)} passed | ` +
            `${formatInteger(summary.invalidSolutions)} failed | ` +
            `${formatInteger(summary.solutionsValidated)} checked`,
        ]
      : []),
    ...current,
  ];

  if (process.stdout.isTTY) {
    const now = Date.now();
    if (now - lastRenderAt < options.refreshMs) {
      return;
    }
    lastRenderAt = now;
    if (renderedLineCount > 0) {
      process.stdout.write(`\x1b[${renderedLineCount}A`);
    }
    for (const line of lines) {
      process.stdout.write(`\r\x1b[2K${line}\n`);
    }
    renderedLineCount = lines.length;
    return;
  }

  console.log(
    `games=${summary.games} solvable=${summary.solvable} unbeatable=${summary.unbeatable} ` +
      `unresolved=${summary.unresolved} ` +
      [
        ...(hasSupermoves
          ? [
              `avg_states_super=${summary.averageStatesSeenWithSupermoves.toFixed(2)}`,
              `min_moves_super=${formatMoveExtreme(summary.minimumSupermoveMoveCount, summary.solvedWithSupermoves)}`,
              `avg_moves_super=${formatSolvedAverage(summary.averageSupermoveMoveCount, summary.solvedWithSupermoves)}`,
              `max_moves_super=${formatMoveExtreme(summary.maximumSupermoveMoveCount, summary.solvedWithSupermoves)}`,
              `avg_solve_s_super=${formatSolvedSeconds(summary.averageSolveTimeWithSupermovesMs, summary.solvedWithSupermoves)}`,
            ]
          : []),
        ...(hasSingleCard
          ? [
              `avg_states_single=${summary.averageStatesSeenWithoutSupermoves.toFixed(2)}`,
              `min_moves_single=${formatMoveExtreme(summary.minimumSingleCardMoveCount, summary.solvedWithoutSupermoves)}`,
              `avg_moves_single=${formatSolvedAverage(summary.averageSingleCardMoveCount, summary.solvedWithoutSupermoves)}`,
              `max_moves_single=${formatMoveExtreme(summary.maximumSingleCardMoveCount, summary.solvedWithoutSupermoves)}`,
              `avg_solve_s_single=${formatSolvedSeconds(summary.averageSolveTimeWithoutSupermovesMs, summary.solvedWithoutSupermoves)}`,
            ]
          : []),
        ...(options.validateSolutions
          ? [
              `solutions_validated=${summary.solutionsValidated}`,
              `valid_solutions=${summary.validSolutions}`,
              `invalid_solutions=${summary.invalidSolutions}`,
            ]
          : []),
      ].join(" "),
  );
}

function clearLive(): void {
  if (renderedLineCount === 0 || !process.stdout.isTTY) {
    return;
  }
  process.stdout.write(`\x1b[${renderedLineCount}A\x1b[0J`);
  renderedLineCount = 0;
}

function printGameSolutions(result: BenchmarkGameResult): void {
  const runs = [
    ["with supermoves", result.withSupermoves],
    ["without supermoves", result.withoutSupermoves],
  ] as const;
  const source = options.dealSource === "microsoft"
    ? "Microsoft seed"
    : "Random seed";

  for (const [label, run] of runs) {
    if (
      run?.searchStatus !== "solved" ||
      run.standardNotation === undefined
    ) {
      continue;
    }
    console.log("");
    console.log(`${source} ${result.seed} - ${label} (${run.moves ?? 0} moves)`);
    console.log(run.standardNotation);
  }
}

function printInvalidSolutionValidations(result: BenchmarkGameResult): void {
  const runs = [
    ["with supermoves", result.withSupermoves],
    ["without supermoves", result.withoutSupermoves],
  ] as const;
  const source = options.dealSource === "microsoft"
    ? "Microsoft seed"
    : "Random seed";

  for (const [label, run] of runs) {
    const validation = run?.solutionValidation;
    if (!validation || validation.valid) {
      continue;
    }
    console.error(
      `Validation FAILED: ${source} ${result.seed} - ${label}: ${validation.message}`,
    );
  }
}

function printSummary(summary: BenchmarkSummary, elapsedMs: number): void {
  const hasSupermoves = options.moveMode !== "single-card";
  const hasSingleCard = options.moveMode !== "supermoves";
  console.log("Final statistics");
  if (options.dealSource === "microsoft") {
    console.log(
      `Microsoft seed range: ${formatInteger(options.startSeed)}-` +
        `${formatInteger(options.stopSeed)} (base seed: ${options.startSeed})`,
    );
    if (summary.games === 0) {
      console.log("Microsoft seeds completed: none");
    } else {
      const lastCompletedSeed = options.startSeed + summary.games - 1;
      console.log(
        `Microsoft seeds completed: ${formatInteger(options.startSeed)}-` +
          `${formatInteger(lastCompletedSeed)}`,
      );
      if (lastCompletedSeed < options.stopSeed) {
        console.log(`Next Microsoft seed: ${formatInteger(lastCompletedSeed + 1)}`);
      }
    }
  } else {
    console.log(`Random base seed: ${options.seed}`);
  }
  console.log(`Games completed: ${formatInteger(summary.games)}`);
  console.log(
    `Solvable: ${formatInteger(summary.solvable)} / ${formatInteger(summary.games)} ` +
      `(${summary.solvablePercent.toFixed(2)}%)`,
  );
  console.log(
    `Unbeatable (exhaustively proved): ${formatInteger(summary.unbeatable)} / ` +
      `${formatInteger(summary.games)} (${summary.unbeatablePercent.toFixed(2)}%)`,
  );
  console.log(
    `Unresolved (hit a search limit before proving ` +
      `solvable/unbeatable): ${formatInteger(summary.unresolved)} / ` +
      `${formatInteger(summary.games)} (${summary.unresolvedPercent.toFixed(2)}%)`,
  );
  console.log(
    `Unresolved reasons: transposition table capacity ` +
      `${formatInteger(summary.unresolvedByTableCapacity)} | ` +
      `--max-expanded ${formatInteger(summary.unresolvedByMaxExpanded)} | ` +
      `--time-limit-ms ${formatInteger(summary.unresolvedByTimeLimit)} | ` +
      `stopped ${formatInteger(summary.unresolvedByStopped)}`,
  );
  console.log(
    options.moveMode === "both"
      ? `Average states seen per game (with / without supermoves): ` +
        `${formatNumber(summary.averageStatesSeenWithSupermoves)} / ` +
        `${formatNumber(summary.averageStatesSeenWithoutSupermoves)}`
      : `Average states seen per game (${options.moveMode}): ` +
        `${formatNumber(
          hasSupermoves
            ? summary.averageStatesSeenWithSupermoves
            : summary.averageStatesSeenWithoutSupermoves,
        )}`,
  );
  console.log(
    options.moveMode === "both"
      ? `Moves per solved game (min / avg / max), with supermoves: ` +
        `${formatMoveStatistics(
          summary.minimumSupermoveMoveCount,
          summary.averageSupermoveMoveCount,
          summary.maximumSupermoveMoveCount,
          summary.solvedWithSupermoves,
        )} | without supermoves: ` +
        `${formatMoveStatistics(
          summary.minimumSingleCardMoveCount,
          summary.averageSingleCardMoveCount,
          summary.maximumSingleCardMoveCount,
          summary.solvedWithoutSupermoves,
        )}`
      : `Moves per game (min / avg / max, ${options.moveMode}, solved games): ` +
        `${formatMoveStatistics(
          hasSupermoves
            ? summary.minimumSupermoveMoveCount
            : summary.minimumSingleCardMoveCount,
          hasSupermoves
            ? summary.averageSupermoveMoveCount
            : summary.averageSingleCardMoveCount,
          hasSupermoves
            ? summary.maximumSupermoveMoveCount
            : summary.maximumSingleCardMoveCount,
          hasSupermoves
            ? summary.solvedWithSupermoves
            : summary.solvedWithoutSupermoves,
        )}`,
  );
  console.log(
    options.moveMode === "both"
      ? `Solved by mode (with / without supermoves): ` +
        `${formatInteger(summary.solvedWithSupermoves)} / ` +
        `${formatInteger(summary.solvedWithoutSupermoves)}`
      : `Solved games (${options.moveMode}): ` +
        `${formatInteger(
          hasSupermoves
            ? summary.solvedWithSupermoves
            : summary.solvedWithoutSupermoves,
        )}`,
  );
  console.log(
    options.moveMode === "both"
      ? `Average time taken to solve, solved games only (with / without supermoves): ` +
        `${formatSolvedSeconds(summary.averageSolveTimeWithSupermovesMs, summary.solvedWithSupermoves)} / ` +
        `${formatSolvedSeconds(summary.averageSolveTimeWithoutSupermovesMs, summary.solvedWithoutSupermoves)}`
      : `Average time taken to solve, solved games only (${options.moveMode}): ` +
        `${formatSolvedSeconds(
          hasSupermoves
            ? summary.averageSolveTimeWithSupermovesMs
            : summary.averageSolveTimeWithoutSupermovesMs,
          hasSupermoves
            ? summary.solvedWithSupermoves
            : summary.solvedWithoutSupermoves,
        )}`,
  );
  console.log(
    options.moveMode === "both"
      ? `Average attempt time per mode, including unresolved games (with / without): ` +
        `${formatSeconds(summary.averageAttemptTimeWithSupermovesMs)} / ` +
        `${formatSeconds(summary.averageAttemptTimeWithoutSupermovesMs)}`
      : `Average attempt time, including unresolved games (${options.moveMode}): ` +
        `${formatSeconds(
          hasSupermoves
            ? summary.averageAttemptTimeWithSupermovesMs
            : summary.averageAttemptTimeWithoutSupermovesMs,
        )}`,
  );
  if (options.validateSolutions) {
    console.log(
      `Solution validation: ${formatInteger(summary.validSolutions)} passed | ` +
        `${formatInteger(summary.invalidSolutions)} failed | ` +
        `${formatInteger(summary.solutionsValidated)} checked`,
    );
  }
  console.log(`Benchmark wall time: ${formatSeconds(elapsedMs)}`);
}

function parseArgs(args: string[]): CliOptions {
  const parsed: CliOptions = {
    games: 0,
    maxExpanded: 500_000,
    maxTableEntries: DEFAULT_MAX_TABLE_ENTRIES,
    timeLimitMs: 180_000,
    weight: DEFAULT_SEARCH_WEIGHT,
    optimal: false,
    dealSource: "random",
    moveMode: "both",
    hashBits: 64,
    seed: randomSeed(),
    startSeed: DEFAULT_MICROSOFT_START_SEED,
    stopSeed: DEFAULT_MICROSOFT_STOP_SEED,
    threads: defaultThreadCount(),
    refreshMs: 250,
    printSolutions: false,
    validateSolutions: false,
    help: false,
  };
  let randomSeedSpecified = false;
  let maxTableEntriesSpecified = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const value = args[index + 1];

    switch (argument) {
      case "--games":
        parsed.games = parseNonNegativeInteger("--games", value);
        index += 1;
        break;
      case "--max-expanded":
        parsed.maxExpanded = parseNonNegativeInteger("--max-expanded", value);
        index += 1;
        break;
      case "--max-table-entries":
        parsed.maxTableEntries = parseNonNegativeInteger(
          "--max-table-entries",
          value,
        );
        if (
          parsed.maxTableEntries !== 0 &&
          parsed.maxTableEntries < MIN_TABLE_ENTRIES
        ) {
          throw new Error(
            `--max-table-entries must be 0 or at least ${MIN_TABLE_ENTRIES}.`,
          );
        }
        maxTableEntriesSpecified = true;
        index += 1;
        break;
      case "--time-limit-ms":
        parsed.timeLimitMs = parseNonNegativeInteger("--time-limit-ms", value);
        index += 1;
        break;
      case "--weight":
        parsed.weight = parsePositiveNumber("--weight", value);
        index += 1;
        break;
      case "--optimal":
        parsed.optimal = true;
        break;
      case "--microsoft":
      case "--microsoft-seeds":
        parsed.dealSource = "microsoft";
        break;
      case "--move-mode":
        parsed.moveMode = parseMoveMode(value);
        index += 1;
        break;
      case "--hash-bits":
        parsed.hashBits = parseHashBits(value);
        index += 1;
        break;
      case "--seed":
        parsed.seed = parseUint32("--seed", value);
        randomSeedSpecified = true;
        index += 1;
        break;
      case "--start-seed":
        parsed.startSeed = parseMicrosoftSeed("--start-seed", value);
        parsed.dealSource = "microsoft";
        index += 1;
        break;
      case "--stop-seed":
        parsed.stopSeed = parseMicrosoftSeed("--stop-seed", value);
        parsed.dealSource = "microsoft";
        index += 1;
        break;
      case "--threads":
        parsed.threads = parsePositiveInteger("--threads", value);
        index += 1;
        break;
      case "--refresh-ms":
        parsed.refreshMs = parsePositiveInteger("--refresh-ms", value);
        index += 1;
        break;
      case "--print-solutions":
        parsed.printSolutions = true;
        break;
      case "--validate-solutions":
        parsed.validateSolutions = true;
        break;
      case "--help":
      case "-h":
        parsed.help = true;
        break;
      default:
        throw new Error(`Unknown argument "${argument}". Use --help for options.`);
    }
  }

  if (parsed.dealSource === "microsoft" && randomSeedSpecified) {
    throw new Error(
      "--seed is for random deals; use --start-seed with Microsoft seeds.",
    );
  }
  if (parsed.dealSource === "microsoft" && parsed.startSeed > parsed.stopSeed) {
    throw new Error("--start-seed must be less than or equal to --stop-seed.");
  }
  if (!maxTableEntriesSpecified && parsed.maxExpanded === 0) {
    parsed.maxTableEntries = 0;
  }

  return parsed;
}

function parsePositiveInteger(name: string, value: string | undefined): number {
  const parsed = parseNonNegativeInteger(name, value);
  if (parsed === 0) {
    throw new Error(`${name} must be greater than zero.`);
  }
  return parsed;
}

function parseNonNegativeInteger(name: string, value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new Error(`${name} requires a non-negative integer.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${name} is too large.`);
  }
  return parsed;
}

function parsePositiveNumber(name: string, value: string | undefined): number {
  const parsed = Number(value);
  if (value === undefined || !Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} requires a number greater than zero.`);
  }
  return parsed;
}

function parseUint32(name: string, value: string | undefined): number {
  const parsed = parseNonNegativeInteger(name, value);
  if (parsed > 0xffffffff) {
    throw new Error(`${name} must be between 0 and 4294967295.`);
  }
  return parsed;
}

function parseMicrosoftSeed(
  name: string,
  value: string | undefined,
): number {
  const parsed = parsePositiveInteger(name, value);
  if (parsed > MICROSOFT_FREECELL_MAX_SEED) {
    throw new Error(
      `${name} must be between 1 and ${MICROSOFT_FREECELL_MAX_SEED}.`,
    );
  }
  return parsed;
}

function plannedGameCount(options: CliOptions): number {
  if (options.dealSource !== "microsoft") {
    return options.games === 0 ? Number.POSITIVE_INFINITY : options.games;
  }
  const availableGames = options.stopSeed - options.startSeed + 1;
  return options.games === 0
    ? availableGames
    : Math.min(options.games, availableGames);
}

function parseMoveMode(value: string | undefined): MoveSelectionMode {
  switch (value) {
    case "both":
      return "both";
    case "supermoves":
    case "with-supermoves":
      return "supermoves";
    case "single-card":
    case "without-supermoves":
      return "single-card";
    default:
      throw new Error(
        "--move-mode requires one of: both, supermoves, single-card.",
      );
  }
}

function parseHashBits(value: string | undefined): HashBits {
  switch (value) {
    case "64":
      return 64;
    case "128":
      return 128;
    default:
      throw new Error("--hash-bits requires either 64 or 128.");
  }
}

function printHelp(): void {
  console.log(`
Usage: npm run benchmark -- [options]

Runs full FreeCell deals without the browser UI. By default it uses random
deals and runs continuously; stop with Ctrl+C to print the accumulated
statistics. Microsoft seed mode runs the selected range and then exits.

Options:
  --microsoft-seeds        Iterate numbered Microsoft FreeCell deals
  --start-seed <uint32>    First Microsoft seed, inclusive (default: 1)
  --stop-seed <uint32>     Last Microsoft seed, inclusive (default: 1000000)
  --games <count>          Cap games; random deals are continuous by default
  --seed <uint32>          Base random deal seed (default: random)
  --threads <count>        Worker threads per solution (default: CPU count)
  --max-expanded <count>   Expansion cap per branch; 0 disables it (default: 500000)
  --max-table-entries <n>  Table entries per branch; 0 removes the cap
                           (min: 65536; default: 2097152, or 0 with --max-expanded 0)
  --time-limit-ms <ms>     Time limit per search mode; 0 disables it (default: 180000)
  --optimal                Prove a minimum-move solution (slower; ignores --weight)
  --move-mode <mode>       both, supermoves, or single-card (default: both)
  --hash-bits <bits>       Zobrist hash width: 64 or 128 (default: 64)
  --weight <number>        Weighted A* heuristic weight (default: 1)
  --refresh-ms <ms>        Live terminal refresh interval (default: 250)
  --print-solutions        Print every solved game in standard notation
  --validate-solutions     Replay every solved game with legal single-card
                           moves and fail with exit code 1 if any are invalid
  --help, -h               Show this help

Examples:
  npm run benchmark -- --microsoft-seeds
  npm run benchmark -- --microsoft-seeds --start-seed 1000 --stop-seed 2000
  npm run benchmark -- --microsoft-seeds --start-seed 1941 --games 1 --print-solutions
  npm run benchmark -- --microsoft-seeds --start-seed 1 --games 1 --validate-solutions

Unresolved games hit --max-expanded, --time-limit-ms, or the per-branch
transposition-table capacity before they could be proved solvable or
unbeatable. A table limit of 0 removes the fixed cap, but allocation is still
limited by available process memory.
Attempt-time averages include unresolved games; solve-time averages do not.
`.trim());
}

function formatInteger(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function formatGameCount(value: number): string {
  return Number.isFinite(value) ? formatInteger(value) : "continuous";
}

function formatMoveMode(mode: MoveSelectionMode): string {
  switch (mode) {
    case "both":
      return "both";
    case "supermoves":
      return "supermoves only";
    case "single-card":
      return "single-card only";
  }
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 1 : 0,
    maximumFractionDigits: value < 100 ? 1 : 0,
  });
}

function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) {
    return "disabled";
  }
  if (milliseconds === 0) {
    return "disabled";
  }
  if (milliseconds < 1_000) {
    return `${Math.round(milliseconds)} ms`;
  }
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function formatExpansionLimit(limit: number): string {
  return limit === 0 ? "disabled" : formatInteger(limit);
}

function formatTableLimit(limit: number): string {
  return limit === 0 ? "unlimited (memory-bound)" : formatInteger(limit);
}

function formatSeconds(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) {
    return "disabled";
  }
  return `${(milliseconds / 1_000).toFixed(3)} s`;
}

function formatSolvedAverage(value: number, solvedCount: number): string {
  return solvedCount === 0 ? "n/a" : value.toFixed(2);
}

function formatMoveExtreme(value: number, solvedCount: number): string {
  return solvedCount === 0 ? "n/a" : formatInteger(value);
}

function formatMoveStatistics(
  minimum: number,
  averageValue: number,
  maximum: number,
  solvedCount: number,
): string {
  if (solvedCount === 0) {
    return "n/a";
  }
  return `${formatInteger(minimum)} / ${averageValue.toFixed(2)} / ${formatInteger(maximum)}`;
}

function formatSolvedSeconds(
  milliseconds: number,
  solvedCount: number,
): string {
  return solvedCount === 0 ? "n/a" : formatSeconds(milliseconds);
}
