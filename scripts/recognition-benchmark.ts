import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer as createViteServer } from "vite";
import { validateRecognitionCorpus } from "../src/recognition/corpus";
import { parseRecognitionBenchmarkCliOptions } from "./recognition-benchmark-options";

interface BenchmarkAggregate {
  entries: number;
  completeGroundTruthEntries: number;
  exactBoards: number;
  exactBoardRate: number;
  cardAccuracy: number;
  rankAccuracy: number;
  suitAccuracy: number;
  tableauCountsExactRate: number;
  tableauCountMeanAbsoluteError: number;
  profileAccuracy: number;
  completeRecognitionRate: number;
  warningEntries: number;
  warnings: number;
  averageConfidence: number;
  meanRuntimeMs: number;
  medianRuntimeMs: number;
  p95RuntimeMs: number;
  rankConfusion: number[][];
  suitConfusion: number[][];
}

interface BenchmarkReport {
  reportSchemaVersion: string;
  corpusSchemaVersion: string;
  generatedAt: string;
  environment: {
    userAgent: string;
    browser: string;
  };
  aggregate: BenchmarkAggregate;
  profiles: Array<{
    profileId: string;
    label: string;
    aggregate: BenchmarkAggregate;
  }>;
  entries: Array<{
    groundTruth: {
      id: string;
      completeness: "complete" | "incomplete";
    };
    observation: {
      error: string | null;
      profileId: string;
      tableauCounts: number[];
      confidence: number;
      runtimeMs: number;
      warnings: string[];
      profileMethod: string;
      profileReason: string;
    };
    score: {
      exactBoard: boolean;
      cardAccuracy: number;
      correctlyPlacedCards: number;
      comparedCards: number;
      rankAccuracy: number;
      suitAccuracy: number;
      tableauCountsExact: boolean;
      profileCorrect: boolean;
      expectedProfileId: string;
      completeRecognition: boolean;
      cardMismatches: Array<{
        zone: "tableau" | "freecell" | "foundation";
        column?: number;
        row?: number;
        slot?: number;
        suit?: string;
        rank?: number;
        expected: string;
        predicted: string | null;
      }>;
    };
  }>;
}

interface BrowserBenchmarkResult {
  report: BenchmarkReport;
  diagnostics: Array<{ id: string; diagnostics: unknown }>;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        rejectPort(new Error("Could not allocate a local port."));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) {
          rejectPort(error);
        } else {
          resolvePort(port);
        }
      });
    });
  });
}

function edgeCandidates(): string[] {
  return [
    process.env.EDGE_PATH ?? "",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function findEdge(): Promise<string> {
  for (const candidate of edgeCandidates()) {
    if (await pathExists(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    "Microsoft Edge was not found. Set EDGE_PATH to an Edge executable.",
  );
}

async function waitForCdp(debugPort: number): Promise<void> {
  const deadline = Date.now() + 20_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(
        `http://127.0.0.1:${debugPort}/json/version`,
      );
      if (response.ok) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await delay(200);
  }
  throw new Error(
    `Edge DevTools endpoint did not become available: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

async function findBenchmarkPage(debugPort: number, baseUrl: string): Promise<{
  webSocketDebuggerUrl: string;
}> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `http://127.0.0.1:${debugPort}/json/list`,
    );
    const pages = (await response.json()) as Array<{
      type: string;
      url: string;
      webSocketDebuggerUrl: string;
    }>;
    const page = pages.find(
      (candidate) =>
        candidate.type === "page" &&
        candidate.url.startsWith(baseUrl) &&
        candidate.webSocketDebuggerUrl.length > 0,
    );
    if (page) {
      return page;
    }
    await delay(200);
  }
  throw new Error("The recognition benchmark page did not open in Edge.");
}

class CdpSession {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
    }
  >();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
      };
      if (!message.id || !this.pending.has(message.id)) {
        return;
      }
      const pending = this.pending.get(message.id)!;
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(
          new Error(message.error.message ?? "Chrome DevTools command failed."),
        );
      } else {
        pending.resolve(message.result);
      }
    });
  }

  static async connect(url: string): Promise<CdpSession> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener("open", () => resolveOpen(), { once: true });
      socket.addEventListener(
        "error",
        () => rejectOpen(new Error("Could not connect to Edge DevTools.")),
        { once: true },
      );
    });
    const session = new CdpSession(socket);
    await session.send("Runtime.enable");
    return session;
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolveCommand, rejectCommand) => {
      this.pending.set(id, {
        resolve: resolveCommand,
        reject: rejectCommand,
      });
    });
  }

  async evaluate<T>(
    expression: string,
    timeoutMs = 900_000,
  ): Promise<T> {
    const result = (await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      timeout: timeoutMs,
    })) as {
      result: { value?: T; description?: string };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string };
      };
    };
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          "Browser evaluation failed.",
      );
    }
    return result.result.value as T;
  }

  close(): void {
    this.socket.close();
  }
}

