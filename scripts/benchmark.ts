import { randomSeed } from "../src/solver/cards";
import {
  BenchmarkAccumulator,
  type BenchmarkSummary,
  type MoveMode,
  type MoveSelectionMode,
} from "../src/solver/benchmark";
import type { HashBits } from "../src/solver/zobrist";
import { defaultThreadCount, type NodeParallelProgress } from "./node-parallel";
import { solveRandomGameThreaded } from "./threaded-benchmark";

interface CliOptions {
  games: number;
  maxExpanded: number;
  timeLimitMs: number;
  weight: number;
  optimal: boolean;
  moveMode: MoveSelectionMode;
  hashBits: HashBits;
  seed: number;
  threads: number;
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
let renderedLineCount = 0;

process.on("SIGINT", () => {
  if (skipping) {
    process.exit(130);
  }
  skipping = true;
  renderLive();
});

console.log("FreeCell random-game benchmark");
console.log(
  `Games: ${options.games === 0 ? "continuous" : formatInteger(options.games)} | ` +
    `threads/game: ${formatInteger(options.threads)} | ` +
    `max expansions/branch: ${formatExpansionLimit(options.maxExpanded)} | ` +
    `time limit/mode: ${formatDuration(options.timeLimitMs)} | ` +
    `search: ${options.optimal ? "optimal" : "weighted"} | ` +
    `hash: ${options.hashBits}-bit | ` +
    `move modes: ${formatMoveMode(options.moveMode)} | ` +
    `base seed: ${options.seed}`,
);
console.log("Press Ctrl+C to stop and print final statistics.");
console.log("");

let gameIndex = 0;
while (!skipping && (options.games === 0 || gameIndex < options.games)) {
  const seed = (options.seed + gameIndex) >>> 0;

  const result = await solveRandomGameThreaded(seed, {
    threads: options.threads,
    maxExpanded: options.maxExpanded,
    weight: options.weight,
    optimal: options.optimal,
    moveMode: options.moveMode,
    hashBits: options.hashBits,
    timeLimitMs: options.timeLimitMs,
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
  renderLive();

  // Let Node deliver Ctrl+C and process any pending terminal events.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

const summary = accumulator.summary;
clearLive();
console.log("");
printSummary(summary, Date.now() - startedAt);

function renderLive(
  seed?: number,
  mode?: MoveMode,
  progress?: NodeParallelProgress,
): void {
  const summary = accumulator.summary;
  const hasSupermoves = options.moveMode !== "single-card";
  const hasSingleCard = options.moveMode !== "supermoves";
  const current = seed === undefined
    ? ["Current: waiting for next deal", ""]
    : [
        `Current: seed ${seed} (${mode === "with-supermoves" ? "with" : "without"} supermoves)`,
        `Progress: ${formatNumber(progress?.expanded ?? 0)} expanded | ` +
          `${formatInteger(progress?.workers ?? options.threads)} workers | ` +
          `${formatSeconds(progress?.elapsedMs ?? 0)} elapsed`,
      ];
  const lines = [
    `Games completed: ${formatInteger(summary.games)} | ` +
      `solvable: ${formatInteger(summary.solvable)} (${summary.solvablePercent.toFixed(2)}%)`,
    `Unbeatable: ${formatInteger(summary.unbeatable)} (${summary.unbeatablePercent.toFixed(2)}%) | ` +
      `unresolved/limit: ${formatInteger(summary.unresolved)}`,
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
      ? `Avg moves (with/without): ` +
        `${formatSolvedAverage(summary.averageSupermoveMoveCount, summary.solvedWithSupermoves)} / ` +
        `${formatSolvedAverage(summary.averageSingleCardMoveCount, summary.solvedWithoutSupermoves)} | ` +
        `solve: ${formatSolvedSeconds(summary.averageSolveTimeWithSupermovesMs, summary.solvedWithSupermoves)} / ` +
        `${formatSolvedSeconds(summary.averageSolveTimeWithoutSupermovesMs, summary.solvedWithoutSupermoves)}`
      : `Avg moves (${options.moveMode}): ` +
        `${formatSolvedAverage(
          hasSupermoves
            ? summary.averageSupermoveMoveCount
            : summary.averageSingleCardMoveCount,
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
              `avg_moves_super=${formatSolvedAverage(summary.averageSupermoveMoveCount, summary.solvedWithSupermoves)}`,
              `avg_solve_s_super=${formatSolvedSeconds(summary.averageSolveTimeWithSupermovesMs, summary.solvedWithSupermoves)}`,
            ]
          : []),
        ...(hasSingleCard
          ? [
              `avg_states_single=${summary.averageStatesSeenWithoutSupermoves.toFixed(2)}`,
              `avg_moves_single=${formatSolvedAverage(summary.averageSingleCardMoveCount, summary.solvedWithoutSupermoves)}`,
              `avg_solve_s_single=${formatSolvedSeconds(summary.averageSolveTimeWithoutSupermovesMs, summary.solvedWithoutSupermoves)}`,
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

function printSummary(summary: BenchmarkSummary, elapsedMs: number): void {
  const hasSupermoves = options.moveMode !== "single-card";
  const hasSingleCard = options.moveMode !== "supermoves";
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
    `Unresolved (hit --max-expanded or --time-limit-ms before proving ` +
      `solvable/unbeatable): ${formatInteger(summary.unresolved)} / ` +
      `${formatInteger(summary.games)} (${summary.unresolvedPercent.toFixed(2)}%)`,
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
      ? `Average moves (with / without supermoves, solved games): ` +
        `${formatSolvedAverage(summary.averageSupermoveMoveCount, summary.solvedWithSupermoves)} / ` +
        `${formatSolvedAverage(summary.averageSingleCardMoveCount, summary.solvedWithoutSupermoves)}`
      : `Average moves (${options.moveMode}, solved games): ` +
        `${formatSolvedAverage(
          hasSupermoves
            ? summary.averageSupermoveMoveCount
            : summary.averageSingleCardMoveCount,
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
  console.log(`Benchmark wall time: ${formatSeconds(elapsedMs)}`);
}

function parseArgs(args: string[]): CliOptions {
  const parsed: CliOptions = {
    games: 0,
    maxExpanded: 500_000,
    timeLimitMs: 180_000,
    weight: 1.28,
    optimal: false,
    moveMode: "both",
    hashBits: 64,
    seed: randomSeed(),
    threads: defaultThreadCount(),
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
        parsed.maxExpanded = parseNonNegativeInteger("--max-expanded", value);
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

Runs random full FreeCell deals without the browser UI. The default is
continuous operation; stop with Ctrl+C to print the accumulated statistics.

Options:
  --games <count>          Stop after this many games (default: continuous)
  --seed <uint32>          Base deal seed (default: random)
  --threads <count>        Worker threads per solution (default: CPU count)
  --max-expanded <count>   Expansion cap per branch; 0 disables it (default: 500000)
  --time-limit-ms <ms>     Time limit per search mode; 0 disables it (default: 180000)
  --optimal                Prove a minimum-move solution (slower; ignores --weight)
  --move-mode <mode>       both, supermoves, or single-card (default: both)
  --hash-bits <bits>       Zobrist hash width: 64 or 128 (default: 64)
  --weight <number>        Weighted A* heuristic weight (default: 1.28)
  --refresh-ms <ms>        Live terminal refresh interval (default: 250)
  --help, -h               Show this help

Unresolved games hit either search limit before they could be proved solvable
or unbeatable. Attempt-time averages include them; solve-time averages do not.
`.trim());
}

function formatInteger(value: number): string {
  return Math.round(value).toLocaleString("en-US");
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

function formatSeconds(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) {
    return "disabled";
  }
  return `${(milliseconds / 1_000).toFixed(3)} s`;
}

function formatSolvedAverage(value: number, solvedCount: number): string {
  return solvedCount === 0 ? "n/a" : value.toFixed(2);
}

function formatSolvedSeconds(
  milliseconds: number,
  solvedCount: number,
): string {
  return solvedCount === 0 ? "n/a" : formatSeconds(milliseconds);
}
