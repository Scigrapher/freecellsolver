import {
  cardCode,
  isDescendingAlternating,
  isRed,
  MICROSOFT_FREECELL_MAX_SEED,
  RANK_LABELS,
  SUIT_NAMES,
  type Card,
} from "../solver/cards";
import type { MoveSelectionMode } from "../solver/benchmark";
import { applyMove } from "../solver/moves";
import {
  ParallelSolver,
  type ParallelProgress,
  type ParallelSolveResult,
} from "../solver/parallel";
import { formatStandardNotation } from "../solver/standard-notation";
import { GameState, type PositionSnapshot } from "../solver/state";
import type { HashBits } from "../solver/zobrist";
import {
  formatImageRecognitionError,
  recognizeGameImage,
  type ImageImportProgress,
  type ImageRecognitionResult,
} from "./image-import";
import {
  gameStateSummary,
  isPotentialGameStateJson,
  parseGameStateJson,
  type GameStateJsonV1,
} from "../game-state/json";
import {
  ANIMATION_TIMING_BOUNDS,
  coerceAnimationTiming,
  DEFAULT_ANIMATION_TIMINGS,
  effectivePlaybackSpeed,
  foundationFinishStartIndex,
  movingCardGeometry,
  scaledPlaybackDuration,
  shouldHighlightPlaybackMove,
  type AnimationTimings,
  type BoardAnimationOrigin,
  type CardAnimationRect,
  type ConfigurableAnimationTiming,
} from "./card-animation";
import {
  transitionArrowGeometry,
  unionCardRects,
} from "./move-transition";
import {
  playbackDestinationStateAtStep,
  playbackStateAtStep,
  resolvePausedPlaybackState,
  resolvePausedPlaybackStep,
} from "./playback-state";
import { createPlaybackWait, type PlaybackWait } from "./playback-wait";
import { notationMarkup, notationMoveTokens } from "./solution-notation";
import { buildTimeline, type TimelineStep } from "./timeline";
import { transitionReplicaTopRowCells } from "./transition-replica";
import {
  cardAtEditorSource,
  clearEditorPositionToFoundations,
  cloneEditorPosition,
  editorPositionFromSnapshot,
  moveEditorCard,
  moveEditorCardToColumnTop,
  validateEditorPosition,
  type EditorCardSource,
  type EditorCardTarget,
  type EditorPosition,
  type EditorZoneKind,
} from "./position-editor";
import { ActionBoundary } from "./action-boundary";

interface TransitionSourceVisual {
  readonly element: HTMLElement;
  readonly index: number;
  readonly rect: CardAnimationRect;
}

interface MovingCardAnimationEntry {
  readonly code: string | null;
  readonly wrapper: HTMLElement;
  readonly sourceRect: CardAnimationRect;
  readonly animation: Animation;
}

type StatusTone = "idle" | "working" | "success" | "warning" | "error";

interface SolverSettings {
  threads: number;
  modes: boolean[];
  hashBits: HashBits;
  maxExpandedPerBranch: number;
  timeLimitMs: number;
  weight: number;
}

const SUIT_GLYPHS = ["♣", "♦", "♥", "♠"] as const;
const DEFAULT_MOVE_MODE: MoveSelectionMode = "supermoves";

export class FreeCellApp {
  private readonly root: HTMLElement;
  private readonly solver = new ParallelSolver();
  private initialState: GameState;
  private currentState: GameState;
  private steps: TimelineStep[] = [];
  private solutionNotation = "";
  private stepIndex = 0;
  private selectedCompleteEntry = false;
  private isSolving = false;
  private isPlaying = false;
  private solveGeneration = 0;
  private playbackGeneration = 0;
  private playbackPreviewActive = false;
  private speed = 1;
  private readonly animationTimings: AnimationTimings = {
    ...DEFAULT_ANIMATION_TIMINGS,
  };
  private progressFrame = 0;
  private pendingProgress: ParallelProgress | null = null;
  private movingCardLayer: HTMLElement | null = null;
  private movingCardAnimations: Animation[] = [];
  private movingCardEntries: MovingCardAnimationEntry[] = [];
  private movingCardTargets = new Set<HTMLElement>();
  private activePlaybackAdvance: Promise<void> | null = null;
  private activePlaybackWait: PlaybackWait | null = null;
  private pausePlaybackTask: Promise<void> | null = null;
  private transitionLayer: HTMLElement | null = null;
  private boardResizeObserver: ResizeObserver | null = null;
  private editorState: EditorPosition | null = null;
  private editorReviewNotice: string | null = null;
  private editorDragSource: EditorCardSource | null = null;
  private editorDraggedCard: Card | null = null;
  private editorSelectedColumn: number | null = null;
  private editorDragSuppressClickUntil = 0;
  private importedRecognition: ImageRecognitionResult | null = null;
  private importedJsonGameState: GameStateJsonV1 | null = null;
  private importedJsonSnapshot: PositionSnapshot | null = null;
  private importPreviewUrl: string | null = null;
  private isImportingImage = false;
  private imageImportAbortController: AbortController | null = null;
  private imageCaptureAbortController: AbortController | null = null;
  private isCapturingScreen = false;
  private linkedHoverStep: number | null = null;
  private linkedFocusStep: number | null = null;
  private playbackHighlightStep: number | null = null;
  private readonly actionBoundary: ActionBoundary;