async function waitForBenchmarkReady(session: CdpSession): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const ready = await session.evaluate<boolean>(
        "Boolean(window.recognitionBenchmarkReady)",
        5_000,
      );
      if (ready) {
        return;
      }
    } catch {
      // Vite can still be transforming the module during the first probes.
    }
    await delay(200);
  }
  throw new Error("The browser benchmark harness did not become ready.");
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printEntryTable(report: BenchmarkReport): void {
  process.stdout.write(
    "\n| Entry | Correct | Accuracy | Exact |\n|---|---:|---:|---:|\n",
  );
  for (const { groundTruth, score } of report.entries) {
    process.stdout.write(
      `| ${groundTruth.id} | ${score.correctlyPlacedCards}/${score.comparedCards} | ${percent(
        score.cardAccuracy,
      )} | ${score.exactBoard ? "yes" : "no"} |\n`,
    );
  }
  for (const { groundTruth, observation, score } of report.entries) {
    if (score.exactBoard) {
      continue;
    }
    process.stdout.write(
      `\n${groundTruth.id}: profile ${observation.profileId}, counts ${observation.tableauCounts.join(
        ",",
      )}, detected ${score.correctlyPlacedCards}/${score.comparedCards}.\n`,
    );
    for (const mismatch of score.cardMismatches.slice(0, 8)) {
      process.stdout.write(
        `  ${mismatch.zone}${
          mismatch.column === undefined ? "" : `[${mismatch.column}]`
        }${mismatch.row === undefined ? "" : `[${mismatch.row}]`}${
          mismatch.slot === undefined ? "" : `[${mismatch.slot}]`
        }: expected ${mismatch.expected}, got ${
          mismatch.predicted ?? "unknown"
        }\n`,
      );
    }
    for (const warning of observation.warnings.slice(0, 4)) {
      process.stdout.write(`  warning: ${warning}\n`);
    }
  }
}

