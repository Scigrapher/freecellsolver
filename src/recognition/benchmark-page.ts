import "./benchmark-page.css";
import {
  runRecognitionBaseline,
  type RecognitionBenchmarkRun,
} from "./benchmark";
import type {
  RecognitionCropDiagnostic,
  RecognitionDiagnosticsSnapshot,
} from "../ui/recognition-diagnostics";
import type { RecognitionCorpusEntry } from "./corpus";

interface BenchmarkApiOptions {
  diagnostics?: boolean;
  filter?: string;
}

interface BenchmarkApiResult {
  report: RecognitionBenchmarkRun["report"];
  diagnostics: Array<{
    id: string;
    diagnostics: RecognitionDiagnosticsSnapshot | null;
  }>;
}

declare global {
  interface Window {
    recognitionBenchmarkReady: boolean;
    runRecognitionBenchmark: (
      options?: BenchmarkApiOptions,
    ) => Promise<BenchmarkApiResult>;
  }
}

const statusElement = document.querySelector<HTMLElement>("#status")!;
const summaryElement = document.querySelector<HTMLElement>("#summary")!;
const resultsElement = document.querySelector<HTMLElement>("#results")!;
const runButton = document.querySelector<HTMLButtonElement>("#run-benchmark")!;
const diagnosticsCheckbox = document.querySelector<HTMLInputElement>(
  "#collect-diagnostics",
)!;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function milliseconds(value: number): string {
  return `${Math.round(value).toLocaleString()} ms`;
}

function renderSummary(run: RecognitionBenchmarkRun): void {
  const aggregate = run.report.aggregate;
  const profileRows = run.report.profiles
    .map(
      (profile) => `
        <tr>
          <td>${escapeHtml(profile.label)}</td>
          <td>${profile.aggregate.exactBoards} / ${profile.aggregate.completeGroundTruthEntries}</td>
          <td>${percent(profile.aggregate.exactBoardRate)}</td>
          <td>${percent(profile.aggregate.cardAccuracy)}</td>
          <td>${percent(profile.aggregate.profileAccuracy)}</td>
          <td>${milliseconds(profile.aggregate.meanRuntimeMs)}</td>
        </tr>
      `,
    )
    .join("");
  summaryElement.hidden = false;
  summaryElement.innerHTML = `
    <h2>Baseline summary</h2>
    <div class="metric-grid">
      <div><span>Exact boards</span><strong>${aggregate.exactBoards} / ${aggregate.completeGroundTruthEntries}</strong></div>
      <div><span>Exact-board rate</span><strong>${percent(aggregate.exactBoardRate)}</strong></div>
      <div><span>Card placement accuracy</span><strong>${percent(aggregate.cardAccuracy)}</strong></div>
      <div><span>Rank accuracy</span><strong>${percent(aggregate.rankAccuracy)}</strong></div>
      <div><span>Suit accuracy</span><strong>${percent(aggregate.suitAccuracy)}</strong></div>
      <div><span>Tableau-count exactness</span><strong>${percent(aggregate.tableauCountsExactRate)}</strong></div>
      <div><span>Profile accuracy</span><strong>${percent(aggregate.profileAccuracy)}</strong></div>
      <div><span>Complete recognition</span><strong>${percent(aggregate.completeRecognitionRate)}</strong></div>
      <div><span>Mean runtime</span><strong>${milliseconds(aggregate.meanRuntimeMs)}</strong></div>
      <div><span>P95 runtime</span><strong>${milliseconds(aggregate.p95RuntimeMs)}</strong></div>
    </div>
    <h2>Per-profile results</h2>
    <div class="table-scroll">
      <table>
        <thead>
          <tr><th>Profile</th><th>Exact</th><th>Exact rate</th><th>Card accuracy</th><th>Profile accuracy</th><th>Mean runtime</th></tr>
        </thead>
        <tbody>${profileRows}</tbody>
      </table>
    </div>
  `;
}

function cropTitle(crop: RecognitionCropDiagnostic): string {
  const details = [
    crop.kind,
    crop.column === undefined ? "" : `column ${crop.column + 1}`,
    crop.row === undefined ? "" : `row ${crop.row + 1}`,
    crop.slot === undefined ? "" : `slot ${crop.slot + 1}`,
    crop.prediction?.card ?? "no card",
    crop.prediction
      ? `${Math.round(crop.prediction.confidence * 100)}% confidence`
      : "",
  ].filter(Boolean);
  return details.join(" · ");
}

