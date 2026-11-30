import { advanceFoundations } from "../src/solver/moves";
import { solveFromState } from "../src/solver/search";
import { GameState } from "../src/solver/state";
import type { HashBits } from "../src/solver/zobrist";

interface Options {
  games: number;
  maxExpanded: number;
  optimal: boolean;
  rounds: number;
  seed: number;
}

interface WidthStats {
  games: number;
  solved: number;
  exhausted: number;
  limited: number;
  elapsedMs: number;
  setupMs: number;
  statesSeen: number;
  maxStatesSeen: number;
  hashCollisions: number;
  expanded: number;
  generated: number;
  moves: number;
  samples: number[];
}

const options = parseArgs(process.argv.slice(2));
const stats: Record<HashBits, WidthStats> = {
  64: emptyStats(),
  128: emptyStats(),
};

console.log(
  `Hash-width benchmark: ${options.games} games x ${options.rounds} rounds | ` +
    `${options.optimal ? "optimal" : "weighted"} search | ` +
    `max expansions: ${options.maxExpanded === 0 ? "disabled" : options.maxExpanded.toLocaleString("en-US")} | ` +
    `seed: ${options.seed}`,
);

for (const width of [64, 128] as const) {
  runGame(options.seed, width, stats[width], false);
}

for (let round = 0; round < options.rounds; round += 1) {
  for (let index = 0; index < options.games; index += 1) {
    const widths =
      (round + index) % 2 === 0
        ? [64, 128] as const
        : [128, 64] as const;
    for (const width of widths) {
      runGame(options.seed + index, width, stats[width], true);
    }
  }
}

printStats(64, stats[64]);
printStats(128, stats[128]);
printComparison(stats[64], stats[128]);

function runGame(
  seed: number,
  width: HashBits,
  target: WidthStats,
  record: boolean,
): void {
  const setupStartedAt = performance.now();
  const state = GameState.fromDeal(seed, width);
  const setupMs = performance.now() - setupStartedAt;

  const solveStartedAt = performance.now();
  const prefixMoves = advanceFoundations(state);
  const result = solveFromState(state, {
    maxExpanded: options.maxExpanded,
    deadline: Number.POSITIVE_INFINITY,
    optimal: options.optimal,
    supermoves: true,
  });
  const elapsedMs = performance.now() - solveStartedAt;

  if (!record) {
    return;
  }
  target.games += 1;
  target.solved += result.status === "solved" ? 1 : 0;
  target.exhausted += result.status === "exhausted" ? 1 : 0;
  target.limited += result.status === "limit" ? 1 : 0;
  target.elapsedMs += elapsedMs;
  target.setupMs += setupMs;
  target.statesSeen += result.statesSeen;
  target.maxStatesSeen = Math.max(target.maxStatesSeen, result.statesSeen);
  target.hashCollisions += result.hashCollisions;
  target.expanded += result.expanded;
  target.generated += result.generated;
  target.moves += prefixMoves.length + result.moves.length;
  target.samples.push(elapsedMs);
}

function emptyStats(): WidthStats {
  return {
    games: 0,
    solved: 0,
    exhausted: 0,
    limited: 0,
    elapsedMs: 0,
    setupMs: 0,
    statesSeen: 0,
    maxStatesSeen: 0,
    hashCollisions: 0,
    expanded: 0,
    generated: 0,
    moves: 0,
    samples: [],
  };
}

function printStats(width: HashBits, stats: WidthStats): void {
  const sortedSamples = [...stats.samples].sort((a, b) => a - b);
  const median = sortedSamples[Math.floor(sortedSamples.length / 2)] ?? 0;
  console.log(
    `${width}-bit: ${stats.games} games | ` +
      `${stats.solved} solved / ${stats.exhausted} exhausted / ${stats.limited} limited | ` +
      `${formatMs(stats.elapsedMs)} total | ` +
      `${formatMs(stats.elapsedMs / stats.games)} average | ` +
      `${formatMs(median)} median | ` +
      `${formatMs(stats.setupMs / stats.games)} hash setup | ` +
      `${formatNumber(stats.expanded / stats.games)} expansions | ` +
      `${formatNumber(stats.statesSeen / stats.games)} states | ` +
      `${formatNumber(stats.maxStatesSeen)} max states | ` +
      `${formatNumber(stats.hashCollisions)} 64-bit collisions avoided | ` +
      `${formatNumber(stats.moves / stats.games)} moves`,
  );
}

function printComparison(left: WidthStats, right: WidthStats): void {
  const timeDelta = percentChange(left.elapsedMs, right.elapsedMs);
  const setupDelta = percentChange(left.setupMs, right.setupMs);
  const expansionDelta = percentChange(left.expanded, right.expanded);
  const stateDelta = percentChange(left.statesSeen, right.statesSeen);

  console.log("");
  console.log(`128-bit vs 64-bit: ${formatSignedPercent(timeDelta)} solve time, ` +
    `${formatSignedPercent(setupDelta)} hash setup, ` +
    `${formatSignedPercent(expansionDelta)} expansions, ` +
    `${formatSignedPercent(stateDelta)} states`);
}

function parseArgs(args: string[]): Options {
  const parsed: Options = {
    games: 100,
    maxExpanded: 0,
    optimal: false,
    rounds: 3,
    seed: 12345,
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const value = args[index + 1];
    switch (argument) {
      case "--games":
        parsed.games = parsePositiveInteger("--games", value);
        index += 1;
        break;
      case "--rounds":
        parsed.rounds = parsePositiveInteger("--rounds", value);
        index += 1;
        break;
      case "--max-expanded":
        parsed.maxExpanded = parseNonNegativeInteger("--max-expanded", value);
        index += 1;
        break;
      case "--optimal":
        parsed.optimal = true;
        break;
      case "--seed":
        parsed.seed = parseNonNegativeInteger("--seed", value);
        index += 1;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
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

function printHelp(): void {
  console.log(`
Usage: npm run benchmark:hash -- [options]

Runs identical single-thread searches with 64-bit and 128-bit Zobrist keys.
Warm-up runs are excluded, and adjacent runs alternate width order to reduce bias.

Options:
  --games <count>        Games per width per round (default: 100)
  --rounds <count>       Measurement rounds (default: 3)
  --max-expanded <count> Expansion cap per search; 0 disables it (default: 0)
  --optimal              Use optimal A* instead of weighted A*
  --seed <uint32>        Base deal seed (default: 12345)
  --help, -h             Show this help
`.trim());
}

function percentChange(from: number, to: number): number {
  return from === 0 ? 0 : ((to - from) / from) * 100;
}

function formatSignedPercent(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 1 : 0,
    maximumFractionDigits: value < 100 ? 1 : 0,
  });
}

function formatMs(value: number): string {
  return `${value.toFixed(2)} ms`;
}