function markdownReport(
  report: BenchmarkReport,
  revision: string,
  branch: string,
): string {
  const aggregate = report.aggregate;
  return `# Recognition baseline

- Generated: ${report.generatedAt}
- Git revision: \`${revision}\`
- Branch: \`${branch}\`
- Corpus schema: \`${report.corpusSchemaVersion}\`
- Browser: ${report.environment.browser}

## Aggregate

| Metric | Result |
|---|---:|
| Exact boards | ${aggregate.exactBoards} / ${aggregate.completeGroundTruthEntries} (${percent(aggregate.exactBoardRate)}) |
| Card placement accuracy | ${percent(aggregate.cardAccuracy)} |
| Rank accuracy | ${percent(aggregate.rankAccuracy)} |
| Suit accuracy | ${percent(aggregate.suitAccuracy)} |
| Tableau-count exactness | ${percent(aggregate.tableauCountsExactRate)} |
| Tableau-count MAE | ${aggregate.tableauCountMeanAbsoluteError.toFixed(2)} cards |
| Source-profile accuracy | ${percent(aggregate.profileAccuracy)} |
| Complete recognition | ${percent(aggregate.completeRecognitionRate)} |
| Entries with warnings | ${aggregate.warningEntries} / ${aggregate.entries} |
| Mean runtime | ${Math.round(aggregate.meanRuntimeMs).toLocaleString()} ms |
| Median runtime | ${Math.round(aggregate.medianRuntimeMs).toLocaleString()} ms |
| P95 runtime | ${Math.round(aggregate.p95RuntimeMs).toLocaleString()} ms |

## Per profile

| Profile | Exact boards | Card accuracy | Profile accuracy | Mean runtime |
|---|---:|---:|---:|---:|
${report.profiles
  .map(
    (profile) =>
      `| ${profile.label} | ${profile.aggregate.exactBoards} / ${profile.aggregate.completeGroundTruthEntries} (${percent(profile.aggregate.exactBoardRate)}) | ${percent(profile.aggregate.cardAccuracy)} | ${percent(profile.aggregate.profileAccuracy)} | ${Math.round(profile.aggregate.meanRuntimeMs).toLocaleString()} ms |`,
  )
  .join("\n")}

## Per image

| Entry | Exact | Cards | Rank | Suit | Tableau counts | Profile | Evidence | Complete | Confidence | Runtime |
|---|---:|---:|---:|---:|---:|---|---|---|---:|---:|---:|
${report.entries
  .map(
    ({ groundTruth, observation, score }) =>
      `| ${groundTruth.id} | ${score.exactBoard ? "yes" : "no"} | ${score.correctlyPlacedCards}/${score.comparedCards} (${percent(score.cardAccuracy)}) | ${percent(score.rankAccuracy)} | ${percent(score.suitAccuracy)} | ${score.tableauCountsExact ? "exact" : observation.tableauCounts.join("·")} | ${score.profileCorrect ? "correct" : `${observation.profileId} (wanted ${score.expectedProfileId})`} | ${observation.profileMethod}: ${observation.profileReason.replaceAll("|", "\\|")} | ${score.completeRecognition ? "yes" : "no"} | ${percent(observation.confidence)} | ${Math.round(observation.runtimeMs).toLocaleString()} ms |`,
  )
  .join("\n")}

## Entries below the 98% exact-board target

${(() => {
  const belowTarget = report.entries.filter(
    ({ groundTruth, score }) =>
      groundTruth.completeness === "complete" && !score.exactBoard,
  );
  return belowTarget.length === 0
    ? "None. Every complete corpus entry produced the exact board."
    : belowTarget
        .map(
          ({ groundTruth, observation, score }) =>
            `- \`${groundTruth.id}\`: ${score.correctlyPlacedCards}/${score.comparedCards} cards; ${observation.error ?? observation.warnings[0] ?? (score.cardMismatches[0] ? `first mismatch expected ${score.cardMismatches[0].expected}, got ${score.cardMismatches[0].predicted ?? "unknown"}` : "no diagnostic detail")}.`,
        )
        .join("\n");
})()}

## Notes

- Ground-truth tableau columns are bottom-to-top.
- Ground-truth foundations are rank-ascending and indexed C, D, H, S.
- Rank and suit accuracies are measured at the expected card location; unknown
  predictions are excluded from those confusion denominators but still count
  as placement errors.
- Registered column, tableau-top, stack-center, foundation, and free-cell
  anchor evidence plus refined crop rectangles and per-cell predictions are
  stored in the JSON report beside this summary.
