import { randomSeed } from "../src/solver/cards";
import {
  BenchmarkAccumulator,
  solveRandomGame,
  type BenchmarkSummary,
  type MoveMode,
} from "../src/solver/benchmark";
import type { SearchProgress } from "../src/solver/search";

interface CliOptions {
  games: number;
  maxExpanded: number;
  timeLimitMs: number;
  weight: number;
  seed: number;
  refreshMs: number;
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
let renderedLineLength = 0;

process.on("SIGINT", () => {
  if (skipping) {
    process.exit(130);
  }
  skipping = true;
  process.stdout.write("\n");
  renderLive();
});

console.log("FreeCell random-game benchmark");
console.log(
  `Games: ${options.games === 0 ? "continuous" : formatInteger(options.games)} | ` +
    `max expansions/game: ${formatInteger(options.maxExpanded)} | ` +
    `time limit/game: ${formatDuration(options.timeLimitMs)} | ` +
    `base seed: ${options.seed}`,
);
console.log("Press Ctrl+C to stop and print final statistics.");
console.log("");

let gameIndex = 0;
while (!skipping && (options.games === 0 || gameIndex < options.games)) {
  const seed = (options.seed + gameIndex) >>> 0;
  const deadline = options.timeLimitMs === 0
    ? Number.POSITIVE_INFINITY
    : Date.now() + options.timeLimitMs;

  const result = solveRandomGame(seed, {
    maxExpanded: options.maxExpanded,
    weight: options.weight,
    deadline,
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
  renderLive();

  // Let Node deliver Ctrl+C and process any pending terminal events.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

const summary = accumulator.summary;
if (renderedLineLength > 0 && process.stdout.isTTY) {
  process.stdout.write("\r\x1b[2K");
}
console.log("");
printSummary(summary, Date.now() - startedAt);

function renderLive(
  seed?: number,
  mode?: MoveMode,
  progress?: SearchProgress,
): void {
  const summary = accumulator.summary;
  const current = seed === undefined
    ? ""
    : ` | searching ${seed} ${mode === "with-supermoves" ? "with" : "without"} supermoves ` +
      `(${formatNumber(progress?.expanded ?? 0)} states)`;
  const line =
    `Games ${formatInteger(summary.games)} | ` +
    `solvable ${formatInteger(summary.solvable)} (${summary.solvablePercent.toFixed(2)}%) | ` +
    `unbeatable ${formatInteger(summary.unbeatable)} (${summary.unbeatablePercent.toFixed(2)}%) | ` +
    `unresolved ${formatInteger(summary.unresolved)} | ` +
    `avg states ${formatNumber(summary.averageStatesSeenWithSupermoves)}/` +
    `${formatNumber(summary.averageStatesSeenWithoutSupermoves)} | ` +
    `moves ${summary.averageSupermoveMoveCount.toFixed(2)}/${summary.averageSingleCardMoveCount.toFixed(2)} | ` +
    `avg solve ${formatDuration(summary.averageSolveTimeWithSupermovesMs)}/` +
    `${formatDuration(summary.averageSolveTimeWithoutSupermovesMs)}` +
    current;

  if (process.stdout.isTTY) {
    const now = Date.now();
    if (now - lastRenderAt < options.refreshMs) {
      return;
    }
    lastRenderAt = now;
    const padding = " ".repeat(Math.max(0, renderedLineLength - line.length));
    process.stdout.write(`\r\x1b[2K${line}${padding}`);
    renderedLineLength = line.length;
    return;
  }

  console.log(
    `games=${summary.games} solvable=${summary.solvable} unbeatable=${summary.unbeatable} ` +
      `unresolved=${summary.unresolved} ` +
      `avg_states_super=${summary.averageStatesSeenWithSupermoves.toFixed(2)} ` +
      `avg_states_single=${summary.averageStatesSeenWithoutSupermoves.toFixed(2)} ` +
      `avg_moves_super=${summary.averageSupermoveMoveCount.toFixed(2)} ` +
      `avg_moves_single=${summary.averageSingleCardMoveCount.toFixed(2)} ` +
      `avg_solve_ms_super=${summary.averageSolveTimeWithSupermovesMs.toFixed(2)} ` +
      `avg_solve_ms_single=${summary.averageSolveTimeWithoutSupermovesMs.toFixed(2)}`,
  );
}

function printSummary(summary: BenchmarkSummary, elapsedMs: number): void {
  console.log("Final statistics");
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
    `Unresolved (search limit reached): ${formatInteger(summary.unresolved)} / ` +
      `${formatInteger(summary.games)} (${summary.unresolvedPercent.toFixed(2)}%)`,
  );
  console.log(
    `Average states seen per game (with / without supermoves): ` +
      `${formatNumber(summary.averageStatesSeenWithSupermoves)} / ` +
      `${formatNumber(summary.averageStatesSeenWithoutSupermoves)}`,
  );
  console.log(
    `Average moves (with / without supermoves, solved games): ` +
      `${summary.averageSupermoveMoveCount.toFixed(2)} / ` +
      `${summary.averageSingleCardMoveCount.toFixed(2)}`,
  );
  console.log(
    `Solved by mode (with / without supermoves): ` +
      `${formatInteger(summary.solvedWithSupermoves)} / ` +
      `${formatInteger(summary.solvedWithoutSupermoves)}`,
  );
  console.log(
    `Average time taken to solve (with / without supermoves): ` +
      `${formatDuration(summary.averageSolveTimeWithSupermovesMs)} / ` +
      `${formatDuration(summary.averageSolveTimeWithoutSupermovesMs)}`,
  );
  console.log(
    `Average attempt time per mode (all games): ` +
      `${formatDuration(summary.averageAttemptTimeWithSupermovesMs)} / ` +
      `${formatDuration(summary.averageAttemptTimeWithoutSupermovesMs)}`,
  );
  console.log(`Benchmark wall time: ${formatDuration(elapsedMs)}`);
}

function parseArgs(args: string[]): CliOptions {
  const parsed: CliOptions = {
    games: 0,
    maxExpanded: 500_000,
    timeLimitMs: 180_000,
    weight: 1.28,
    seed: randomSeed(),
    refreshMs: 250,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const value = args[index + 1];

    switch (argument) {
      case "--games":
        parsed.games = parseNonNegativeInteger("--games", value);
        index += 1;
        break;
      case "--max-expanded":
        parsed.maxExpanded = parsePositiveInteger("--max-expanded", value);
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
      case "--seed":
        parsed.seed = parseUint32("--seed", value);
        index += 1;
        break;
      case "--refresh-ms":
        parsed.refreshMs = parsePositiveInteger("--refresh-ms", value);
        index += 1;
        break;
      case "--help":
      case "-h":
        parsed.help = true;
        break;
      default:
        throw new Error(`Unknown argument "${argument}". Use --help for options.`);
    }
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

function printHelp(): void {
  console.log(`
Usage: npm run benchmark -- [options]

Runs random full FreeCell deals without the browser UI. The default is
continuous operation; stop with Ctrl+C to print the accumulated statistics.

Options:
  --games <count>          Stop after this many games (default: continuous)
  --seed <uint32>          Base deal seed (default: random)
  --max-expanded <count>   Search-state cap per game (default: 500000)
  --time-limit-ms <ms>     Per-game time limit; 0 disables it (default: 180000)
  --weight <number>        Weighted A* heuristic weight (default: 1.28)
  --refresh-ms <ms>        Live terminal refresh interval (default: 250)
  --help, -h               Show this help
`.trim());
}

function formatInteger(value: number): string {
  return Math.round(value).toLocaleString("en-US");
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
  if (milliseconds < 1_000) {
    return `${Math.round(milliseconds)} ms`;
  }
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}