  private readonly board!: HTMLElement;
  private readonly caption!: HTMLElement;
  private readonly status!: HTMLElement;
  private readonly solveButton!: HTMLButtonElement;
  private readonly stopButton!: HTMLButtonElement;
  private readonly editorButton!: HTMLButtonElement;
  private readonly importButton!: HTMLButtonElement;
  private readonly newDealButton!: HTMLButtonElement;
  private readonly seedInput!: HTMLInputElement;
  private readonly seedButton!: HTMLButtonElement;
  private readonly stepsSection!: HTMLElement;
  private readonly stepsList!: HTMLElement;
  private readonly notationToggleButton!: HTMLButtonElement;
  private readonly notationContent!: HTMLElement;
  private readonly notationOutput!: HTMLElement;
  private readonly copyNotationButton!: HTMLButtonElement;
  private readonly playbackBar!: HTMLElement;
  private readonly playButton!: HTMLButtonElement;
  private readonly previousButton!: HTMLButtonElement;
  private readonly nextButton!: HTMLButtonElement;
  private readonly resetButton!: HTMLButtonElement;
  private readonly speedSelect!: HTMLSelectElement;
  private readonly threadSelect!: HTMLSelectElement;
  private readonly hashBitsSelect!: HTMLSelectElement;
  private readonly moveModeSelect!: HTMLSelectElement;
  private readonly maxExpandedInput!: HTMLInputElement;
  private readonly timeLimitInput!: HTMLInputElement;
  private readonly weightInput!: HTMLInputElement;
  private readonly highlightDurationRange!: HTMLInputElement;
  private readonly highlightDurationInput!: HTMLInputElement;
  private readonly moveDurationRange!: HTMLInputElement;
  private readonly moveDurationInput!: HTMLInputElement;
  private readonly pauseDurationRange!: HTMLInputElement;
  private readonly pauseDurationInput!: HTMLInputElement;
  private readonly settingsButton!: HTMLButtonElement;
  private readonly settingsDialog!: HTMLDialogElement;
  private readonly resetSettingsButton!: HTMLButtonElement;
  private readonly hashValue!: HTMLElement;
  private readonly foundationValue!: HTMLElement;
  private readonly cardValue!: HTMLElement;
  private readonly searchStats!: HTMLElement;
  private readonly editorDialog!: HTMLDialogElement;
  private readonly editorStatus!: HTMLElement;
  private readonly editorReviewNoticeElement!: HTMLElement;
  private readonly editorColumns!: HTMLElement;
  private readonly editorCells!: HTMLElement;
  private readonly editorFoundations!: HTMLElement;
  private readonly imageImportDialog!: HTMLDialogElement;
  private readonly imageFileInput!: HTMLInputElement;
  private readonly imageChooseButton!: HTMLButtonElement;
  private readonly imageCaptureButton!: HTMLButtonElement;
  private readonly imageDropZone!: HTMLElement;
  private readonly imagePreview!: HTMLImageElement;
  private readonly imageDropHint!: HTMLElement;
  private readonly imageImportStatus!: HTMLElement;
  private readonly imageImportProgress!: HTMLElement;
  private readonly imageImportProgressText!: HTMLElement;
  private readonly imageImportProgressValue!: HTMLElement;
  private readonly imageImportProgressBar!: HTMLProgressElement;
  private readonly imageImportSummary!: HTMLElement;
  private readonly imageImportWarnings!: HTMLElement;
  private readonly imageReviewButton!: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.actionBoundary = new ActionBoundary({
      recover: (error, context) => this.recoverFromActionFailure(error, context),
      report: (error, context) => {
        console.error(`[FreeCell] ${context} failed`, error);
      },
    });
    this.initialState = GameState.fromDeal(randomDealSeed());
    this.currentState = this.initialState.clone();
    this.renderShell();
    this.bindElements();
    this.bindEvents();
    this.renderBoard();
    this.observeBoardResize();
    this.updatePositionMeta();
    this.updateControls();
  }

  private renderShell(): void {
    const threadOptions = Array.from({ length: 8 }, (_, index) => index + 1)
      .map((count) => `<option value="${count}">${count}</option>`)
      .join("");

    this.root.innerHTML = `
      <div class="ambient ambient-one"></div>
      <div class="ambient ambient-two"></div>
      <div class="app-shell">
        <header class="app-header">
          <div class="brand">
            <div class="brand-mark" aria-hidden="true">
              <span>♠</span><span>♥</span>
            </div>
            <div>
              <p class="eyebrow">Transposition-aware</p>
              <h1>FreeCell <span>Zobrist Solver</span></h1>
            </div>
          </div>
        </header>

        <main class="workspace">
          <section class="game-panel">
            <div class="game-toolbar">
              <div class="toolbar-actions">
                <button class="button button-quiet" id="new-deal" type="button">
                  <span class="button-icon">✦</span> New deal
                </button>
                <button class="button button-quiet" id="edit-position" type="button">
                  <span class="button-icon">✎</span> Edit position
                </button>
                <button class="button button-quiet" id="import-image" type="button">
                  <span class="button-icon">&#128247;</span> Import screenshot
                </button>
                <div class="seed-deal">
                  <label for="deal-seed">Microsoft deal #</label>
                  <input id="deal-seed" type="number" min="1"
                    max="${MICROSOFT_FREECELL_MAX_SEED}" step="1" inputmode="numeric"
                    placeholder="e.g. 617" />
                  <button class="button button-quiet seed-deal-button" id="deal-seed-button"
                    type="button">Deal</button>
                </div>
              </div>
              <div class="status-pill" id="game-status" data-tone="idle">
                <span class="status-dot"></span>
                <span class="status-text">Ready to solve</span>
              </div>
            </div>

            <div class="board-frame">
              <div class="board" id="board" aria-label="FreeCell board"></div>
              <div class="move-caption" id="move-caption" data-visible="false"></div>
            </div>

            <div class="board-note">
              <span><strong>Stack badge</strong> marks a movable alternating run.</span>
            </div>
          </section>

          <aside class="control-panel">
            <section class="panel-card solver-card">
              <div class="section-heading">
                <div>
                  <p class="eyebrow">Search engine</p>
                  <h2>Solve this position</h2>
                </div>
                <button class="settings-button" id="open-solver-settings" type="button">
                  Settings
                </button>
              </div>

              <div class="position-meta">
                <div>
                  <span class="meta-label">Position ID</span>
                  <code id="hash-value">0000000000000000</code>
                </div>
                <div class="mini-metrics">
                  <div><span id="foundation-value">0</span><small>foundation</small></div>
                  <div><span id="card-value">52</span><small>in play</small></div>
                </div>
              </div>

              <div class="solve-actions">
                <button class="button button-primary" id="solve" type="button">
                  <span class="solve-icon">▶</span>
                  <span>Solve position</span>
                </button>
                <button class="button button-stop" id="stop" type="button" disabled>Stop</button>
              </div>

              <div class="search-stats" id="search-stats" hidden>
                <div><span data-stat="statesSeen">0</span><small>states visited</small></div>
                <div><span data-stat="expanded">0</span><small>states expanded</small></div>
                <div><span data-stat="generated">0</span><small>branches tested</small></div>
                <div><span data-stat="workers">0</span><small>worker threads</small></div>
              </div>
            </section>

            <section class="panel-card solution-card" id="solution-card" hidden>
              <div class="section-heading solution-heading">
                <div>
                  <p class="eyebrow">Solution</p>
                  <h2><span id="step-count">0</span> moves</h2>
                </div>
              </div>

              <div class="playback-bar" id="playback-bar">
                <button class="icon-button" id="reset-playback" type="button" title="Reset">↺</button>
                <button class="icon-button" id="previous-step" type="button" title="Previous move">‹</button>
                <button class="icon-button play-toggle" id="play-toggle" type="button" title="Play">▶</button>
                <button class="icon-button" id="next-step" type="button" title="Next move">›</button>
                <label class="speed-control">
                  <span>Speed</span>
                  <select id="playback-speed">
                    <option value="0.5">0.5×</option>
                    <option value="1" selected>1×</option>
                    <option value="1.75">1.75×</option>
                    <option value="3">3×</option>
                    <option value="5">5×</option>
                  </select>
                </label>
              </div>

              <div class="standard-notation">
                <div class="standard-notation-heading">
                  <button class="notation-toggle" id="toggle-notation" type="button"
                    aria-expanded="false" aria-controls="standard-notation-content">
                    <span class="notation-toggle-icon" aria-hidden="true"></span>
                    <span>Standard notation</span>
                  </button>
                  <button class="button button-quiet notation-copy" id="copy-notation"
                    type="button" disabled>Copy</button>
                </div>
                <div class="standard-notation-content" id="standard-notation-content" hidden>
                  <pre id="standard-notation-output" aria-label="Solution in standard notation"></pre>
                  <p>1-8 columns &middot; a-d free cells &middot; h home cell</p>
                </div>
              </div>

              <ol class="steps-list" id="steps-list"></ol>
            </section>
          </aside>
        </main>

      </div>

      <dialog class="editor-dialog" id="position-editor">
        <form method="dialog" class="editor-form">
          <div class="editor-header">
            <div>
              <p class="eyebrow">Position setup</p>
              <h2>Load any game state</h2>
            </div>
            <button class="dialog-close" value="cancel" aria-label="Close editor">×</button>
          </div>
          <div class="editor-scroll">
            <p class="editor-intro">
              Drag one card at a time between tableau columns, free cells, and the
              foundation staging area. Drop onto a tableau card to insert there, or drag
              foundation cards back into play to build the position you want. For faster
              entry, click a tableau column to choose a stacking target, then click any
              card to move it to the top of that column.
            </p>
            <div class="editor-review-notice" id="editor-review-notice" role="status"
              aria-live="polite" hidden></div>

            <div class="editor-section editor-top-row">
              <div>
                <h3>Free cells</h3>
                <div class="freecell-editor" id="freecell-editor"></div>
              </div>
              <div>
                <h3>Foundations</h3>
                <div class="foundation-editor" id="foundation-editor"></div>
              </div>
            </div>

            <div class="editor-section">
              <h3>Tableau columns</h3>
              <p class="editor-click-help" id="editor-click-help" role="status"
                aria-live="polite"></p>
              <div class="column-editor" id="column-editor"></div>
            </div>

            <div class="editor-validation" id="editor-validation" role="status" aria-live="polite">
              Checking position…
            </div>
          </div>
          <div class="editor-actions">
            <button class="button button-quiet editor-clear" value="clear" type="button" id="editor-clear">
              Clear to foundations
            </button>
            <button class="button button-quiet" value="cancel" type="button" id="editor-cancel">
              Cancel
            </button>
            <button class="button button-primary" type="button" id="editor-apply">
              Apply position
            </button>
          </div>
        </form>
      </dialog>

      <dialog class="image-import-dialog" id="image-import">
        <form method="dialog" class="image-import-form">
          <div class="image-import-header">
            <div>
              <p class="eyebrow">Local image recognition</p>
              <h2>Import a game screenshot</h2>
            </div>
            <button class="dialog-close" value="cancel" aria-label="Close image import">&times;</button>
          </div>

          <div class="image-import-scroll">
            <p class="image-import-intro">
              Drop, upload, paste, or capture a screenshot, or paste a
              <code>freecell-game-state/v1</code> JSON object. Images are decoded and
              recognized entirely in this browser and never leave this device. FreeCell,
              Microsoft Solitaire Collection, different card themes, and window sizes are
              supported.
            </p>

            <input id="image-file" class="visually-hidden" type="file"
              accept="image/png,image/jpeg,image/webp,image/avif,image/bmp" />

            <div class="image-drop-zone" id="image-drop-zone" role="button" tabindex="0">
              <img id="image-preview" alt="Uploaded game screenshot preview" hidden />
              <div class="image-drop-hint" id="image-drop-hint">
                <strong>Drop, paste, or capture a screenshot — or paste game-state JSON</strong>
                <span>Press Ctrl+V or Command+V, choose a file, or capture a window. JSON can be pasted anywhere while this dialog is open.</span>
              </div>
              <div class="image-source-actions">
                <button class="button button-primary image-choose-button" id="image-choose"
                  type="button">Choose screenshot</button>
                <button class="button button-quiet image-capture-button" id="image-capture"
                  type="button"
                  title="Select the game window to attempt to import the game">Capture game window</button>
              </div>
            </div>

            <div class="image-import-progress" id="image-import-progress" hidden>
              <div>
                <span id="image-progress-label">Preparing image</span>
                <span id="image-progress-value">0%</span>
              </div>
              <progress id="image-progress-bar" max="1" value="0"></progress>
            </div>

            <div class="image-import-status" id="image-import-status" data-tone="idle">
              Waiting for a screenshot or game-state JSON.
            </div>

            <div class="image-import-summary" id="image-import-summary" hidden></div>
            <div class="image-import-warnings" id="image-import-warnings" hidden></div>
          </div>

          <div class="image-import-actions">
            <button class="button button-quiet" value="cancel" type="button" id="image-import-cancel">
              Cancel
            </button>
            <button class="button button-primary" type="button" id="image-review" disabled>
              Review position
            </button>
          </div>
        </form>
      </dialog>

      <dialog class="settings-dialog" id="solver-settings">
        <form method="dialog" class="settings-form">
          <div class="settings-header">
            <div>
              <p class="eyebrow">Search and playback</p>
              <h2>Solver settings</h2>
            </div>
            <button class="dialog-close" value="done" aria-label="Close settings">×</button>
          </div>

          <div class="settings-scroll">
          <p class="settings-intro">
            Solver settings apply to the next solve. Playback timings are configured
            at 1&times; and scale with the selected playback speed.
          </p>

          <div class="settings-grid">
            <label class="settings-field" for="thread-count">
              <span>Solver workers</span>
              <select id="thread-count">${threadOptions}</select>
              <small>Maximum worker threads used per solution.</small>
            </label>

            <label class="settings-field" for="hash-bits">
              <span>Position hash width</span>
              <select id="hash-bits">
                <option value="64" selected>64-bit (faster)</option>
                <option value="128">128-bit (lower collision risk)</option>
              </select>
              <small>128-bit uses a second independent Zobrist lane.</small>
            </label>

            <label class="settings-field" for="move-mode">
              <span>Move modes</span>
              <select id="move-mode">
                <option value="both">Both · compare</option>
                <option value="supermoves" selected>Supermoves only</option>
                <option value="single-card">Single-card only</option>
              </select>
              <small>Supermoves combine legal alternating-color runs into one move.</small>
            </label>

            <label class="settings-field" for="max-expanded">
              <span>Max expansions per branch</span>
              <input id="max-expanded" type="number" min="0" step="1" value="10000000" />
              <small>State cap for each root branch. Use 0 to disable the limit.</small>
            </label>

            <label class="settings-field" for="solver-time-limit">
              <span>Time limit per mode</span>
              <input id="solver-time-limit" type="number" min="0" step="1000" value="0" />
              <small>Milliseconds. Use 0 to disable the time limit.</small>
            </label>

            <label class="settings-field" for="heuristic-weight">
              <span>Heuristic weight</span>
              <input id="heuristic-weight" type="number" min="0.1" step="0.01" value="1.0" />
              <small>Lower values search more broadly; 1.0 is unweighted A*.</small>
            </label>

            <div class="settings-section-heading">
              <strong>Playback timing</strong>
              <span>All durations are specified at 1&times; playback speed.</span>
            </div>

            <fieldset class="settings-field settings-range-field">
              <legend>Highlight duration</legend>
              <div class="settings-range-controls">
                <input id="animation-highlight-range" type="range"
                  min="0" max="5000" step="50" value="3000"
                  aria-label="Highlight duration slider at 1× speed"
                  aria-describedby="animation-highlight-help" />
                <span class="settings-number">
                  <input id="animation-highlight-duration" type="number"
                    min="0" max="5000" step="50" value="3000" inputmode="numeric"
                    aria-label="Highlight duration in milliseconds at 1× speed"
                    aria-describedby="animation-highlight-help" />
                  <span aria-hidden="true">ms</span>
                </span>
              </div>
              <small id="animation-highlight-help">How long moving cards glow before they move (default: 3 seconds).</small>
            </fieldset>

            <fieldset class="settings-field settings-range-field">
              <legend>Card movement duration</legend>
              <div class="settings-range-controls">
                <input id="animation-move-range" type="range"
                  min="50" max="5000" step="10" value="420"
                  aria-label="Card movement duration slider at 1× speed"
                  aria-describedby="animation-move-help" />
                <span class="settings-number">
                  <input id="animation-move-duration" type="number"
                    min="50" max="5000" step="10" value="420" inputmode="numeric"
                    aria-label="Card movement duration in milliseconds at 1× speed"
                    aria-describedby="animation-move-help" />
                  <span aria-hidden="true">ms</span>
                </span>
              </div>
              <small id="animation-move-help">How long each moving card takes to reach its destination.</small>
            </fieldset>

            <fieldset class="settings-field settings-range-field">
              <legend>Pause between moves</legend>
              <div class="settings-range-controls">
                <input id="animation-pause-range" type="range"
                  min="0" max="5000" step="10" value="130"
                  aria-label="Pause between moves slider at 1× speed"
                  aria-describedby="animation-pause-help" />
                <span class="settings-number">
                  <input id="animation-pause-duration" type="number"
                    min="0" max="5000" step="10" value="130" inputmode="numeric"
                    aria-label="Pause between moves in milliseconds at 1× speed"
                    aria-describedby="animation-pause-help" />
                  <span aria-hidden="true">ms</span>
                </span>
              </div>
              <small id="animation-pause-help">The quiet interval after one solution move finishes.</small>
            </fieldset>
          </div>

          </div>

          <div class="settings-actions">
            <button class="button button-quiet" id="reset-solver-settings" type="button">
              Restore defaults
            </button>
            <button class="button button-primary" value="done">Done</button>
          </div>
        </form>
      </dialog>
    `;
  }

  private bindElements(): void {
    const get = <T extends Element>(selector: string): T => {
      const element = this.root.querySelector<T>(selector);
      if (!element) {
        throw new Error(`Missing application element: ${selector}`);
      }
      return element;
    };

    Object.assign(this, {
      board: get<HTMLElement>("#board"),
      caption: get<HTMLElement>("#move-caption"),
      status: get<HTMLElement>("#game-status"),
      solveButton: get<HTMLButtonElement>("#solve"),
      stopButton: get<HTMLButtonElement>("#stop"),
      editorButton: get<HTMLButtonElement>("#edit-position"),
      importButton: get<HTMLButtonElement>("#import-image"),
      newDealButton: get<HTMLButtonElement>("#new-deal"),
      seedInput: get<HTMLInputElement>("#deal-seed"),
      seedButton: get<HTMLButtonElement>("#deal-seed-button"),
      stepsSection: get<HTMLElement>("#solution-card"),
      stepsList: get<HTMLElement>("#steps-list"),
      notationToggleButton: get<HTMLButtonElement>("#toggle-notation"),
      notationContent: get<HTMLElement>("#standard-notation-content"),
      notationOutput: get<HTMLElement>("#standard-notation-output"),
      copyNotationButton: get<HTMLButtonElement>("#copy-notation"),
      playbackBar: get<HTMLElement>("#playback-bar"),
      playButton: get<HTMLButtonElement>("#play-toggle"),
      previousButton: get<HTMLButtonElement>("#previous-step"),
      nextButton: get<HTMLButtonElement>("#next-step"),
      resetButton: get<HTMLButtonElement>("#reset-playback"),
      speedSelect: get<HTMLSelectElement>("#playback-speed"),
      threadSelect: get<HTMLSelectElement>("#thread-count"),
      hashBitsSelect: get<HTMLSelectElement>("#hash-bits"),
      moveModeSelect: get<HTMLSelectElement>("#move-mode"),
      maxExpandedInput: get<HTMLInputElement>("#max-expanded"),
      timeLimitInput: get<HTMLInputElement>("#solver-time-limit"),
      weightInput: get<HTMLInputElement>("#heuristic-weight"),
      highlightDurationRange: get<HTMLInputElement>("#animation-highlight-range"),
      highlightDurationInput: get<HTMLInputElement>("#animation-highlight-duration"),
      moveDurationRange: get<HTMLInputElement>("#animation-move-range"),
      moveDurationInput: get<HTMLInputElement>("#animation-move-duration"),
      pauseDurationRange: get<HTMLInputElement>("#animation-pause-range"),
      pauseDurationInput: get<HTMLInputElement>("#animation-pause-duration"),
      settingsButton: get<HTMLButtonElement>("#open-solver-settings"),
      settingsDialog: get<HTMLDialogElement>("#solver-settings"),
      resetSettingsButton: get<HTMLButtonElement>("#reset-solver-settings"),
      hashValue: get<HTMLElement>("#hash-value"),
      foundationValue: get<HTMLElement>("#foundation-value"),
      cardValue: get<HTMLElement>("#card-value"),
      searchStats: get<HTMLElement>("#search-stats"),
      editorDialog: get<HTMLDialogElement>("#position-editor"),
      editorStatus: get<HTMLElement>("#editor-validation"),
      editorReviewNoticeElement: get<HTMLElement>("#editor-review-notice"),
      editorColumns: get<HTMLElement>("#column-editor"),
      editorCells: get<HTMLElement>("#freecell-editor"),
      editorFoundations: get<HTMLElement>("#foundation-editor"),
      imageImportDialog: get<HTMLDialogElement>("#image-import"),
      imageFileInput: get<HTMLInputElement>("#image-file"),
      imageChooseButton: get<HTMLButtonElement>("#image-choose"),
      imageCaptureButton: get<HTMLButtonElement>("#image-capture"),
      imageDropZone: get<HTMLElement>("#image-drop-zone"),
      imagePreview: get<HTMLImageElement>("#image-preview"),
      imageDropHint: get<HTMLElement>("#image-drop-hint"),
      imageImportStatus: get<HTMLElement>("#image-import-status"),
      imageImportProgress: get<HTMLElement>("#image-import-progress"),
      imageImportProgressText: get<HTMLElement>("#image-progress-label"),
      imageImportProgressValue: get<HTMLElement>("#image-progress-value"),
      imageImportProgressBar: get<HTMLProgressElement>("#image-progress-bar"),
      imageImportSummary: get<HTMLElement>("#image-import-summary"),
      imageImportWarnings: get<HTMLElement>("#image-import-warnings"),
      imageReviewButton: get<HTMLButtonElement>("#image-review"),
    });

    const hardwareThreads =
      typeof navigator !== "undefined" && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    this.threadSelect.value = String(Math.max(1, Math.min(4, hardwareThreads)));
    this.moveModeSelect.value = DEFAULT_MOVE_MODE;
  }

  private bindEvents(): void {
    this.newDealButton.addEventListener("click", () => {
      void this.runAction("Start a new deal", () => this.newDeal());
    });
    this.seedButton.addEventListener("click", () => {
      void this.runAction("Deal a Microsoft seed", () =>
        this.dealMicrosoftSeed(),
      );
    });
    this.seedInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.runAction("Deal a Microsoft seed", () =>
          this.dealMicrosoftSeed(),
        );
      }
    });
    this.editorButton.addEventListener("click", () => {
      void this.runAction("Open the position editor", () => this.openEditor());
    });
    this.importButton.addEventListener("click", () => {
      void this.runAction("Open image import", () => this.openImageImport());
    });
    this.imageChooseButton.addEventListener("click", () => {
      void this.runAction("Choose a screenshot", () =>
        this.imageFileInput.click(),
      );
    });
    this.imageCaptureButton.addEventListener("click", () => {
      void this.runAction("Capture a game window", () => this.captureScreen());
    });
    window.addEventListener("paste", (event) => {
      void this.runAction("Paste an import", () =>
        this.handleImagePaste(event),
      );
    });
    this.imageFileInput.addEventListener("change", () => {
      void this.runAction("Import a selected screenshot", () => {
        const file = this.imageFileInput.files?.[0];
        this.imageFileInput.value = "";
        if (file) {
          return this.importImage(file);
        }
      });
    });
    this.imageDropZone.addEventListener("click", (event) => {
      void this.runAction("Choose a screenshot", () => {
        if ((event.target as HTMLElement).closest("button")) {
          return;
        }
        this.imageFileInput.click();
      });
    });
    this.imageDropZone.addEventListener("keydown", (event) => {
      void this.runAction("Choose a screenshot", () => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.imageFileInput.click();
        }
      });
    });
    this.imageDropZone.addEventListener("dragover", (event) => {
      void this.runAction("Show screenshot drop target", () => {
        event.preventDefault();
        this.imageDropZone.classList.add("is-drag-over");
      });
    });
    this.imageDropZone.addEventListener("dragleave", () => {
      void this.runAction("Clear screenshot drop target", () =>
        this.imageDropZone.classList.remove("is-drag-over"),
      );
    });
    this.imageDropZone.addEventListener("drop", (event) => {
      void this.runAction("Import a dropped screenshot", () => {
        event.preventDefault();
        this.imageDropZone.classList.remove("is-drag-over");
        const file = event.dataTransfer?.files[0];
        if (file) {
          return this.importImage(file);
        }
      });
    });
    this.imageImportDialog.addEventListener("close", () => {
      void this.runAction("Close image import", () => {
        this.imageDropZone.classList.remove("is-drag-over");
        if (
          this.isImportingImage ||
          this.imageImportAbortController ||
          this.isCapturingScreen ||
          this.imageCaptureAbortController
        ) {
          this.cancelImageImport();
        }
      });
    });
    this.root
      .querySelector<HTMLButtonElement>("#image-import-cancel")
      ?.addEventListener("click", () => {
        void this.runAction("Cancel image import", () => {
          this.cancelImageImport();
          this.imageImportDialog.close("cancel");
        });
      });
    this.imageReviewButton.addEventListener("click", () => {
      void this.runAction("Review the imported layout", () =>
        this.reviewImportedLayout(),
      );
    });
    this.copyNotationButton.addEventListener("click", () => {
      void this.runAction("Copy standard notation", () =>
        this.copyStandardNotation(),
      );
    });
    this.notationToggleButton.addEventListener("click", () => {
      void this.runAction("Toggle standard notation", () => {
        this.setNotationExpanded(
          this.notationToggleButton.getAttribute("aria-expanded") !== "true",
        );
      });
    });
    this.notationOutput.addEventListener("pointerover", (event) => {
      void this.runAction("Highlight a notation move", () =>
        this.updateLinkedHoverFromTarget(event.target),
      );
    });
    this.stepsList.addEventListener("pointerover", (event) => {
      void this.runAction("Highlight a solution step", () =>
        this.updateLinkedHoverFromTarget(event.target),
      );
    });
    this.notationOutput.addEventListener("pointerout", (event) => {
      void this.runAction("Clear a notation move highlight", () => {
        if (this.linkedStepFromTarget(event.relatedTarget) === null) {
          this.setLinkedHoverStep(null);
        }
      });
    });
    this.stepsList.addEventListener("pointerout", (event) => {
      void this.runAction("Clear a solution step highlight", () => {
        if (this.linkedStepFromTarget(event.relatedTarget) === null) {
          this.setLinkedHoverStep(null);
        }
      });
    });
    this.notationOutput.addEventListener("focusin", (event) => {
      void this.runAction("Focus a notation move", () =>
        this.setLinkedFocusStep(this.linkedStepFromTarget(event.target)),
      );
    });
    this.stepsList.addEventListener("focusin", (event) => {
      void this.runAction("Focus a solution step", () =>
        this.setLinkedFocusStep(this.linkedStepFromTarget(event.target)),
      );
    });
    this.notationOutput.addEventListener("focusout", (event) => {
      void this.runAction("Clear a notation move focus", () => {
        if (this.linkedStepFromTarget(event.relatedTarget) === null) {
          this.setLinkedFocusStep(null);
        }
      });
    });
    this.stepsList.addEventListener("focusout", (event) => {
      void this.runAction("Clear a solution step focus", () => {
        if (this.linkedStepFromTarget(event.relatedTarget) === null) {
          this.setLinkedFocusStep(null);
        }
      });
    });
    this.notationOutput.addEventListener("click", (event) => {
      void this.runAction("Jump to a notation move", () => {
        const step = this.linkedStepFromTarget(event.target, "notation");
        if (step !== null) {
          return this.jumpToStep(step);
        }
      });
    });
    this.settingsButton.addEventListener("click", () => {
      void this.runAction("Open solver settings", () => {
        if (!this.isSolving) {
          this.settingsDialog.showModal();
        }
      });
    });
    this.bindAnimationTimingControl(
      this.highlightDurationRange,
      this.highlightDurationInput,
      "highlightMs",
    );
    this.bindAnimationTimingControl(
      this.moveDurationRange,
      this.moveDurationInput,
      "moveMs",
    );
    this.bindAnimationTimingControl(
      this.pauseDurationRange,
      this.pauseDurationInput,
      "pauseMs",
    );
    this.settingsDialog.addEventListener("close", () => {
      void this.runAction("Save playback settings", () => {
        this.commitAnimationTimingControl(
          this.highlightDurationRange,
          this.highlightDurationInput,
          "highlightMs",
        );
        this.commitAnimationTimingControl(
          this.moveDurationRange,
          this.moveDurationInput,
          "moveMs",
        );
        this.commitAnimationTimingControl(
          this.pauseDurationRange,
          this.pauseDurationInput,
          "pauseMs",
        );
      });
    });
    this.resetSettingsButton.addEventListener("click", () => {
      void this.runAction("Restore solver settings", () =>
        this.restoreSettingsDefaults(),
      );
    });
    this.solveButton.addEventListener("click", () => {
      void this.runAction("Solve the position", () => this.solve());
    });
    this.stopButton.addEventListener("click", () => {
      void this.runAction("Stop the solver", () => this.solver.cancel());
    });
    this.playButton.addEventListener("click", () => {
      void this.runAction("Toggle solution playback", () =>
        this.togglePlayback(),
      );
    });
    this.previousButton.addEventListener("click", () => {
      void this.runAction("Show the previous solution step", () =>
        this.previousStep(),
      );
    });
    this.nextButton.addEventListener("click", () => {
      void this.runAction("Show the next solution step", () =>
        this.nextStep(),
      );
    });
    this.resetButton.addEventListener("click", () => {
      void this.runAction("Reset solution playback", () =>
        this.resetPlayback(),
      );
    });
    this.speedSelect.addEventListener("change", () => {
      void this.runAction("Change playback speed", () => {
        this.speed = Number(this.speedSelect.value);
      });
    });
    this.editorDialog.addEventListener("close", () => {
      void this.runAction("Close the position editor", () => {
        if (this.editorDialog.returnValue === "cancel") {
          this.editorDialog.returnValue = "";
        }
      });
    });
    this.root
      .querySelector<HTMLButtonElement>("#editor-apply")
      ?.addEventListener("click", () => {
        void this.runAction("Apply the edited position", () =>
          this.applyEditor(),
        );
      });
    this.root
      .querySelector<HTMLButtonElement>("#editor-cancel")
      ?.addEventListener("click", () => {
        void this.runAction("Cancel position editing", () =>
          this.editorDialog.close("cancel"),
        );
      });
    this.root
      .querySelector<HTMLButtonElement>("#editor-clear")
      ?.addEventListener("click", () => {
        void this.runAction("Clear the editor to foundations", () =>
          this.clearEditorPosition(),
        );
      });
    this.editorDialog.addEventListener("dragstart", (event) => {
      void this.runAction("Drag a card in the position editor", () =>
        this.beginEditorDrag(event),
      );
    });
    this.editorDialog.addEventListener("dragover", (event) => {
      void this.runAction("Preview an editor drop", () =>
        this.allowEditorDrop(event),
      );
    });
    this.editorDialog.addEventListener("click", (event) => {
      void this.runAction("Edit the position", () =>
        this.handleEditorClick(event),
      );
    });
    this.editorDialog.addEventListener("dragleave", (event) => {
      void this.runAction("Clear an editor drop target", () =>
        this.clearEditorDropTarget(event),
      );
    });
    this.editorDialog.addEventListener("drop", (event) => {
      void this.runAction("Drop a card in the position editor", () =>
        this.completeEditorDrop(event),
      );
    });
    this.editorDialog.addEventListener("dragend", () => {
      void this.runAction("Finish an editor drag", () => {
        this.editorDragSource = null;
        this.editorDraggedCard = null;
        this.editorDragSuppressClickUntil = performance.now() + 250;
        this.clearEditorDropHighlights();
      });
    });
    window.addEventListener("error", (event) => {
      if (!event.error) {
        return;
      }
      event.preventDefault();
      this.handleUnhandledFailure(event.error, "Unexpected application error");
    });
    window.addEventListener("unhandledrejection", (event) => {
      event.preventDefault();
      this.handleUnhandledFailure(
        event.reason,
        "Unhandled asynchronous application action",
      );
    });
  }

  private runAction(
    context: string,
    action: () => unknown,
  ): Promise<void> {
    return this.actionBoundary.run(context, action);
  }

  private handleUnhandledFailure(error: unknown, context: string): void {
    void this.actionBoundary.run(context, () => {
      throw error;
    });
  }

  private recoverFromActionFailure(error: unknown, context: string): void {
    // Clear every transient busy flag before touching the DOM. Even if one
    // recovery step fails, the next user action will not remain blocked.
    this.isSolving = false;
    this.isPlaying = false;
    this.playbackPreviewActive = false;
    this.isImportingImage = false;
    this.imageImportAbortController?.abort();
    this.imageImportAbortController = null;
    this.isCapturingScreen = false;
    this.imageCaptureAbortController?.abort();
    this.imageCaptureAbortController = null;
    this.editorDragSource = null;
    this.editorDraggedCard = null;
    this.editorDragSuppressClickUntil = 0;
    this.pendingProgress = null;
    this.pausePlaybackTask = null;
    this.activePlaybackAdvance = null;
    this.solveGeneration += 1;
    this.playbackGeneration += 1;

    if (this.progressFrame) {
      cancelAnimationFrame(this.progressFrame);
      this.progressFrame = 0;
    }

    this.runRecoveryStep("cancel the solver", () => this.solver.cancel());
    this.runRecoveryStep("cancel playback timing", () =>
      this.cancelPlaybackWait(),
    );
    this.runRecoveryStep("clear the moving-card animation", () =>
      this.clearMovingCardAnimation(),
    );
    this.runRecoveryStep("clear the transition overlay", () =>
      this.clearTransitionOverlay(),
    );
    this.runRecoveryStep("clear playback highlights", () =>
      this.setPlaybackHighlightStep(null),
    );
    this.runRecoveryStep("clear editor drop highlights", () =>
      this.clearEditorDropHighlights(),
    );

    this.runRecoveryStep("restore the canonical playback state", () => {
      this.stepIndex = Math.max(
        0,
        Math.min(this.steps.length, Math.trunc(this.stepIndex)),
      );
      this.selectedCompleteEntry = false;
      try {
        this.currentState =
          this.steps.length > 0
            ? playbackStateAtStep(
                this.initialState,
                this.steps,
                this.stepIndex,
              )
            : this.currentState.clone();
      } catch (stateError) {
        console.error(
          "[FreeCell] Could not restore the canonical playback state",
          stateError,
        );
        this.stepIndex = 0;
        this.currentState = this.initialState.clone();
      }
    });
    this.runRecoveryStep("render the restored board", () =>
      this.renderBoard(),
    );
    this.runRecoveryStep("restore the move caption", () =>
      this.updateCaption(),
    );
    this.runRecoveryStep("restore step selection", () => {
      this.updateStepSelection();
      this.updatePlaybackStepHighlight();
    });
    this.runRecoveryStep("restore position metadata", () =>
      this.updatePositionMeta(),
    );
    this.runRecoveryStep("restore application controls", () => {
      this.updateControls();
      this.updateImageImportControls();
    });

    const detail = errorMessage(error);
    const conciseDetail =
      detail.length > 160 ? `${detail.slice(0, 157)}...` : detail;
    this.runRecoveryStep("show the recovery status", () =>
      this.setStatus(
        "error",
        `${context} failed: ${conciseDetail}. Controls restored.`,
      ),
    );
  }

  private runRecoveryStep(label: string, action: () => void): void {
    try {
      action();
    } catch (error) {
      console.error(`[FreeCell] Could not ${label}`, error);
    }
  }

  private handleImagePaste(event: ClipboardEvent): Promise<void> | void {
    if (
      this.isSolving ||
      this.isImportingImage ||
      this.isCapturingScreen ||
      this.editorDialog.open ||
      this.settingsDialog.open
    ) {
      return;
    }
    const file = imageFileFromClipboard(event);
    if (file) {
      event.preventDefault();
      if (!this.imageImportDialog.open) {
        this.openImageImport();
      }
      if (this.imageImportDialog.open) {
        return this.importImage(file);
      }
      return;
    }

    const text = clipboardTextFromEvent(event);
    if (!isPotentialGameStateJson(text)) {
      return;
    }
    event.preventDefault();
    if (!this.imageImportDialog.open) {
      this.openImageImport();
    }
    if (this.imageImportDialog.open) {
      this.importJsonGameState(text);
    }
  }

  private importJsonGameState(text: string): void {
    const result = parseGameStateJson(text);
    if (!result.valid || !result.gameState || !result.snapshot) {
      this.importedRecognition = null;
      this.importedJsonGameState = null;
      this.importedJsonSnapshot = null;
      this.imageImportStatus.dataset.tone = "error";
      this.imageImportStatus.textContent =
        result.errors[0]?.path
          ? `Invalid game-state JSON at ${result.errors[0].path}: ${result.errors[0].message}`
          : `Invalid game-state JSON: ${result.errors[0]?.message ?? "The position could not be validated."}`;
      this.imageImportSummary.hidden = true;
      this.imageImportSummary.innerHTML = "";
      this.imageImportWarnings.hidden = result.errors.length === 0;
      this.imageImportWarnings.innerHTML = result.errors.length
        ? `<strong>Fix these JSON issues</strong><ul>${result.errors
            .slice(0, 6)
            .map(
              (error) =>
                `<li>${escapeHtml(error.path ? `${error.path}: ` : "")}${escapeHtml(error.message)}</li>`,
            )
            .join("")}</ul>`
        : "";
      this.imageImportProgress.hidden = true;
      this.updateImageImportControls();
      return;
    }

    this.importedRecognition = null;
    this.importedJsonGameState = result.gameState;
    this.importedJsonSnapshot = result.snapshot;
    if (this.importPreviewUrl) {
      URL.revokeObjectURL(this.importPreviewUrl);
      this.importPreviewUrl = null;
    }
    this.imagePreview.hidden = true;
    this.imagePreview.removeAttribute("src");
    this.imageDropHint.hidden = false;
    const hintTitle = this.imageDropHint.querySelector("strong");
    const hintDetail = this.imageDropHint.querySelector("span");
    if (hintTitle) {
      hintTitle.textContent = "Game-state JSON loaded";
    }
    if (hintDetail) {
      hintDetail.textContent =
        "Review the position below, or paste another JSON object to replace it.";
    }
    this.imageImportStatus.dataset.tone = "success";
    this.imageImportStatus.textContent =
      `Valid ${result.gameState.schemaVersion}: ${gameStateSummary(result.gameState)}.`;
    this.imageImportSummary.hidden = false;
    this.imageImportSummary.innerHTML = `
      <div>
        <span>Format</span>
        <strong>${escapeHtml(result.gameState.schemaVersion)}</strong>
      </div>
      <div>
        <span>Position</span>
        <strong>${escapeHtml(gameStateSummary(result.gameState))}</strong>
      </div>
      <div>
        <span>Foundation order</span>
        <strong>C · D · H · S</strong>
      </div>
      <div>
        <span>Tableau order</span>
        <strong>top-to-bottom</strong>
      </div>
      <div>
        <span>Cards</span>
        <strong>52 / 52</strong>
      </div>
      <div>
        <span>Method</span>
        <strong>Pasted JSON</strong>
      </div>
    `;
    this.imageImportWarnings.hidden = true;
    this.imageImportWarnings.innerHTML = "";
    this.imageReviewButton.textContent = "Review pasted position";
    this.imageImportProgress.hidden = true;
    this.updateImageImportControls();
  }

  private async captureScreen(): Promise<void> {
    if (this.isImportingImage || this.isCapturingScreen) {
      return;
    }
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.getDisplayMedia !== "function") {
      this.imageImportStatus.dataset.tone = "error";
      this.imageImportStatus.textContent =
        "Screen capture is not available in this browser or secure context.";
      return;
    }

    this.resetImageImport();
    const controller = new AbortController();
    this.imageCaptureAbortController = controller;
    this.isCapturingScreen = true;
    this.updateImageImportControls();
    this.imageImportStatus.dataset.tone = "working";
    this.imageImportStatus.textContent =
      "Choose the game screen, window, or tab to capture.";

    let stream: MediaStream | null = null;
    try {
      stream = await mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (controller.signal.aborted) {
        return;
      }
      this.imageImportStatus.textContent = "Capturing the selected screen...";
      const file = await captureDisplayFrame(stream);
      if (
        controller.signal.aborted ||
        this.imageCaptureAbortController !== controller
      ) {
        return;
      }
      this.imageCaptureAbortController = null;
      this.isCapturingScreen = false;
      this.updateImageImportControls();
      await this.importImage(file);
    } catch (error) {
      if (
        controller.signal.aborted ||
        this.imageCaptureAbortController !== controller
      ) {
        return;
      }
      const cancelled =
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "NotAllowedError");
      this.imageImportStatus.dataset.tone = cancelled ? "warning" : "error";
      this.imageImportStatus.textContent = cancelled
        ? "Screen capture was cancelled."
        : error instanceof Error
          ? `Screen capture failed: ${error.message}`
          : "Screen capture failed.";
      this.imageImportProgress.hidden = true;
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      if (this.imageCaptureAbortController === controller) {
        this.imageCaptureAbortController = null;
        this.isCapturingScreen = false;
        this.updateImageImportControls();
      }
    }
  }

  private openImageImport(): void {
    if (this.isSolving || this.isImportingImage || this.isCapturingScreen) {
      return;
    }
    this.stopEverything();
    this.resetImageImport();
    this.imageImportDialog.returnValue = "";
    this.imageImportDialog.showModal();
  }

  private resetImageImport(): void {
    this.importedRecognition = null;
    this.importedJsonGameState = null;
    this.importedJsonSnapshot = null;
    if (this.importPreviewUrl) {
      URL.revokeObjectURL(this.importPreviewUrl);
      this.importPreviewUrl = null;
    }
    this.imagePreview.hidden = true;
    this.imagePreview.removeAttribute("src");
    this.imageDropHint.hidden = false;
    const hintTitle = this.imageDropHint.querySelector("strong");
    const hintDetail = this.imageDropHint.querySelector("span");
    if (hintTitle) {
      hintTitle.textContent =
        "Drop, paste, or capture a screenshot — or paste game-state JSON";
    }
    if (hintDetail) {
      hintDetail.textContent =
        "Press Ctrl+V or Command+V, choose a file, or capture a window. JSON can be pasted anywhere while this dialog is open.";
    }
    this.imageFileInput.value = "";
    this.imageImportStatus.dataset.tone = "idle";
    this.imageImportStatus.textContent =
      "Waiting for a screenshot or game-state JSON.";
    this.imageImportSummary.hidden = true;
    this.imageImportSummary.innerHTML = "";
    this.imageImportWarnings.hidden = true;
    this.imageImportWarnings.innerHTML = "";
    this.imageReviewButton.disabled = true;
    this.imageImportProgress.hidden = true;
    this.imageImportProgressBar.value = 0;
    this.imageImportProgressValue.textContent = "0%";
    this.imageImportProgressText.textContent = "Preparing image";
    this.imageDropZone.classList.remove("is-drag-over");
    this.updateImageImportControls();
  }

  private updateImageImportControls(): void {
    const busy = this.isImportingImage || this.isCapturingScreen;
    const canCapture =
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getDisplayMedia === "function";
    this.imageChooseButton.disabled = busy;
    this.imageCaptureButton.disabled = busy || !canCapture;
    this.imageCaptureButton.title =
      "Select the game window to attempt to import the game";
    this.imageFileInput.disabled = busy;
    this.imageDropZone.setAttribute(
      "aria-disabled",
      String(busy),
    );
    this.imageDropZone.setAttribute(
      "aria-busy",
      String(busy),
    );
    this.imageReviewButton.disabled =
      busy ||
      (this.importedRecognition === null &&
        this.importedJsonSnapshot === null);
    const cancelButton =
      this.root.querySelector<HTMLButtonElement>("#image-import-cancel");
    if (cancelButton) {
      // Keep Cancel available while work is in progress so the click can abort
      // recognition instead of merely closing a disabled dialog.
      cancelButton.disabled = false;
    }
  }

  private updateImageImportProgress(update: ImageImportProgress): void {
    const progress = Math.max(0, Math.min(1, update.progress));
    this.imageImportProgressText.textContent = update.label;
    this.imageImportProgressValue.textContent = `${Math.round(progress * 100)}%`;
    this.imageImportProgressBar.value = progress;
  }

  private cancelImageImport(): void {
    const controller = this.imageImportAbortController;
    this.imageImportAbortController = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    const captureController = this.imageCaptureAbortController;
    this.imageCaptureAbortController = null;
    if (captureController && !captureController.signal.aborted) {
      captureController.abort();
    }
    this.isImportingImage = false;
    this.isCapturingScreen = false;
    this.imageImportProgress.hidden = true;
    this.imageImportProgressBar.value = 0;
    this.updateImageImportControls();
  }

  private async importImage(file: File): Promise<void> {
    if (this.isImportingImage) {
      return;
    }
    if (file.size > 40 * 1024 * 1024) {
      this.imageImportStatus.dataset.tone = "error";
      this.imageImportStatus.textContent =
        "That image is larger than 40 MB. Crop or resize the screenshot and try again.";
      return;
    }

    this.importedRecognition = null;
    this.importedJsonGameState = null;
    this.importedJsonSnapshot = null;
    if (this.importPreviewUrl) {
      URL.revokeObjectURL(this.importPreviewUrl);
    }
    this.importPreviewUrl = URL.createObjectURL(file);
    this.imagePreview.src = this.importPreviewUrl;
    this.imagePreview.hidden = false;
    this.imageDropHint.hidden = true;
    this.imageImportStatus.dataset.tone = "working";
    this.imageImportStatus.textContent = "Processing the image locally...";
    this.imageImportSummary.hidden = true;
    this.imageImportWarnings.hidden = true;
    this.imageImportProgressText.textContent = "Preparing image";
    this.imageImportProgressValue.textContent = "0%";
    this.imageImportProgressBar.value = 0;
    this.imageImportProgress.hidden = false;
    const controller = new AbortController();
    this.imageImportAbortController = controller;
    this.isImportingImage = true;
    this.updateImageImportControls();
    this.updateImageImportProgress({
      label: "Decoding the screenshot",
      progress: 0.01,
    });

    try {
      const result = await recognizeGameImage(
        file,
        (update) => {
          if (this.imageImportAbortController !== controller) {
            return;
          }
          this.updateImageImportProgress(update);
        },
        { signal: controller.signal },
      );
      if (this.imageImportAbortController !== controller) {
        return;
      }
      this.importedRecognition = result;
      this.renderImageImportResult(result);
      this.updateImageImportProgress({
        label: "Recognition complete",
        progress: 1,
      });
    } catch (error) {
      if (this.imageImportAbortController !== controller) {
        return;
      }
      if (controller.signal.aborted) {
        this.imageImportStatus.dataset.tone = "warning";
        this.imageImportStatus.textContent = "Image import cancelled.";
        this.imageImportProgressText.textContent = "Import cancelled";
        return;
      }
      this.importedRecognition = null;
      this.imageImportStatus.dataset.tone = "error";
      this.imageImportStatus.textContent = formatImageRecognitionError(error);
      this.imageImportProgressText.textContent = "Recognition failed";
    } finally {
      if (this.imageImportAbortController === controller) {
        this.imageImportAbortController = null;
        this.isImportingImage = false;
        this.updateImageImportControls();
      }
    }
  }

  private renderImageImportResult(result: ImageRecognitionResult): void {
    const confidence = Math.round(result.confidence * 100);
    const hasWarnings = result.warnings.length > 0;
    this.imageImportStatus.dataset.tone =
      result.isPartial || hasWarnings ? "warning" : "success";
    this.imageImportStatus.textContent = result.usedOpeningLayout
      ? `Recognized the opening layout for ${result.gameName}. Review the cards before applying.`
      : result.isPartial
        ? `Recognized part of ${result.gameName}. Review the detected cards and assign the unknown cards staged in the foundations.`
      : hasWarnings
        ? "A position was detected, but some card labels need review."
        : `Recognized ${result.gameName}. Review the detected cards before applying.`;
    this.imageReviewButton.textContent = result.isPartial
      ? "Review position"
      : "Review detected layout";

    this.imageImportSummary.hidden = false;
    this.imageImportSummary.innerHTML = `
      <div>
        <span>Game</span>
        <strong>${escapeHtml(result.gameName)}</strong>
      </div>
      <div>
        <span>App layout</span>
        <strong>${escapeHtml(result.sourceProfile.profile.label)}</strong>
      </div>
      <div>
        <span>Layout evidence</span>
        <strong>${escapeHtml(`${result.sourceProfile.method}: ${result.sourceProfile.reason}`)}</strong>
      </div>
      <div>
        <span>Image</span>
        <strong>${result.imageWidth} × ${result.imageHeight}</strong>
      </div>
      <div>
        <span>Tableau</span>
        <strong>${result.tableauCounts.join(" · ")}</strong>
      </div>
      <div>
        <span>Cards read</span>
        <strong>${result.recognizedCards} / 52</strong>
      </div>
      <div>
        <span>Method</span>
        <strong>${result.usedOpeningLayout ? "Game opening layout" : result.isPartial ? "Partial card recognition" : "Visible card labels"}</strong>
      </div>
      <div>
        <span>Confidence</span>
        <strong>${confidence}%</strong>
      </div>
    `;

    this.imageImportWarnings.hidden = !hasWarnings;
    this.imageImportWarnings.innerHTML = hasWarnings
      ? `
        <strong>Review recommended</strong>
        <ul>${result.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>
      `
      : "";
  }

  private reviewImportedLayout(): void {
    if (this.importedJsonGameState && this.importedJsonSnapshot) {
      this.stopEverything();
      this.editorState = editorPositionFromSnapshot(this.importedJsonSnapshot);
      this.editorReviewNotice =
        "Pasted game-state JSON loaded for review. Apply the position to start solving.";
      this.imageImportDialog.close();
      this.editorDialog.returnValue = "";
      this.renderEditor();
      this.editorDialog.showModal();
      this.setStatus("idle", "Pasted game-state JSON loaded for review");
      return;
    }
    const result = this.importedRecognition;
    if (!result) {
      return;
    }
    this.stopEverything();
    this.editorState = cloneEditorPosition(result.reviewPosition);
    this.editorReviewNotice = result.isPartial
      ? "Partial screenshot import: drag the marked cards into place until the position is valid."
      : null;
    this.imageImportDialog.close();
    this.editorDialog.returnValue = "";
    this.renderEditor();
    this.editorDialog.showModal();
    this.setStatus(
      "idle",
      result.usedOpeningLayout
        ? `Game #${result.gameNumber} opening position loaded for review`
        : "Recognized screenshot loaded for review",
    );
  }

  private newDeal(): void {
    this.stopEverything();
    this.initialState = GameState.fromDeal(randomDealSeed());
    this.currentState = this.initialState.clone();
    this.clearSolution();
    this.renderBoard();
    this.updatePositionMeta();
    this.setStatus("idle", "Fresh deal ready");
    this.updateControls();
  }

  private dealMicrosoftSeed(): void {
    const raw = this.seedInput.value.trim();
    if (!/^\d+$/.test(raw)) {
      this.setStatus("error", "Enter a whole-number Microsoft deal seed");
      this.seedInput.focus();
      return;
    }
    const seed = Number(raw);
    if (seed < 1 || seed > MICROSOFT_FREECELL_MAX_SEED) {
      this.setStatus(
        "error",
        `Microsoft deal seed must be from 1 to ${MICROSOFT_FREECELL_MAX_SEED}`,
      );
      this.seedInput.focus();
      return;
    }

    try {
      const state = GameState.fromMicrosoftDeal(seed);
      this.stopEverything();
      this.initialState = state;
      this.currentState = state.clone();
      this.clearSolution();
      this.renderBoard();
      this.updatePositionMeta();
      this.setStatus("idle", `Microsoft deal #${seed} ready`);
      this.updateControls();
    } catch (error) {
      this.setStatus(
        "error",
        error instanceof Error ? error.message : "Could not generate that deal.",
      );
      this.seedInput.focus();
    }
  }

  private restoreSettingsDefaults(): void {
    const hardwareThreads =
      typeof navigator !== "undefined" && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    this.threadSelect.value = String(Math.max(1, Math.min(4, hardwareThreads)));
    this.hashBitsSelect.value = "64";
    this.moveModeSelect.value = DEFAULT_MOVE_MODE;
    this.maxExpandedInput.value = "10000000";
    this.timeLimitInput.value = "0";
    this.weightInput.value = "1.0";
    this.highlightDurationRange.value = String(
      DEFAULT_ANIMATION_TIMINGS.highlightMs,
    );
    this.highlightDurationInput.value = String(
      DEFAULT_ANIMATION_TIMINGS.highlightMs,
    );
    this.moveDurationRange.value = String(DEFAULT_ANIMATION_TIMINGS.moveMs);
    this.moveDurationInput.value = String(DEFAULT_ANIMATION_TIMINGS.moveMs);
    this.pauseDurationRange.value = String(DEFAULT_ANIMATION_TIMINGS.pauseMs);
    this.pauseDurationInput.value = String(DEFAULT_ANIMATION_TIMINGS.pauseMs);
    this.highlightDurationInput.removeAttribute("aria-invalid");
    this.moveDurationInput.removeAttribute("aria-invalid");
    this.pauseDurationInput.removeAttribute("aria-invalid");
    Object.assign(this.animationTimings, DEFAULT_ANIMATION_TIMINGS);
  }

  private bindAnimationTimingControl(
    rangeInput: HTMLInputElement,
    numberInput: HTMLInputElement,
    timingKey: ConfigurableAnimationTiming,
  ): void {
    const bounds = ANIMATION_TIMING_BOUNDS[timingKey];
    const fallback = DEFAULT_ANIMATION_TIMINGS[timingKey];

    rangeInput.addEventListener("input", () => {
      void this.runAction("Change playback animation timing", () => {
        const next = coerceAnimationTiming(rangeInput.value, bounds, fallback);
        this.animationTimings[timingKey] = next;
        numberInput.value = String(next);
        numberInput.removeAttribute("aria-invalid");
      });
    });

    numberInput.addEventListener("input", () => {
      void this.runAction("Change playback animation timing", () => {
        const rawValue = numberInput.value.trim();
        const numericValue = Number(rawValue);
        const valid =
          rawValue !== "" &&
          Number.isFinite(numericValue) &&
          numericValue >= bounds.min &&
          numericValue <= bounds.max;
        if (valid) {
          const next = coerceAnimationTiming(numericValue, bounds, fallback);
          this.animationTimings[timingKey] = next;
          rangeInput.value = String(next);
          numberInput.removeAttribute("aria-invalid");
        } else {
          numberInput.setAttribute("aria-invalid", "true");
        }
      });
    });

    const commit = () => {
      void this.runAction("Commit playback animation timing", () =>
        this.commitAnimationTimingControl(rangeInput, numberInput, timingKey),
      );
    };
    numberInput.addEventListener("change", commit);
    numberInput.addEventListener("blur", commit);
  }

  private commitAnimationTimingControl(
    rangeInput: HTMLInputElement,
    numberInput: HTMLInputElement,
    timingKey: ConfigurableAnimationTiming,
  ): void {
    const next = coerceAnimationTiming(
      numberInput.value,
      ANIMATION_TIMING_BOUNDS[timingKey],
      DEFAULT_ANIMATION_TIMINGS[timingKey],
    );
    this.animationTimings[timingKey] = next;
    rangeInput.value = String(next);
    numberInput.value = String(next);
    numberInput.removeAttribute("aria-invalid");
  }

  private readSolverSettings(): SolverSettings {
    const maxExpandedValue = this.maxExpandedInput.value.trim();
    const maxExpandedPerBranch = Number(maxExpandedValue);
    if (
      maxExpandedValue === "" ||
      !Number.isSafeInteger(maxExpandedPerBranch) ||
      maxExpandedPerBranch < 0
    ) {
      this.maxExpandedInput.focus();
      throw new Error("Max expansions must be zero or a positive whole number.");
    }
    const timeLimitValue = this.timeLimitInput.value.trim();
    const timeLimitMs = Number(timeLimitValue);
    if (
      timeLimitValue === "" ||
      !Number.isSafeInteger(timeLimitMs) ||
      timeLimitMs < 0
    ) {
      this.timeLimitInput.focus();
      throw new Error("Time limit must be zero or a positive whole number of milliseconds.");
    }
    const weight = Number(this.weightInput.value);
    if (!Number.isFinite(weight) || weight <= 0) {
      this.weightInput.focus();
      throw new Error("Heuristic weight must be greater than zero.");
    }
    const moveMode = this.moveModeSelect.value as MoveSelectionMode;
    const hashBits: HashBits =
      this.hashBitsSelect.value === "128" ? 128 : 64;
    return {
      threads: Math.max(1, Number(this.threadSelect.value)),
      modes: moveMode === "both"
        ? [true, false]
        : [moveMode === "supermoves"],
      hashBits,
      maxExpandedPerBranch,
      timeLimitMs,
      weight,
    };
  }

  private async solve(): Promise<void> {
    if (this.isSolving) {
      return;
    }
    this.stopPlayback();
    const solveStartState = this.currentState.clone();

    if (solveStartState.isSolved()) {
      this.setStatus("success", "Position is already complete");
      return;
    }

    let settings: SolverSettings;
    try {
      settings = this.readSolverSettings();
    } catch (error) {
      this.setStatus(
        "error",
        error instanceof Error ? error.message : "Invalid solver settings.",
      );
      this.settingsDialog.showModal();
      return;
    }

    this.initialState = solveStartState.clone();
    this.clearSolution();
    this.isSolving = true;
    const { modes } = settings;
    const generation = ++this.solveGeneration;
    this.searchStats.hidden = false;
    this.searchStats.querySelectorAll<HTMLElement>("[data-stat]").forEach((element) => {
      element.textContent = "0";
    });
    this.setStatus(
      "working",
      "Preparing parallel search…",
    );
    this.updateControls();

    try {
      const runs: ModeSolveRun[] = [];
      let expandedBeforeMode = 0;
      let generatedBeforeMode = 0;
      let statesSeenBeforeMode = 0;
      for (const supermoves of modes) {
        const result = await this.solver.solve(solveStartState.toSnapshot(), {
          threads: settings.threads,
          maxExpandedPerBranch: settings.maxExpandedPerBranch,
          timeLimitMs: settings.timeLimitMs,
          weight: settings.weight,
          supermoves,
          hashBits: settings.hashBits,
          onProgress: (progress) =>
            this.queueProgress({
              ...progress,
              expanded: expandedBeforeMode + progress.expanded,
              generated: generatedBeforeMode + progress.generated,
              statesSeen: statesSeenBeforeMode + progress.statesSeen,
            }),
        });
        if (generation !== this.solveGeneration) {
          return;
        }
        if (result.status === "cancelled") {
          this.handleSolveResult(result);
          return;
        }
        runs.push({ result, supermoves });
        expandedBeforeMode += result.stats.expanded;
        generatedBeforeMode += result.stats.generated;
        statesSeenBeforeMode += result.stats.statesSeen;
      }
      this.handleSolveResult(combineSolveRuns(runs));
    } catch (error) {
      if (generation !== this.solveGeneration) {
        return;
      }
      this.setStatus(
        "error",
        error instanceof Error ? error.message : "The solver encountered an error.",
      );
    } finally {
      if (generation !== this.solveGeneration) {
        return;
      }
      if (this.progressFrame) {
        cancelAnimationFrame(this.progressFrame);
        this.progressFrame = 0;
      }
      this.isSolving = false;
      this.updateControls();
    }
  }

  private handleSolveResult(result: ParallelSolveResult): void {
    if (result.status === "cancelled") {
      this.setStatus("warning", "Search stopped");
      return;
    }

    this.renderSearchStats(
      result.stats.statesSeen,
      result.stats.expanded,
      result.stats.generated,
      result.stats.workers,
    );

    if (result.status === "solved") {
      const moves = [...result.prefixMoves, ...result.moves];
      this.solutionNotation = formatStandardNotation(moves);
      this.steps = buildTimeline(this.initialState, moves);
      this.stepIndex = 0;
      this.selectedCompleteEntry = false;
      this.currentState = this.initialState.clone();
      this.renderBoard();
      this.renderSteps();
      this.renderSolutionHeader();
      this.setStatus(
        "success",
        `Solution found` +
          `${formatMoveModeSuffix(result.moveMode)}: ` +
          `${moves.length} moves in ${formatDuration(result.stats.elapsedMs)}`,
      );
      this.updateControls();
      return;
    }

    this.setStatus(
      result.status === "proved-impossible" ? "warning" : "error",
      result.message ??
        (result.status === "limit"
          ? "Search limit reached"
          : "No solution found"),
    );
  }

  private queueProgress(progress: ParallelProgress): void {
    this.pendingProgress = progress;
    if (this.progressFrame) {
      return;
    }
    this.progressFrame = requestAnimationFrame(() => {
      void this.runAction("Update solver progress", () => {
        this.progressFrame = 0;
        if (!this.pendingProgress) {
          return;
        }
        const current = this.pendingProgress;
        this.pendingProgress = null;
        this.renderSearchStats(
          current.statesSeen,
          current.expanded,
          current.generated,
          current.workers,
        );
        this.setStatus(
          "working",
          `Searching ` +
            `${current.workers} worker${current.workers === 1 ? "" : "s"} · ` +
            `${formatNumber(current.statesSeen)} states visited · ` +
            `${formatNumber(current.expanded)} expanded · ` +
            `${current.supermoves ? "with supermoves" : "single-card moves"}`,
        );
      });
    });
  }

  private renderSearchStats(
    statesSeen: number,
    expanded: number,
    generated: number,
    workers: number,
  ): void {
    const values: Record<string, number> = {
      statesSeen,
      expanded,
      generated,
      workers,
    };
    this.searchStats.querySelectorAll<HTMLElement>("[data-stat]").forEach((element) => {
      const key = element.dataset.stat;
      if (key) {
        element.textContent = formatNumber(values[key] ?? 0);
      }
    });
  }

  private renderSolutionHeader(): void {
    this.stepsSection.hidden = false;
    this.setNotationExpanded(false);
    this.notationOutput.innerHTML = notationMarkup(
      notationMoveTokens(this.steps.map((step) => step.move)),
      10,
    );
    const count = this.root.querySelector<HTMLElement>("#step-count");
    if (count) {
      count.textContent = String(this.steps.length);
    }
  }

  private async copyStandardNotation(): Promise<void> {
    if (!this.solutionNotation) {
      return;
    }
    try {
      await copyTextToClipboard(this.solutionNotation);
      this.setStatus("success", "Standard notation copied");
    } catch (error) {
      this.setStatus(
        "warning",
        error instanceof Error ? error.message : "Could not copy the solution.",
      );
    }
  }

  private clearSolution(): void {
    this.clearTransitionOverlay();
    this.steps = [];
    this.solutionNotation = "";
    this.stepIndex = 0;
    this.selectedCompleteEntry = false;
    this.linkedHoverStep = null;
    this.linkedFocusStep = null;
    this.playbackHighlightStep = null;
    this.setNotationExpanded(false);
    this.stepsSection.hidden = true;
    this.searchStats.hidden = true;
    this.stepsList.innerHTML = "";
    this.notationOutput.textContent = "";
    this.caption.dataset.visible = "false";
    this.playbackBar.hidden = false;
  }

  private setNotationExpanded(expanded: boolean): void {
    this.notationToggleButton.setAttribute("aria-expanded", String(expanded));
    this.notationContent.hidden = !expanded;
    this.updatePlaybackStepHighlight();
    if (!expanded) {
      this.setLinkedHoverStep(null);
      this.setLinkedFocusStep(null);
    }
  }

  private stopEverything(): void {
    this.stopPlayback();
    this.solveGeneration += 1;
    this.solver.cancel();
    this.isSolving = false;
    this.pendingProgress = null;
    if (this.progressFrame) {
      cancelAnimationFrame(this.progressFrame);
      this.progressFrame = 0;
    }
  }

  private clearMovingCardAnimation(cancelWait = true): void {
    if (cancelWait) {
      this.cancelPlaybackWait();
    }
    for (const animation of this.movingCardAnimations) {
      animation.cancel();
    }
    this.movingCardAnimations = [];
    this.movingCardEntries = [];
    for (const target of this.movingCardTargets) {
      target.classList.remove("is-animation-target");
    }
    this.movingCardTargets.clear();
    this.movingCardLayer?.remove();
    this.movingCardLayer = null;
  }

  private waitForPlayback(milliseconds: number): Promise<boolean> {
    this.cancelPlaybackWait();
    const wait = createPlaybackWait(milliseconds);
    this.activePlaybackWait = wait;
    return wait.promise.finally(() => {
      if (this.activePlaybackWait === wait) {
        this.activePlaybackWait = null;
      }
    });
  }

  private cancelPlaybackWait(): void {
    this.activePlaybackWait?.cancel();
    this.activePlaybackWait = null;
  }

  private clearTransitionOverlay(): void {
    this.transitionLayer?.remove();
    this.transitionLayer = null;
    this.board
      .querySelectorAll<HTMLElement>(".is-transition-destination")
      .forEach((element) =>
        element.classList.remove("is-transition-destination"),
      );
  }

  private handleTransitionResize(): void {
    // ResizeObserver callbacks are delivered after the responsive layout has
    // settled and before the next paint, so the overlay is rebuilt in that
    // same synchronous task and lands in a single frame.
    void this.runAction("Refresh playback layout after resize", () =>
      this.refreshTransitionAfterResize(),
    );
  }

  private observeBoardResize(): void {
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    this.boardResizeObserver?.disconnect();
    this.boardResizeObserver = new ResizeObserver(() => {
      this.handleTransitionResize();
    });
    this.boardResizeObserver.observe(this.board);
  }

  /**
   * Rebuilds layout-dependent playback visuals only after the responsive board
   * has settled. Paused and preview overlays are reconstructed from immutable
   * timeline snapshots; active card animations are retargeted in place so a
   * resize cannot leave their destination coordinates stale.
   */
  private refreshTransitionAfterResize(): void {
    if (
      this.isPlaying &&
      this.playbackPreviewActive &&
      this.playbackHighlightStep !== null
    ) {
      this.renderPausedTransition(this.playbackHighlightStep, true);
      return;
    }

    if (!this.isPlaying && this.stepIndex > 0) {
      this.renderPausedTransition(this.stepIndex);
      return;
    }

    if (this.movingCardLayer) {
      this.updateMovingCardAnimationForLayout();
      return;
    }

    this.clearTransitionOverlay();
  }

  private updateMovingCardAnimationForLayout(): void {
    if (!this.movingCardLayer) {
      return;
    }
    for (const entry of this.movingCardEntries) {
      if (!entry.code) {
        continue;
      }
      const destination = this.board.querySelector<HTMLElement>(
        `[data-card-code="${CSS.escape(entry.code)}"]`,
      );
      if (!destination) {
        entry.animation.cancel();
        entry.wrapper.remove();
        continue;
      }
      this.movingCardTargets.add(destination);
      const destinationRect = destination.getBoundingClientRect();
      const effect = entry.animation.effect;
      if (effect && "setKeyframes" in effect) {
        (effect as KeyframeEffect).setKeyframes(
          this.movingCardAnimationKeyframes(
            entry.sourceRect,
            destinationRect,
          ),
        );
      }
    }
  }

  private movingCardAnimationKeyframes(
    sourceRect: CardAnimationRect,
    destinationRect: CardAnimationRect,
  ): Keyframe[] {
    const geometry = movingCardGeometry(
      sourceRect,
      destinationRect,
      this.boardAnimationOrigin(),
    );
    return [
      {
        transform: "translate3d(0, 0, 0) scale(1, 1)",
        filter: "drop-shadow(0 18px 18px rgba(22, 35, 30, .2))",
      },
      {
        transform: `translate3d(${geometry.translateX}px, ${geometry.translateY}px, 0) scale(${geometry.scaleX}, ${geometry.scaleY})`,
        filter: "drop-shadow(0 8px 12px rgba(22, 35, 30, .18))",
      },
    ];
  }

  private boardAnimationOrigin(): BoardAnimationOrigin {
    const boardRect = this.board.getBoundingClientRect();
    return {
      left: boardRect.left + this.board.clientLeft,
      top: boardRect.top + this.board.clientTop,
    };
  }

  /**
   * Selecting a completed numbered move while paused shows both sides of that
   * move. The destination board remains real and interactive; source cards and
   * the connector live in a disposable visual overlay above it.
   */
  private renderPausedTransition(
    selectedStep: number,
    duringPlayback = false,
  ): void {
    this.clearTransitionOverlay();
    if (
      (this.isPlaying && !duringPlayback) ||
      this.selectedCompleteEntry ||
      this.steps.length === 0 ||
      selectedStep <= 0 ||
      selectedStep > this.steps.length
    ) {
      return;
    }

    const step = this.steps[selectedStep - 1];
    const sourceState = playbackStateAtStep(
      this.initialState,
      this.steps,
      selectedStep - 1,
    );
    // The board already shows the destination state; the overlay is built
    // purely from the timeline snapshot above, so this render never rebuilds
    // the board and cannot cancel the pre-move highlight timer that owns
    // playback's current phase.
    this.appendTransitionOverlay(
      sourceState,
      step.cards,
      this.findCardElements(step.cards),
    );
  }

  private captureTransitionSourceVisuals(
    cards: readonly string[],
  ): TransitionSourceVisual[] {
    return [...this.findCardElements(cards).values()].map((element, index) => {
      const rect = element.getBoundingClientRect();
      return {
        element,
        index,
        rect: {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        } satisfies CardAnimationRect,
      };
    });
  }

  private appendTransitionOverlay(
    sourceState: GameState,
    cards: readonly string[],
    destinationElements: ReadonlyMap<string, HTMLElement>,
  ): boolean {
    const destinationRects: CardAnimationRect[] = [];
    destinationElements.forEach((element) => {
      element.classList.add("is-transition-destination");
      const rect = element.getBoundingClientRect();
      destinationRects.push({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    });

    const destinationBounds = unionCardRects(destinationRects);
    if (!destinationBounds) {
      this.clearTransitionOverlay();
      return false;
    }

    const layer = document.createElement("div");
    layer.className = "move-transition-layer";
    layer.setAttribute("aria-hidden", "true");
    layer.innerHTML = this.transitionSourceReplicaMarkup(sourceState, cards);

    // Clones must not shadow the real destination cards in data-card-code
    // queries, so strip the code attribute before appending.
    layer
      .querySelectorAll(".move-transition-source-card .playing-card")
      .forEach((card) => card.removeAttribute("data-card-code"));

    this.board.append(layer);

    const sourceRects = [
      ...layer.querySelectorAll<HTMLElement>(".move-transition-source-card"),
    ].map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      } satisfies CardAnimationRect;
    });
    const sourceBounds = unionCardRects(sourceRects);
    if (!sourceBounds) {
      this.clearTransitionOverlay();
      return false;
    }

    const boardRect = this.board.getBoundingClientRect();
    const originX = boardRect.left + this.board.clientLeft;
    const originY = boardRect.top + this.board.clientTop;
    const localSource = toLocalRect(sourceBounds, originX, originY);
    const localDestination = toLocalRect(destinationBounds, originX, originY);
    const arrow = transitionArrowGeometry(localSource, localDestination);

    layer.insertAdjacentHTML(
      "beforeend",
      `
      <svg class="move-transition-arrow"
           viewBox="0 0 ${this.board.clientWidth} ${this.board.clientHeight}"
           preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <marker id="move-transition-arrowhead"
            markerWidth="30" markerHeight="30" refX="27" refY="15"
            orient="auto" markerUnits="userSpaceOnUse" overflow="visible">
            <path class="move-transition-arrowhead"
              d="M 2 2 L 27 15 L 2 28 L 7 15 Z"></path>
          </marker>
        </defs>
        <path class="move-transition-arrow-outline" d="${arrow.path}"></path>
        <path class="move-transition-arrow-shaft" d="${arrow.path}"></path>
        <path class="move-transition-arrow-marker" d="${arrow.path}"
          marker-end="url(#move-transition-arrowhead)"></path>
      </svg>
      `,
    );

    this.transitionLayer = layer;
    return true;
  }

  private transitionSourceReplicaMarkup(
    sourceState: GameState,
    cards: readonly string[],
  ): string {
    const wanted = new Set(cards);
    const topRow = transitionReplicaTopRowCells(
      sourceState.freeCells,
      sourceState.foundations,
      wanted,
      (card, className) => this.cardMarkup(card, className, "", false),
    );

    const columns = sourceState.columns
      .map((column, columnIndex) => {
        const clones = column
          .map((card, cardIndex) => {
            if (!wanted.has(cardCode(card))) {
              return "";
            }
            const top = cardIndex === column.length - 1;
            const run = top ? this.runLength(column) : 1;
            const badge =
              top && run > 1 ? `<span class="run-badge">×${run}</span>` : "";
            return `
              <div class="tableau-card-wrap move-transition-source-card"
                   style="--card-index:${cardIndex};--card-count:${column.length};z-index:${cardIndex + 1}"
                   aria-hidden="true">
                ${this.cardMarkup(
                  card,
                  top ? "tableau-card is-top" : "tableau-card",
                  badge,
                  false,
                )}
              </div>
            `;
          })
          .join("");
        return `
          <div class="tableau-column" data-column="${columnIndex + 1}"
               style="--card-count:${column.length}">
            ${clones}
          </div>
        `;
      })
      .join("");

    return `
      <div class="top-row" aria-hidden="true">
        <div class="top-zone freecell-zone">
          <span class="zone-label" aria-hidden="true">Free cells</span>
          <div class="top-slot-grid">${topRow.freeCells}</div>
        </div>
        <div class="top-zone foundation-zone">
          <span class="zone-label" aria-hidden="true">Foundations</span>
          <div class="top-slot-grid">${topRow.foundations}</div>
        </div>
      </div>
      <div class="tableau-grid" aria-hidden="true">${columns}</div>
    `;
  }

  private async togglePlayback(): Promise<void> {
    if (this.isPlaying) {
      const paused = await this.pausePlayback();
      if (paused) {
        this.setStatus("idle", "Playback paused");
      }
      return;
    }

    if (this.pausePlaybackTask) {
      await this.pausePlaybackTask;
    }
    await this.play();
  }

  /**
   * Stops every cancellable playback phase, waits for the in-flight move to
   * settle, then commits one canonical (stepIndex, currentState) pair. In
   * particular, a pause during the pre-move preview advances the index to the
   * previewed step because the rendered board is already in its destination
   * state. Resuming therefore starts at the following move instead of
   * replaying the previewed move against the wrong source state.
   */
  private async pausePlayback(): Promise<boolean> {
    if (this.pausePlaybackTask) {
      await this.pausePlaybackTask;
      return !this.isPlaying;
    }
    if (!this.isPlaying) {
      return true;
    }

    const selectedPlaybackStep = resolvePausedPlaybackStep({
      completedStepIndex: this.stepIndex,
      highlightedStep: this.playbackHighlightStep,
      stepCount: this.steps.length,
    });
    const activeAdvance = this.activePlaybackAdvance;
    this.stopPlayback();
    const pausedGeneration = this.playbackGeneration;

    const pauseTask = (async () => {
      if (activeAdvance) {
        await activeAdvance;
      }
      if (
        this.isPlaying ||
        this.playbackGeneration !== pausedGeneration
      ) {
        return;
      }
      this.settlePausedPlayback(selectedPlaybackStep);
    })();
    this.pausePlaybackTask = pauseTask;
    try {
      await pauseTask;
    } finally {
      if (this.pausePlaybackTask === pauseTask) {
        this.pausePlaybackTask = null;
      }
    }

    return (
      !this.isPlaying &&
      this.playbackGeneration === pausedGeneration
    );
  }

  private settlePausedPlayback(selectedPlaybackStep: number): void {
    const pausedState = resolvePausedPlaybackState(
      this.initialState,
      this.steps,
      selectedPlaybackStep,
      null,
    );
    this.stepIndex = pausedState.stepIndex;
    this.selectedCompleteEntry = false;
    this.currentState = pausedState.currentState;
    this.renderBoard();
    this.updateCaption();
    this.updateStepSelection();
    this.updateControls();
    this.renderPausedTransition(this.stepIndex);
    this.updatePositionMeta();
  }

  private async play(): Promise<void> {
    if (this.pausePlaybackTask) {
      await this.pausePlaybackTask;
    }
    if (this.isPlaying || this.steps.length === 0) {
      return;
    }
    if (this.stepIndex >= this.steps.length) {
      this.resetPlayback();
    }

    this.selectedCompleteEntry = false;
    this.isPlaying = true;
    this.clearTransitionOverlay();
    const generation = ++this.playbackGeneration;
    this.setStatus("working", "Animating solution…");
    this.updateControls();

    const foundationFinishStart = foundationFinishStartIndex(
      this.steps.map((step) => step.move),
    );

    while (this.isPlaying && generation === this.playbackGeneration) {
      if (this.stepIndex >= this.steps.length) {
        this.stopPlayback();
        this.showCompleteSelection();
        this.setStatus("success", "Solution complete");
        break;
      }
      this.setPlaybackHighlightStep(this.stepIndex + 1);
      const playbackSpeed = effectivePlaybackSpeed(
        this.speed,
        foundationFinishStart,
        this.stepIndex,
      );
      const highlightBeforeMove = shouldHighlightPlaybackMove(
        foundationFinishStart,
        this.stepIndex,
      );
      const advancing = this.advanceToStep(
        this.stepIndex + 1,
        true,
        playbackSpeed,
        highlightBeforeMove,
      );
      this.activePlaybackAdvance = advancing;
      try {
        await advancing;
      } finally {
        if (this.activePlaybackAdvance === advancing) {
          this.activePlaybackAdvance = null;
        }
      }
      if (!this.isPlaying || generation !== this.playbackGeneration) {
        break;
      }
      const paused = await this.waitForPlayback(
        scaledPlaybackDuration(
          this.animationTimings.pauseMs,
          playbackSpeed,
        ),
      );
      if (!paused) {
        break;
      }
    }
  }

  private stopPlayback(): void {
    this.playbackPreviewActive = false;
    this.clearTransitionOverlay();
    this.clearMovingCardAnimation();
    this.setPlaybackHighlightStep(null);
    this.isPlaying = false;
    this.playbackGeneration += 1;
    this.updateControls();
  }

  private resetPlayback(render = true): void {
    this.stopPlayback();
    this.stepIndex = 0;
    this.setLinkedHoverStep(null);
    this.setLinkedFocusStep(null);
    this.selectedCompleteEntry = false;
    this.currentState = this.initialState.clone();
    if (render) {
      this.renderBoard();
      this.updateCaption();
      this.updatePositionMeta();
      if (this.steps.length > 0) {
        this.setStatus("idle", "Playback reset");
      }
    }
    this.updateStepSelection();
    this.updateControls();
  }

  private async previousStep(): Promise<void> {
    if (this.pausePlaybackTask) {
      await this.pausePlaybackTask;
    }
    if (this.isPlaying) {
      const paused = await this.pausePlaybackForManualStep();
      if (!paused) {
        return;
      }
      if (this.stepIndex === 0) {
        return;
      }

      const targetIndex = this.stepIndex - 1;
      const step = this.steps[targetIndex];
      const targetState = GameState.fromSnapshot(
        step.before,
        this.currentState.hashBits,
      );
      const advanced = await this.animateCardsToState(
        step.cards,
        targetState,
        true,
        this.speed,
      );
      if (advanced) {
        this.commitManualStep(targetIndex);
      }
      return;
    }

    if (this.stepIndex === 0) {
      return;
    }
    await this.jumpToStep(this.stepIndex - 1);
  }

  private async nextStep(): Promise<void> {
    if (this.pausePlaybackTask) {
      await this.pausePlaybackTask;
    }
    if (this.isPlaying) {
      const paused = await this.pausePlaybackForManualStep();
      if (!paused) {
        return;
      }
      if (this.stepIndex < this.steps.length) {
        await this.advanceToStep(
          this.stepIndex + 1,
          true,
          this.speed,
        );
      }
      return;
    }

    if (this.stepIndex < this.steps.length) {
      await this.jumpToStep(this.stepIndex + 1);
    }
  }

  private async pausePlaybackForManualStep(): Promise<boolean> {
    return this.pausePlayback();
  }

  private commitManualStep(stepIndex: number): void {
    this.stepIndex = stepIndex;
    this.updateCaption();
    this.updatePositionMeta();
    this.updateStepSelection();
    this.updateControls();
    this.renderPausedTransition(stepIndex);
  }

  private async advanceToStep(
    targetIndex: number,
    animate: boolean,
    playbackSpeed = this.speed,
    highlightBeforeMove = true,
  ): Promise<void> {
    const clampedTarget = Math.max(
      this.stepIndex,
      Math.min(this.steps.length, Math.trunc(targetIndex)),
    );
    while (this.stepIndex < clampedTarget) {
      const step = this.steps[this.stepIndex];
      if (!step) {
        return;
      }
      const advanced = await this.animateStep(
        step,
        animate,
        playbackSpeed,
        highlightBeforeMove,
      );
      if (!advanced) {
        return;
      }
      this.stepIndex += 1;
      this.updateCaption();
      this.updatePositionMeta();
      this.updateStepSelection();
      this.updateControls();
      if (!this.isPlaying) {
        this.renderPausedTransition(this.stepIndex);
      }
    }
  }

  private async animateStep(
    step: TimelineStep,
    animate: boolean,
    playbackSpeed = this.speed,
    highlightBeforeMove = true,
  ): Promise<boolean> {
    // Resize previews can temporarily render another timeline snapshot. Always
    // derive the next move from the canonical timeline state so a transient
    // preview cannot make playback apply a move to the wrong position.
    const destinationState = playbackDestinationStateAtStep(
      this.initialState,
      this.steps,
      this.stepIndex,
    );
    return this.animateCardsToState(
      step.cards,
      destinationState,
      animate,
      playbackSpeed,
      highlightBeforeMove,
    );
  }

  private async animateCardsToState(
    cards: readonly string[],
    destinationState: GameState,
    animate: boolean,
    playbackSpeed = this.speed,
    highlightBeforeMove = true,
  ): Promise<boolean> {
    this.playbackPreviewActive = false;
    this.clearMovingCardAnimation();
    const sourceVisuals = animate
      ? this.captureTransitionSourceVisuals(cards)
      : [];

    if (
      !animate ||
      sourceVisuals.length === 0 ||
      typeof Element.prototype.animate !== "function"
    ) {
      this.currentState = destinationState;
      this.renderBoard();
      return true;
    }

    if (highlightBeforeMove) {
      this.playbackPreviewActive = true;
      const sourceState = this.currentState;
      this.currentState = destinationState;
      this.renderBoard();
      this.appendTransitionOverlay(
        sourceState,
        cards,
        this.findCardElements(cards),
      );

      const highlighted = await this.waitForPlayback(
        scaledPlaybackDuration(
          this.animationTimings.highlightMs,
          playbackSpeed,
        ),
      );
      this.playbackPreviewActive = false;
      if (!highlighted) {
        return false;
      }
      this.clearTransitionOverlay();
    }

    const movingCardCodes = new Set(
      sourceVisuals
        .map(({ element }) => element.dataset.cardCode)
        .filter((code): code is string => Boolean(code)),
    );
    const layer = document.createElement("div");
    layer.className = "card-animation-layer";
    layer.setAttribute("aria-hidden", "true");
    this.movingCardLayer = layer;
    const boardOrigin = this.boardAnimationOrigin();

    const movingCards: Array<{
      code: string | null;
      wrapper: HTMLElement;
      sourceRect: CardAnimationRect;
    }> = [];

    sourceVisuals.forEach(({ element, rect: sourceRect }) => {
      const geometry = movingCardGeometry(
        sourceRect,
        sourceRect,
        boardOrigin,
      );
      const wrapper = document.createElement("div");
      wrapper.className = "card-animation-layer-card";
      wrapper.style.left = `${geometry.boardLeft}px`;
      wrapper.style.top = `${geometry.boardTop}px`;
      wrapper.style.width = `${geometry.width}px`;
      wrapper.style.height = `${geometry.height}px`;
      wrapper.style.setProperty("--card-width", `${geometry.width}px`);

      const movingCard = element.cloneNode(true) as HTMLElement;
      movingCard.classList.remove("is-animation-target");
      movingCard.classList.add("is-moving");
      movingCard.setAttribute("aria-hidden", "true");
      wrapper.append(movingCard);
      layer.append(wrapper);

      movingCards.push({
        code: element.dataset.cardCode ?? null,
        wrapper,
        sourceRect,
      });
    });

    if (movingCards.length === 0) {
      this.clearMovingCardAnimation();
      this.currentState = destinationState;
      this.renderBoard();
      return true;
    }

    // Hide the moved cards in the post-move DOM itself. Applying the class
    // after renderBoard could let the browser paint them at their destination
    // for one frame before the overlay animation starts.
    // renderBoard replaces the board's children, so attach the overlay afterward.
    this.currentState = destinationState;
    this.renderBoard(true, movingCardCodes);
    this.board.append(layer);

    const animations: Promise<Animation>[] = [];
    movingCards.forEach(({ code, wrapper, sourceRect }, index) => {
      const destination = code
        ? this.board.querySelector<HTMLElement>(
            `[data-card-code="${CSS.escape(code)}"]`,
          )
        : null;
      if (!destination) {
        wrapper.remove();
        return;
      }
      this.movingCardTargets.add(destination);
      const newRect = destination.getBoundingClientRect();
      const dx = sourceRect.left - newRect.left;
      const dy = sourceRect.top - newRect.top;
      const geometry = movingCardGeometry(
        sourceRect,
        newRect,
        this.boardAnimationOrigin(),
      );
      if (
        Math.abs(dx) < 1 &&
        Math.abs(dy) < 1 &&
        Math.abs(geometry.scaleX - 1) < 0.001 &&
        Math.abs(geometry.scaleY - 1) < 0.001
      ) {
        wrapper.remove();
        return;
      }

      const animation = wrapper.animate(
        this.movingCardAnimationKeyframes(sourceRect, newRect),
        {
          duration: scaledPlaybackDuration(
            this.animationTimings.moveMs,
            playbackSpeed,
          ),
          delay: scaledPlaybackDuration(
            index * this.animationTimings.staggerMs,
            playbackSpeed,
          ),
          easing: "cubic-bezier(.2,.72,.25,1)",
          fill: "both",
        },
      );
      this.movingCardAnimations.push(animation);
      this.movingCardEntries.push({
        code,
        wrapper,
        sourceRect,
        animation,
      });
      animations.push(animation.finished);
    });

    if (animations.length > 0) {
      await Promise.allSettled(animations);
    }
    if (this.movingCardLayer === layer) {
      this.clearMovingCardAnimation();
    }
    // The board state was already advanced before the movement animation.
    // A cancellation during movement must still commit that step's index.
    return true;
  }

  private findCardElements(codes: readonly string[]): Map<string, HTMLElement> {
    const elements = new Map<string, HTMLElement>();
    for (const code of codes) {
      const element = this.board.querySelector<HTMLElement>(
        `[data-card-code="${CSS.escape(code)}"]`,
      );
      if (element) {
        elements.set(code, element);
      }
    }
    return elements;
  }

  private renderBoard(
    preserveMovingCardAnimation = false,
    hiddenCardCodes: ReadonlySet<string> = new Set(),
    renderState = this.currentState,
  ): void {
    this.clearTransitionOverlay();
    if (!preserveMovingCardAnimation) {
      this.clearMovingCardAnimation();
    }
    const state = renderState;
    const topRowCells = state.freeCells
      .map((card, index) => {
        if (card === null) {
          return `
            <div class="card-slot freecell-slot" aria-label="Free cell ${index + 1}">
              <span class="slot-mark">+</span>
            </div>
          `;
        }
        return `<div class="slot-card-wrap">${this.cardMarkup(
          card,
          "freecell-card",
          "",
          hiddenCardCodes.has(cardCode(card)),
        )}</div>`;
      })
      .join("");

    const foundations = state.foundations
      .map((count, suit) => {
        const cards = Array.from(
          { length: count },
          (_, rank) => suit * 13 + rank,
        );
        return `
          <div class="card-slot foundation-slot ${count === 13 ? "is-complete" : ""}"
               aria-label="${SUIT_NAMES[suit]} foundation, ${count} cards">
            <span class="foundation-glyph ${suit === 1 || suit === 2 ? "red" : "black"}">
              ${SUIT_GLYPHS[suit]}
            </span>
            <div class="foundation-stack">
              ${cards
                .map(
                  (card, rank) => `
                    <div class="foundation-card-wrap"
                         style="z-index:${rank + 1}">
                      ${this.cardMarkup(
                        card,
                        "foundation-card",
                        "",
                        hiddenCardCodes.has(cardCode(card)),
                      )}
                    </div>
                  `,
                )
                .join("")}
            </div>
          </div>
        `;
      })
      .join("");

    const columns = state.columns
      .map((column, columnIndex) => {
        const cards = column
          .map((card, cardIndex) => {
            const top = cardIndex === column.length - 1;
            const run = top ? this.runLength(column) : 1;
            const badge = top && run > 1 ? `<span class="run-badge">×${run}</span>` : "";
            return `
              <div class="tableau-card-wrap"
                   style="--card-index:${cardIndex};--card-count:${column.length};z-index:${cardIndex + 1}">
                ${this.cardMarkup(
                  card,
                  `tableau-card ${top ? "is-top" : ""}`,
                  badge,
                  hiddenCardCodes.has(cardCode(card)),
                )}
              </div>
            `;
          })
          .join("");
        return `
          <div class="tableau-column ${column.length === 0 ? "is-empty" : ""}"
               data-column="${columnIndex + 1}"
               style="--card-count:${column.length}">
            <span class="column-label">${columnIndex + 1}</span>
            ${column.length === 0 ? '<span class="empty-column-mark">K</span>' : ""}
            ${cards}
          </div>
        `;
      })
      .join("");

    this.board.innerHTML = `
      <div class="top-row">
        <div class="top-zone freecell-zone">
          <span class="zone-label">Free cells</span>
          <div class="top-slot-grid">${topRowCells}</div>
        </div>
        <div class="top-zone foundation-zone">
          <span class="zone-label">Foundations</span>
          <div class="top-slot-grid">${foundations}</div>
        </div>
      </div>
      <div class="tableau-grid">${columns}</div>
    `;
    this.updateCaption();
  }

  private cardMarkup(
    card: Card,
    className = "",
    badge = "",
    hidden = false,
  ): string {
    const code = cardCode(card);
    const rank = RANK_LABELS[card % 13];
    const suitIndex = Math.floor(card / 13);
    const suit = SUIT_GLYPHS[suitIndex];
    const color = isRed(card) ? "red" : "black";
    return `
      <div class="playing-card ${color} ${className} ${hidden ? "is-animation-target" : ""}" data-card-code="${code}" aria-label="${rank} of ${SUIT_NAMES[suitIndex]}">
        <div class="card-corner top-left">
          <span class="card-rank">${rank}</span>
          <span class="card-suit">${suit}</span>
        </div>
        <div class="card-center">${suit}</div>
        <div class="card-corner bottom-right">
          <span class="card-rank">${rank}</span>
          <span class="card-suit">${suit}</span>
        </div>
        ${badge}
      </div>
    `;
  }

  private runLength(column: readonly Card[]): number {
    if (column.length < 2) {
      return column.length;
    }
    let index = column.length - 1;
    while (index > 0 && isDescendingAlternating(column[index - 1], column[index])) {
      index -= 1;
    }
    return column.length - index;
  }

  private renderSteps(): void {
    this.linkedHoverStep = null;
    this.linkedFocusStep = null;
    this.playbackHighlightStep = null;
    const initialStep = `
      <li class="step-item step-item-initial" data-step="0">
        <button type="button" aria-label="Initial state">
          <span class="step-number">00</span>
          <span class="step-copy">
            <span class="step-short">Initial state</span>
            <span class="step-description">Starting position</span>
          </span>
          <span class="step-cards"></span>
        </button>
      </li>
    `;
    const completeStep = `
      <li class="step-item step-item-complete" data-step="${this.steps.length}">
        <button type="button" aria-label="Complete">
          <span class="step-number">52</span>
          <span class="step-copy">
            <span class="step-short">Complete</span>
            <span class="step-description">All cards in foundations</span>
          </span>
          <span class="step-cards"></span>
        </button>
      </li>
    `;
    this.stepsList.innerHTML =
      initialStep +
      this.steps
        .map(
          (step) => `
          <li class="step-item" data-step="${step.number}">
            <button type="button">
              <span class="step-number">${String(step.number).padStart(2, "0")}</span>
              <span class="step-copy">
                <span class="step-short">${step.shortLabel}</span>
                <span class="step-description">${step.description}</span>
              </span>
              <span class="step-cards">${step.cards
                .map((code) => `<span class="card-chip">${code}</span>`)
                .join("")}</span>
            </button>
          </li>
        `,
        )
        .join("") +
      completeStep;
    this.stepsList.querySelectorAll<HTMLButtonElement>("li > button").forEach((button) => {
      button.addEventListener("click", () => {
        void this.runAction("Jump to a solution step", () => {
          const item = button.closest<HTMLElement>("[data-step]");
          const targeted = Number(item?.dataset.step ?? 0);
          if (item?.classList.contains("step-item-complete")) {
            return this.jumpToComplete();
          }
          return this.jumpToStep(targeted);
        });
      });
    });
    this.updateStepSelection();
    this.updatePlaybackStepHighlight();
  }

  private linkedStepFromTarget(
    target: EventTarget | null,
    scope: "notation" | "list" | "any" = "any",
  ): number | null {
    if (!(target instanceof Element)) {
      return null;
    }
    if (scope !== "list") {
      const token = target.closest<HTMLElement>("[data-notation-step]");
      if (token && this.notationOutput.contains(token)) {
        const step = Number(token.dataset.notationStep);
        return Number.isInteger(step) && step > 0 ? step : null;
      }
    }
    if (scope !== "notation") {
      const item = target.closest<HTMLElement>("[data-step]");
      if (item && this.stepsList.contains(item)) {
        if (item.classList.contains("step-item-complete")) {
          return null;
        }
        const step = Number(item.dataset.step);
        return Number.isInteger(step) && step >= 0 ? step : null;
      }
    }
    return null;
  }

  private updateLinkedHoverFromTarget(target: EventTarget | null): void {
    const step = this.linkedStepFromTarget(target);
    if (step !== null) {
      this.setLinkedHoverStep(step);
    }
  }

  private setLinkedHoverStep(step: number | null): void {
    if (step === this.linkedHoverStep) {
      return;
    }
    this.linkedHoverStep = step;
    this.updateLinkedStepHighlight();
  }

  private setLinkedFocusStep(step: number | null): void {
    if (step === this.linkedFocusStep) {
      return;
    }
    this.linkedFocusStep = step;
    this.updateLinkedStepHighlight();
  }

  private setPlaybackHighlightStep(step: number | null): void {
    this.playbackHighlightStep =
      step !== null && Number.isInteger(step) && step > 0 ? step : null;
    this.updatePlaybackStepHighlight();
  }

  private updatePlaybackStepHighlight(): void {
    this.stepsList
      .querySelectorAll<HTMLElement>(".is-playback-highlight")
      .forEach((element) => element.classList.remove("is-playback-highlight"));
    this.notationOutput
      .querySelectorAll<HTMLElement>(".is-playback-highlight")
      .forEach((element) => element.classList.remove("is-playback-highlight"));

    const step = this.playbackHighlightStep;
    if (!this.isPlaying || step === null) {
      return;
    }

    this.stepsList
      .querySelector<HTMLElement>(`[data-step="${step}"]`)
      ?.classList.add("is-playback-highlight");
    if (!this.notationContent.hidden) {
      this.notationOutput
        .querySelector<HTMLElement>(`[data-notation-step="${step}"]`)
        ?.classList.add("is-playback-highlight");
    }
  }

  private updateLinkedStepHighlight(): void {
    this.stepsList
      .querySelectorAll<HTMLElement>(".is-linked-highlight")
      .forEach((element) => element.classList.remove("is-linked-highlight"));
    this.notationOutput
      .querySelectorAll<HTMLElement>(".is-linked-highlight")
      .forEach((element) => element.classList.remove("is-linked-highlight"));

    const step = this.linkedHoverStep ?? this.linkedFocusStep;
    if (step === null) {
      return;
    }
    this.stepsList
      .querySelector<HTMLElement>(`[data-step="${step}"]`)
      ?.classList.add("is-linked-highlight");
    this.notationOutput
      .querySelector<HTMLElement>(`[data-notation-step="${step}"]`)
      ?.classList.add("is-linked-highlight");
  }

  private async jumpToStep(target: number): Promise<void> {
    this.stopPlayback();
    const clamped = Math.max(0, Math.min(this.steps.length, target));
    this.selectedCompleteEntry = false;
    if (clamped === 0) {
      this.setLinkedHoverStep(null);
      this.setLinkedFocusStep(null);
    }
    this.currentState = this.initialState.clone();
    for (let index = 0; index < clamped; index += 1) {
      applyMove(this.currentState, this.steps[index].move);
    }
    this.stepIndex = clamped;
    this.renderBoard();
    this.updateCaption();
    this.updatePositionMeta();
    this.updateStepSelection();
    this.updateControls();
    this.renderPausedTransition(clamped);
  }

  private async jumpToComplete(): Promise<void> {
    this.stopPlayback();
    this.showCompleteSelection();
    this.setStatus("success", "Solution complete");
  }

  private showCompleteSelection(): void {
    if (this.steps.length === 0) {
      return;
    }
    this.clearTransitionOverlay();
    this.stepIndex = this.steps.length;
    this.selectedCompleteEntry = true;
    this.setLinkedHoverStep(null);
    this.setLinkedFocusStep(null);
    this.currentState = this.initialState.clone();
    for (const step of this.steps) {
      applyMove(this.currentState, step.move);
    }
    this.renderBoard();
    this.updateCaption();
    this.updatePositionMeta();
    this.updateStepSelection();
    this.updateControls();
  }

  private updateStepSelection(): void {
    let activeStep: HTMLElement | null = null;
    this.stepsList.querySelectorAll<HTMLElement>("[data-step]").forEach((element) => {
      const step = Number(element.dataset.step);
      element.classList.toggle("is-active", step === this.stepIndex);
      element.classList.toggle("is-complete", step < this.stepIndex);
      const completeEntry = element.classList.contains("step-item-complete");
      if (completeEntry) {
        element.classList.toggle(
          "is-active",
          this.selectedCompleteEntry && step === this.steps.length,
        );
        element.classList.toggle("is-complete", this.selectedCompleteEntry);
      } else if (this.selectedCompleteEntry) {
        element.classList.remove("is-active");
      }
      if (element.classList.contains("is-active")) {
        activeStep = element;
      }
    });
    if (activeStep) {
      this.scrollStepIntoView(activeStep);
    }
    this.updatePlaybackStepHighlight();
  }

  private scrollStepIntoView(element: HTMLElement): void {
    const listBounds = this.stepsList.getBoundingClientRect();
    const stepBounds = element.getBoundingClientRect();

    if (stepBounds.top < listBounds.top) {
      this.stepsList.scrollTop -= listBounds.top - stepBounds.top;
    } else if (stepBounds.bottom > listBounds.bottom) {
      this.stepsList.scrollTop += stepBounds.bottom - listBounds.bottom;
    }
  }

  private updateCaption(): void {
    if (this.selectedCompleteEntry) {
      this.caption.dataset.visible = "true";
      this.caption.innerHTML = `
        <span class="caption-step">Complete</span>
        <strong>All 52 cards are in the foundations</strong>
      `;
      return;
    }
    if (this.stepIndex === 0 || this.steps.length === 0) {
      this.caption.dataset.visible = "false";
      this.caption.innerHTML = "";
      return;
    }
    const step = this.steps[this.stepIndex - 1];
    this.caption.dataset.visible = "true";
    this.caption.innerHTML = `
      <span class="caption-step">Move ${step.number} / ${this.steps.length}</span>
      <strong>${step.description}</strong>
    `;
  }

  private updateControls(): void {
    const playingControls = this.steps.length > 0;
    this.solveButton.disabled = this.isSolving;
    this.stopButton.disabled = !this.isSolving;
    this.newDealButton.disabled = this.isSolving;
    this.seedInput.disabled = this.isSolving;
    this.seedButton.disabled = this.isSolving;
    this.editorButton.disabled = this.isSolving;
    this.importButton.disabled = this.isSolving;
    this.threadSelect.disabled = this.isSolving;
    this.hashBitsSelect.disabled = this.isSolving;
    this.moveModeSelect.disabled = this.isSolving;
    this.maxExpandedInput.disabled = this.isSolving;
    this.timeLimitInput.disabled = this.isSolving;
    this.weightInput.disabled = this.isSolving;
    this.settingsButton.disabled = this.isSolving;
    this.resetSettingsButton.disabled = this.isSolving;
    this.stepsSection.hidden = this.steps.length === 0;
    this.playbackBar.hidden = !playingControls;
    this.previousButton.disabled = !playingControls || this.stepIndex === 0;
    this.nextButton.disabled = !playingControls || this.stepIndex >= this.steps.length;
    this.resetButton.disabled = !playingControls || this.stepIndex === 0;
    this.playButton.textContent = this.isPlaying ? "❚❚" : "▶";
    this.playButton.title = this.isPlaying ? "Pause" : "Play";
    this.playButton.disabled = !playingControls;
    this.copyNotationButton.disabled = !this.solutionNotation;
  }

  private updatePositionMeta(): void {
    this.hashValue.textContent = this.currentState.hash;
    this.foundationValue.textContent = String(this.currentState.foundationCount);
    this.cardValue.textContent = String(52 - this.currentState.foundationCount);
  }

  private setStatus(tone: StatusTone, text: string): void {
    this.status.dataset.tone = tone;
    const textElement = this.status.querySelector<HTMLElement>(".status-text");
    if (textElement) {
      textElement.textContent = text;
    }
  }

  private openEditor(): void {
    this.stopEverything();
    this.populateEditor();
    this.editorDialog.returnValue = "";
    this.editorDialog.showModal();
  }

  private populateEditor(): void {
    this.editorState = editorPositionFromSnapshot(this.currentState.toSnapshot());
    this.editorReviewNotice = null;
    this.editorSelectedColumn = null;
    this.editorDragSuppressClickUntil = 0;
    this.renderEditor();
  }

  private readEditorPosition(): EditorPosition {
    if (!this.editorState) {
      throw new Error("The editor position has not been initialized.");
    }
    return this.editorState;
  }

  private clearEditorPosition(): void {
    if (!this.editorState) {
      return;
    }
    this.editorState = clearEditorPositionToFoundations(this.editorState);
    this.editorReviewNotice = null;
    this.editorSelectedColumn = null;
    this.clearEditorDropHighlights();
    this.renderEditor();
  }

  private renderEditor(): void {
    const state = this.editorState;
    if (!state) {
      return;
    }

    const unknownCount = state.unknownCards?.length ?? 0;
    this.editorReviewNoticeElement.hidden = this.editorReviewNotice === null;
    this.editorReviewNoticeElement.textContent =
      this.editorReviewNotice === null
        ? ""
        : unknownCount > 0
          ? `${this.editorReviewNotice} ${unknownCount} card${unknownCount === 1 ? " is" : "s are"} currently marked unknown.`
          : this.editorReviewNotice;
    this.editorReviewNoticeElement.dataset.unknownCount = String(unknownCount);
    const clickHelp = this.root.querySelector<HTMLElement>("#editor-click-help");
    if (clickHelp) {
      clickHelp.textContent =
        this.editorSelectedColumn === null
          ? "Click a tableau column to select a stacking target. Clicking a card before a target is selected selects that card's tableau."
          : `Column ${this.editorSelectedColumn + 1} is the stacking target. Click any card to add it to the top, or click another tableau's open area to switch targets.`;
      clickHelp.dataset.selectedColumn = String(this.editorSelectedColumn ?? "");
    }

    this.editorColumns.innerHTML = state.columns
      .map(
        (column, columnIndex) => `
          <div class="editor-drop-zone editor-column-zone ${column.length === 0 ? "is-empty" : ""} ${this.editorSelectedColumn === columnIndex ? "is-click-target" : ""}"
               data-editor-zone="column" data-zone-index="${columnIndex}"
               data-card-count="${column.length}"
               data-click-target="${this.editorSelectedColumn === columnIndex ? "true" : "false"}"
               style="--editor-card-count:${column.length}">
            <span class="editor-zone-label">Column ${columnIndex + 1}</span>
            ${this.editorSelectedColumn === columnIndex ? '<span class="editor-target-badge">Stack target</span>' : ""}
            ${column
              .map(
                (card, cardIndex) => `
                  <div class="editor-card-wrap" draggable="true"
                       data-editor-draggable="true" data-drag-kind="column"
                       data-drag-index="${columnIndex}" data-card-index="${cardIndex}"
                       style="--card-index:${cardIndex}">
                    ${this.editorCardMarkup(card)}
                  </div>
                `,
              )
              .join("")}
            ${column.length === 0 ? '<span class="editor-empty-mark">Drop card</span>' : ""}
          </div>
        `,
      )
      .join("");

    this.editorCells.innerHTML = state.freeCells
      .map(
        (card, index) => `
          <div class="editor-drop-zone editor-freecell-zone ${card === null ? "is-empty" : ""}"
               data-editor-zone="freecell" data-zone-index="${index}">
            <span class="editor-zone-label">Cell ${index + 1}</span>
            ${
              card === null
                ? '<span class="editor-empty-mark">Drop card</span>'
                : `
                  <div class="editor-cell-card" draggable="true"
                       data-editor-draggable="true" data-drag-kind="freecell"
                       data-drag-index="${index}">
                    ${this.editorCardMarkup(card)}
                  </div>
                `
            }
          </div>
        `,
      )
      .join("");

    this.editorFoundations.innerHTML = state.foundations
      .map((cards, suit) => {
        const unknownInRow = cards.filter((card) =>
          state.unknownCards?.includes(card),
        ).length;
        return `
          <div class="editor-drop-zone editor-foundation-row ${cards.length === 13 && unknownInRow === 0 ? "is-complete" : ""}"
               data-editor-zone="foundation" data-zone-index="${suit}">
            <div class="editor-foundation-heading ${suit === 1 || suit === 2 ? "red" : ""}">
              <span class="editor-suit">${SUIT_GLYPHS[suit]}</span>
              <strong>${SUIT_NAMES[suit]}</strong>
              <span>${cards.length} / 13${unknownInRow > 0 ? ` · ${unknownInRow} unknown` : ""}</span>
            </div>
            <div class="editor-foundation-cards">
              ${Array.from({ length: 13 }, (_, rank) => {
                const card = cards.find((candidate) => candidate % 13 === rank);
                if (card === undefined) {
                  return `
                    <div class="editor-foundation-slot" aria-label="${RANK_LABELS[rank]}${SUIT_GLYPHS[suit]} not in foundation">
                      <span>${RANK_LABELS[rank]}</span>
                    </div>
                  `;
                }
                const cardIndex = cards.indexOf(card);
                return `
                  <div class="editor-foundation-card" draggable="true"
                       data-editor-draggable="true" data-drag-kind="foundation"
                       data-drag-index="${suit}" data-card-index="${cardIndex}">
                    ${this.editorCardMarkup(card)}
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        `;
      })
      .join("");

    this.validateEditor();
  }

  private editorCardMarkup(card: Card): string {
    const unknown = this.editorState?.unknownCards?.includes(card) ?? false;
    return this.cardMarkup(
      card,
      `editor-card${unknown ? " is-import-unknown" : ""}`,
      unknown
        ? '<span class="editor-unknown-badge" title="Unknown from screenshot import">?</span>'
        : "",
    );
  }

  private handleEditorClick(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0) {
      return;
    }
    if (performance.now() < this.editorDragSuppressClickUntil) {
      return;
    }
    if (!this.editorState || !(event.target instanceof Element)) {
      return;
    }

    const target = event.target;
    const columnZone = target.closest<HTMLElement>(
      '[data-editor-zone="column"]',
    );
    const cardElement = target.closest<HTMLElement>(
      "[data-editor-draggable='true']",
    );
    if (!cardElement) {
      if (columnZone) {
        this.selectEditorColumn(Number(columnZone.dataset.zoneIndex));
      }
      return;
    }
    if (!this.editorDialog.contains(cardElement)) {
      return;
    }

    if (this.editorSelectedColumn === null) {
      if (columnZone) {
        this.selectEditorColumn(Number(columnZone.dataset.zoneIndex));
      }
      return;
    }

    const source = this.editorCardSourceFromElement(cardElement);
    if (!source) {
      return;
    }
    try {
      this.editorState = moveEditorCardToColumnTop(
        this.editorState,
        source,
        this.editorSelectedColumn,
      );
      this.renderEditor();
    } catch (error) {
      this.editorStatus.dataset.tone = "invalid";
      this.editorStatus.textContent =
        error instanceof Error ? error.message : "That card cannot be placed there.";
    }
  }

  private selectEditorColumn(columnIndex: number): void {
    if (
      !Number.isInteger(columnIndex) ||
      columnIndex < 0 ||
      columnIndex >= 8 ||
      !this.editorState
    ) {
      return;
    }
    this.editorSelectedColumn = columnIndex;
    this.renderEditor();
  }

  private editorCardSourceFromElement(
    sourceElement: HTMLElement,
  ): EditorCardSource | null {
    const kind = sourceElement.dataset.dragKind as EditorZoneKind | undefined;
    const index = Number(sourceElement.dataset.dragIndex);
    if (
      (kind !== "column" && kind !== "freecell" && kind !== "foundation") ||
      !Number.isInteger(index)
    ) {
      return null;
    }
    const rawCardIndex = sourceElement.dataset.cardIndex;
    const cardIndex =
      rawCardIndex === undefined ? undefined : Number(rawCardIndex);
    if (cardIndex !== undefined && !Number.isInteger(cardIndex)) {
      return null;
    }
    return { kind, index, cardIndex };
  }

  private beginEditorDrag(event: DragEvent): void {
    const sourceElement = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-editor-draggable='true']",
    );
    if (!sourceElement || !this.editorState) {
      return;
    }
    const kind = sourceElement.dataset.dragKind as EditorZoneKind | undefined;
    const index = Number(sourceElement.dataset.dragIndex);
    if (!kind || !Number.isInteger(index)) {
      return;
    }
    const source: EditorCardSource = {
      kind,
      index,
      cardIndex: sourceElement.dataset.cardIndex === undefined
        ? undefined
        : Number(sourceElement.dataset.cardIndex),
    };
    let card: Card;
    try {
      card = cardAtEditorSource(this.editorState, source);
    } catch {
      return;
    }
    this.editorDragSource = source;
    this.editorDraggedCard = card;
    this.editorDragSuppressClickUntil = Number.POSITIVE_INFINITY;
    sourceElement.classList.add("is-dragging");
    event.dataTransfer?.setData("text/plain", cardCode(card));
    event.dataTransfer?.setData("application/x-freecell-editor-card", String(card));
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  }

  private allowEditorDrop(event: DragEvent): void {
    if (!this.editorDragSource) {
      return;
    }
    const zone = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-editor-zone]",
    );
    if (!zone) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    this.clearEditorDropPreview();
    zone.classList.add("is-drop-target");
    if (
      zone.dataset.editorZone === "column" &&
      this.editorDraggedCard !== null
    ) {
      this.showEditorInsertionPreview(
        zone,
        Number(zone.dataset.zoneIndex),
        this.editorColumnInsertionIndex(zone, event.clientY),
      );
    }
  }

  private clearEditorDropTarget(event: DragEvent): void {
    const zone = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-editor-zone]",
    );
    const related = event.relatedTarget;
    if (zone && related instanceof Node && zone.contains(related)) {
      return;
    }
    this.clearEditorDropPreview();
  }

  private completeEditorDrop(event: DragEvent): void {
    event.preventDefault();
    const zone = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-editor-zone]",
    );
    const source = this.editorDragSource;
    const preview = this.editorDialog.querySelector<HTMLElement>(
      ".editor-insertion-preview",
    );
    const insertIndex =
      zone?.dataset.editorZone === "column"
        ? this.editorColumnInsertionIndex(zone, event.clientY)
        : preview?.dataset.insertIndex === undefined
          ? undefined
          : Number(preview.dataset.insertIndex);
    this.clearEditorDropPreview();
    this.editorDragSource = null;
    this.editorDraggedCard = null;
    if (!zone || !source || !this.editorState) {
      return;
    }

    try {
      const target: EditorCardTarget = {
        kind: zone.dataset.editorZone as EditorZoneKind,
        index: Number(zone.dataset.zoneIndex),
        insertIndex,
      };
      this.editorState = moveEditorCard(this.editorState, source, target);
      this.renderEditor();
    } catch (error) {
      this.editorStatus.dataset.tone = "invalid";
      this.editorStatus.textContent =
        error instanceof Error ? error.message : "That card cannot be placed there.";
    }
  }

  private editorColumnInsertionIndex(
    zone: HTMLElement,
    clientY: number,
  ): number {
    const cards = Array.from(
      zone.querySelectorAll<HTMLElement>(":scope > .editor-card-wrap"),
    ).sort(
      (left, right) =>
        Number(left.dataset.cardIndex) - Number(right.dataset.cardIndex),
    );
    if (cards.length === 0) {
      return 0;
    }

    const firstTop = cards[0].getBoundingClientRect().top;
    const secondTop =
      cards.length > 1
        ? cards[1].getBoundingClientRect().top
        : firstTop + 22;
    const stackStep = Math.max(10, secondTop - firstTop);
    for (const [cardIndex, card] of cards.entries()) {
      if (clientY < card.getBoundingClientRect().top + stackStep / 2) {
        return cardIndex;
      }
    }
    return cards.length;
  }

  private showEditorInsertionPreview(
    zone: HTMLElement,
    columnIndex: number,
    insertIndex: number,
  ): void {
    this.clearEditorDropPreview();
    const card = this.editorDraggedCard;
    if (card === null) {
      return;
    }

    const preview = document.createElement("div");
    preview.className = "editor-insertion-preview";
    preview.dataset.insertIndex = String(insertIndex);
    preview.dataset.editorZone = "column";
    preview.dataset.zoneIndex = String(columnIndex);
    preview.style.setProperty("--preview-index", String(insertIndex));
    preview.setAttribute("aria-hidden", "true");
    preview.innerHTML = this.editorCardMarkup(card);
    zone.append(preview);

    zone
      .querySelectorAll<HTMLElement>(":scope > .editor-card-wrap")
      .forEach((cardElement) => {
        if (Number(cardElement.dataset.cardIndex) >= insertIndex) {
          cardElement.classList.add("is-preview-shifted");
        }
      });
    zone.classList.add("is-drop-target");
  }

  private clearEditorDropPreview(): void {
    this.editorDialog
      .querySelectorAll<HTMLElement>(
        ".editor-insertion-preview, .is-preview-shifted, .is-drop-target",
      )
      .forEach((element) => {
        if (element.classList.contains("editor-insertion-preview")) {
          element.remove();
        } else {
          element.classList.remove("is-preview-shifted", "is-drop-target");
        }
      });
  }

  private clearEditorDropHighlights(): void {
    this.clearEditorDropPreview();
    this.editorDialog
      .querySelectorAll<HTMLElement>(".is-dragging")
      .forEach((element) => {
        element.classList.remove("is-dragging");
      });
  }

  private validateEditor(): PositionSnapshot | null {
    const validation = validateEditorPosition(this.readEditorPosition());
    this.editorStatus.dataset.tone = validation.valid ? "valid" : "invalid";
    this.editorStatus.textContent = validation.message;
    const applyButton = this.root.querySelector<HTMLButtonElement>("#editor-apply");
    if (applyButton) {
      applyButton.disabled = !validation.valid;
    }
    return validation.snapshot ?? null;
  }

  private applyEditor(): void {
    const snapshot = this.validateEditor();
    if (!snapshot) {
      return;
    }
    this.initialState = GameState.fromSnapshot(snapshot);
    this.currentState = this.initialState.clone();
    this.clearSolution();
    this.renderBoard();
    this.updatePositionMeta();
    this.setStatus("idle", "Custom position loaded");
    this.editorDialog.close();
    this.updateControls();
  }
}

interface ModeSolveRun {
  result: ParallelSolveResult;
  supermoves: boolean;
}

function combineSolveRuns(runs: ModeSolveRun[]): ParallelSolveResult {
  if (runs.length === 0) {
    return {
      status: "cancelled",
      moves: [],
      prefixMoves: [],
      optimal: false,
      stats: {
        statesSeen: 0,
        expanded: 0,
        generated: 0,
        workers: 0,
        branches: 0,
        elapsedMs: 0,
      },
    };
  }

  const stats = {
    statesSeen: runs.reduce((total, run) => total + run.result.stats.statesSeen, 0),
    expanded: runs.reduce((total, run) => total + run.result.stats.expanded, 0),
    generated: runs.reduce((total, run) => total + run.result.stats.generated, 0),
    workers: Math.max(...runs.map((run) => run.result.stats.workers)),
    branches: runs.reduce((total, run) => total + run.result.stats.branches, 0),
    elapsedMs: runs.reduce((total, run) => total + run.result.stats.elapsedMs, 0),
  };
  const solved = runs.filter((run) => run.result.status === "solved");

  if (solved.length > 0) {
    const chosen = [...solved].sort((a, b) => {
      const aMoves = a.result.prefixMoves.length + a.result.moves.length;
      const bMoves = b.result.prefixMoves.length + b.result.moves.length;
      return aMoves - bMoves || a.result.stats.elapsedMs - b.result.stats.elapsedMs;
    })[0];
    return {
      ...chosen.result,
      stats,
      message: runs.length > 1
        ? `Compared both move modes and selected ${formatMoveModeName(chosen.supermoves)}`
        : chosen.result.message,
    };
  }

  const limited = runs.find((run) => run.result.status === "limit");
  const representative = limited ?? runs[0];
  return {
    ...representative.result,
    status: limited ? "limit" : "proved-impossible",
    moves: [],
    prefixMoves: representative.result.prefixMoves,
    stats,
    optimal: runs.every((run) => run.result.optimal),
    message: runs.length > 1
      ? limited
        ? "At least one move mode reached the search limits before proving a result."
        : "Both move modes exhausted every legal continuation without a solution."
      : representative.result.message,
  };
}

function formatMoveModeName(supermoves: boolean): string {
  return supermoves ? "supermoves" : "single-card moves";
}

function formatMoveModeSuffix(
  moveMode: "with-supermoves" | "without-supermoves" | undefined,
): string {
  if (moveMode === "with-supermoves") {
    return " (with supermoves)";
  }
  if (moveMode === "without-supermoves") {
    return " (single-card moves)";
  }
  return "";
}

function randomDealSeed(): number {
  return (Math.random() * 0xffffffff) >>> 0;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  return "unexpected error";
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function formatNumber(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}m`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return String(value);
}

function formatDuration(milliseconds: number): string {
  if (milliseconds < 1_000) {
    return `${Math.round(milliseconds)} ms`;
  }
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function toLocalRect(
  rect: CardAnimationRect,
  originX: number,
  originY: number,
): CardAnimationRect {
  return {
    left: rect.left - originX,
    top: rect.top - originY,
    width: rect.width,
    height: rect.height,
  };
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) {
    throw new Error("Clipboard access is unavailable in this browser.");
  }
}

function imageFileFromClipboard(event: ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (items) {
    for (const item of items) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) {
        continue;
      }
      const file = item.getAsFile();
      if (file) {
        return file;
      }
    }
  }
  const file = event.clipboardData?.files?.[0];
  return file && file.type.startsWith("image/") ? file : null;
}

function clipboardTextFromEvent(event: ClipboardEvent): string {
  return event.clipboardData?.getData("text/plain") ?? "";
}

async function captureDisplayFrame(stream: MediaStream): Promise<File> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;

  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        resolve();
        return;
      }
      const timeout = window.setTimeout(
        () => reject(new Error("The selected screen did not provide a video frame.")),
        12_000,
      );
      const complete = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      const fail = () => {
        window.clearTimeout(timeout);
        reject(new Error("The selected screen could not be read."));
      };
      video.addEventListener("loadeddata", complete, { once: true });
      video.addEventListener("error", fail, { once: true });
    });

    await video.play();
    await delay(150);
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error("The selected screen has no visible pixels.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Canvas image processing is not available in this browser.");
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) {
      throw new Error("The captured screen could not be encoded as an image.");
    }
    return new File([blob], `screen-capture-${Date.now()}.png`, {
      type: "image/png",
    });
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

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