`;
}

async function gitValue(args: string[]): Promise<string> {
  return await new Promise((resolveValue, rejectValue) => {
    const child = spawn("git", args, { windowsHide: true });
    let output = "";
    let errorOutput = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      errorOutput += String(chunk);
    });
    child.once("error", rejectValue);
    child.once("exit", (code) => {
      if (code === 0) {
        resolveValue(output.trim());
      } else {
        rejectValue(new Error(errorOutput.trim() || `git exited with ${code}`));
      }
    });
  });
}

async function main(): Promise<void> {
  const cli = parseRecognitionBenchmarkCliOptions(process.argv.slice(2));
  const root = resolve(import.meta.dirname, "..");
  const corpusPath = join(root, "public", "recognition", "corpus.v1.json");
  const corpus = validateRecognitionCorpus(
    JSON.parse(await readFile(corpusPath, "utf8")),
  );
  if (!corpus.valid || !corpus.corpus) {
    throw new Error(
      `Recognition corpus is invalid:\n${corpus.errors.join("\n")}`,
    );
  }
  const expectedEntryCount =
    cli.filter === null
      ? corpus.corpus.entries.length
      : corpus.corpus.entries.filter((entry) => entry.id.includes(cli.filter!))
          .length;
  if (expectedEntryCount === 0) {
    throw new Error(
      `No recognition corpus entry id contains ${JSON.stringify(cli.filter)}.`,
    );
  }

  const serverPort = await freePort();
  const vite = await createViteServer({
    root,
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: serverPort,
      strictPort: true,
    },
  });
  await vite.listen();
  const baseUrl = `http://127.0.0.1:${serverPort}`;
  const benchmarkUrl = `${baseUrl}/recognition-benchmark.html`;
  const debugPort = await freePort();
  const profileDirectory = await mkdtemp(
    join(tmpdir(), "freecell-recognition-benchmark-"),
  );
  const edgePath = await findEdge();
  let edge: ChildProcessWithoutNullStreams | null = null;
  let session: CdpSession | null = null;

  try {
    edge = spawn(
      edgePath,
      [
        "--headless=new",
        "--disable-gpu",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profileDirectory}`,
        "--window-size=1440,1200",
        benchmarkUrl,
      ],
      {
        stdio: "pipe",
        windowsHide: true,
      },
    );
    await waitForCdp(debugPort);
    const page = await findBenchmarkPage(debugPort, baseUrl);
    session = await CdpSession.connect(page.webSocketDebuggerUrl);
    await waitForBenchmarkReady(session);
    process.stdout.write(
      `Running ${expectedEntryCount} recognition corpus entries in Edge...\n`,
    );
    const benchmarkExpression =
      cli.filter === null
        ? "window.runRecognitionBenchmark({ diagnostics: true })"
        : `window.runRecognitionBenchmark({ diagnostics: true, filter: ${JSON.stringify(
            cli.filter,
          )} })`;
    const result = await session.evaluate<BrowserBenchmarkResult>(
      benchmarkExpression,
    );
    if (
      !result ||
      !result.report ||
      result.report.entries.length !== expectedEntryCount
    ) {
      throw new Error("The browser returned an incomplete benchmark result.");
    }
    const diagnosticDom = await session.evaluate<{
      overlays: number;
      geometryRects: number;
      anchorMarkers: number;
      cropRects: number;
      summaries: number;
    }>(
      `({
        overlays: document.querySelectorAll(".diagnostic-image svg").length,
        geometryRects: document.querySelectorAll(".geometry-rect").length,
        anchorMarkers: document.querySelectorAll(".registration-anchor").length,
        cropRects: document.querySelectorAll(".crop-rect, .crop-missing").length,
        summaries: document.querySelectorAll("#summary .metric-grid > div").length
      })`,
      10_000,
    );
    if (
      diagnosticDom.overlays !== expectedEntryCount ||
      diagnosticDom.geometryRects === 0 ||
      diagnosticDom.anchorMarkers === 0 ||
      diagnosticDom.summaries === 0
    ) {
      throw new Error(
        `The browser diagnostics overlay did not render correctly: ${JSON.stringify(
          diagnosticDom,
        )}`,
      );
    }

    printEntryTable(result.report);
    if (cli.write) {
      const revision = await gitValue(["rev-parse", "HEAD"]);
      const branch = await gitValue(["rev-parse", "--abbrev-ref", "HEAD"]);
      const coverageDirectory = join(root, "coverage");
      await mkdir(coverageDirectory, { recursive: true });
      const reportPayload = {
        runSchemaVersion: "freecell-recognition-baseline-run/v1",
        revision,
        branch,
        corpusPath: "public/recognition/corpus.v1.json",
        corpusSchema: corpus.corpus,
        report: result.report,
        diagnostics: result.diagnostics,
        diagnosticDom,
      };
      await writeFile(
        join(coverageDirectory, "recognition-baseline.json"),
        `${JSON.stringify(reportPayload, null, 2)}\n`,
        "utf8",
      );
      await writeFile(
        join(coverageDirectory, "recognition-baseline.md"),
        markdownReport(result.report, revision, branch),
        "utf8",
      );
      process.stdout.write(
        `Saved coverage/recognition-baseline.json and coverage/recognition-baseline.md\n`,
      );
    } else {
      process.stdout.write("Skipped writing coverage/ (--no-write).\n");
    }
    process.stdout.write(
      `Exact boards: ${result.report.aggregate.exactBoards}/${result.report.aggregate.completeGroundTruthEntries}; card accuracy ${percent(
        result.report.aggregate.cardAccuracy,
      )}; profile accuracy ${percent(
        result.report.aggregate.profileAccuracy,
      )}\n`,
    );
    if (result.report.aggregate.exactBoardRate < 0.98) {
      process.stdout.write(
        `Target: below 98% exact-board rate; see the per-entry exceptions in coverage/recognition-baseline.md.\n`,
      );
    } else {
      process.stdout.write("Target: 98% exact-board rate met.\n");
    }
  } finally {
    session?.close();
    if (edge && edge.exitCode === null) {
      edge.kill();
      await Promise.race([
        new Promise((resolveExit) => edge!.once("exit", resolveExit)),
        delay(3_000),
      ]);
    }
    await vite.close();
    await rm(profileDirectory, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