function renderDiagnosticOverlay(
  entry: RecognitionCorpusEntry,
  diagnostics: RecognitionDiagnosticsSnapshot,
): string {
  const geometryRects = diagnostics.geometry.flatMap((geometry) =>
    geometry.rects.map(
      (rect, index) => `
        <rect
          class="geometry-rect geometry-${geometry.kind}"
          x="${rect.x}"
          y="${rect.y}"
          width="${rect.width}"
          height="${rect.height}"
        >
          <title>${escapeHtml(`${geometry.kind} ${index + 1}`)}</title>
        </rect>
      `,
    ),
  );
  const cropRects = diagnostics.crops.map((crop) => {
    const className =
      crop.prediction?.card === null
        ? "crop-rect crop-missing"
        : "crop-rect";
    return `
      <rect
        class="${className}"
        x="${crop.rect.x}"
        y="${crop.rect.y}"
        width="${crop.rect.width}"
        height="${crop.rect.height}"
      >
        <title>${escapeHtml(cropTitle(crop))}</title>
      </rect>
    `;
  });
  const anchorMarkers = (diagnostics.anchors ?? []).map((anchor) => `
    <circle
      class="registration-anchor anchor-${anchor.kind}"
      cx="${anchor.rect.x + anchor.rect.width / 2}"
      cy="${anchor.rect.y + anchor.rect.height / 2}"
      r="${Math.max(3, Math.max(anchor.rect.width, anchor.rect.height) / 2)}"
    >
      <title>${escapeHtml(
        `${anchor.kind} · ${Math.round(anchor.confidence * 100)}% · ${anchor.method}`,
      )}</title>
    </circle>
  `);
  const imageUrl = new URL(
    entry.image,
    new URL("/recognition/corpus.v1.json", document.baseURI),
  ).href;
  return `
    <div class="diagnostic-image">
      <img
        src="${escapeHtml(imageUrl)}"
        width="${entry.imageWidth}"
        height="${entry.imageHeight}"
        alt="Screenshot for ${escapeHtml(entry.id)}"
      />
      <svg
        viewBox="0 0 ${entry.imageWidth} ${entry.imageHeight}"
        preserveAspectRatio="none"
        aria-label="Detected geometry and crop overlay"
      >
        ${geometryRects.join("")}
        ${cropRects.join("")}
        ${anchorMarkers.join("")}
      </svg>
    </div>
  `;
}

function renderCropTable(
  diagnostics: RecognitionDiagnosticsSnapshot,
): string {
  return `
    <details>
      <summary>Detected crops and predictions (${diagnostics.crops.length})</summary>
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>Kind</th><th>Cell</th><th>Prediction</th><th>Confidence</th><th>Decision</th><th>Top alternatives</th></tr>
          </thead>
          <tbody>
            ${diagnostics.crops
              .map(
                (crop) => `
                  <tr>
                    <td>${escapeHtml(crop.kind)}</td>
                    <td>${escapeHtml(
                      [
                        crop.column === undefined
                          ? ""
                          : `C${crop.column + 1}`,
                        crop.row === undefined
                          ? ""
                          : `R${crop.row + 1}`,
                        crop.slot === undefined
                          ? ""
                          : `S${crop.slot + 1}`,
                      ]
                        .filter(Boolean)
                        .join(" "),
                    )}</td>
                    <td>${escapeHtml(crop.prediction?.card ?? "unknown")}</td>
                    <td>${crop.prediction ? percent(crop.prediction.confidence) : "—"}</td>
                    <td>${escapeHtml(
                      crop.prediction?.decision
                        ? `${crop.prediction.decision.status}: ${crop.prediction.decision.reason}`
                        : "not decoded",
                    )}</td>
                    <td>${escapeHtml(
                      crop.prediction?.candidates
                        ?.map(
                          (candidate) =>
                            `${candidate.card} ${percent(candidate.score)} (${candidate.status}: ${candidate.reason})`,
                        )
                        .join("; ") || "none",
                    )}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </details>
  `;
}

function renderResults(run: RecognitionBenchmarkRun): void {
  resultsElement.innerHTML = run.report.entries
    .map(({ groundTruth, observation, score }, index) => {
      const entryRun = run.entries[index];
      const diagnostics = entryRun.diagnostics;
      return `
        <article class="result-card" data-entry="${escapeHtml(groundTruth.id)}">
          <div class="result-heading">
            <div>
              <p class="eyebrow">${escapeHtml(groundTruth.tags?.join(" · ") ?? "")}</p>
              <h2>${escapeHtml(groundTruth.id)}</h2>
            </div>
            <span class="result-status ${score.exactBoard ? "success" : "warning"}">
              ${score.exactBoard ? "Exact board" : score.error ? "Recognition failed" : "Needs work"}
            </span>
          </div>
          <div class="metric-grid compact">
            <div><span>Card accuracy</span><strong>${score.correctlyPlacedCards} / ${score.comparedCards} (${percent(score.cardAccuracy)})</strong></div>
            <div><span>Rank accuracy</span><strong>${percent(score.rankAccuracy)}</strong></div>
            <div><span>Suit accuracy</span><strong>${percent(score.suitAccuracy)}</strong></div>
            <div><span>Tableau counts</span><strong>${observation.tableauCounts.join(" · ")}</strong></div>
            <div><span>Profile</span><strong>${escapeHtml(observation.profileId)} ${score.profileCorrect ? "✓" : `(wanted ${escapeHtml(score.expectedProfileId)})`}</strong></div>
            <div><span>Profile evidence</span><strong>${escapeHtml(`${observation.profileMethod}: ${observation.profileReason}`)}</strong></div>
            <div><span>Confidence</span><strong>${percent(score.confidence)}</strong></div>
            <div><span>Runtime</span><strong>${milliseconds(score.runtimeMs)}</strong></div>
            <div><span>Complete recognition</span><strong>${score.completeRecognition ? "Yes" : "No"}</strong></div>
            <div><span>Opening shortcut</span><strong>${score.usedOpeningLayout ? "Yes" : "No"}</strong></div>
          </div>
          ${
            score.error
              ? `<p class="error">${escapeHtml(score.error)}</p>`
              : ""
          }
          ${
            score.warnings.length
              ? `<ul class="warnings">${score.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>`
              : ""
          }
          ${
            score.cardMismatches.length
              ? `
                <details class="mismatches">
                  <summary>First card mismatches (${score.cardMismatches.length})</summary>
                  <ul>
                    ${score.cardMismatches
                      .map(
                        (mismatch) =>
                          `<li>${escapeHtml(
                            [
                              mismatch.zone,
                              mismatch.column === undefined
                                ? ""
                                : `column ${mismatch.column + 1}`,
                              mismatch.row === undefined
                                ? ""
                                : `row ${mismatch.row + 1}`,
                              mismatch.slot === undefined
                                ? ""
                                : `slot ${mismatch.slot + 1}`,
                              mismatch.suit ?? "",
                              mismatch.rank === undefined
                                ? ""
                                : `rank ${mismatch.rank + 1}`,
                            ]
                              .filter(Boolean)
                              .join(" "),
                          )}: expected ${mismatch.expected}, got ${mismatch.predicted ?? "unknown"}</li>`,
                      )
                      .join("")}
                  </ul>
                </details>
              `
              : ""
          }
          ${
            diagnostics
              ? `
                <details class="diagnostics">
                  <summary>Diagnostics overlay and crop predictions</summary>
                  ${renderDiagnosticOverlay(groundTruth, diagnostics)}
                  ${renderCropTable(diagnostics)}
                </details>
              `
              : `<p class="diagnostics-off">Diagnostics were not collected for this run.</p>`
          }
        </article>
      `;
    })
    .join("");
}

async function executeBenchmark(
  options: BenchmarkApiOptions = {},
): Promise<BenchmarkApiResult> {
  runButton.disabled = true;
  statusElement.textContent = "Loading corpus...";
  try {
    const run = await runRecognitionBaseline(
      "/recognition/corpus.v1.json",
      {
        diagnostics: options.diagnostics ?? diagnosticsCheckbox.checked,
        filter: options.filter,
        onProgress: (completed, total, entryId) => {
          statusElement.textContent = `Recognized ${completed} / ${total}: ${entryId}`;
        },
      },
    );
    renderSummary(run);
    renderResults(run);
    statusElement.textContent = `Completed ${run.report.aggregate.entries} corpus entries in ${milliseconds(
      run.report.aggregate.meanRuntimeMs,
    )} mean runtime.`;
    return {
      report: run.report,
      diagnostics: run.entries.map((entry) => ({
        id: entry.groundTruth.id,
        diagnostics: entry.diagnostics,
      })),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    statusElement.textContent = message;
    throw error;
  } finally {
    runButton.disabled = false;
  }
}

runButton.addEventListener("click", () => {
  void executeBenchmark().catch(() => {});
});

window.runRecognitionBenchmark = executeBenchmark;
window.recognitionBenchmarkReady = true;
statusElement.textContent = "Ready. Run the benchmark or call window.runRecognitionBenchmark().";
