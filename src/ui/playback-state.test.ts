import { describe, expect, it } from "vitest";
import { applyMove, generateLegalMoves, type Move } from "../solver/moves";
import { GameState } from "../solver/state";
import {
  playbackDestinationStateAtStep,
  playbackStateAtStep,
  resolvePausedPlaybackState,
  resolvePausedPlaybackStep,
} from "./playback-state";
import { buildTimeline } from "./timeline";

function sampleTimeline(stepCount = 3): {
  initialState: GameState;
  steps: ReturnType<typeof buildTimeline>;
} {
  const initialState = GameState.fromMicrosoftDeal(1);
  const cursor = initialState.clone();
  const moves: Move[] = [];

  for (let index = 0; index < stepCount; index += 1) {
    const move = generateLegalMoves(cursor, { supermoves: true })[0];
    expect(move).toBeDefined();
    moves.push(move);
    applyMove(cursor, move);
  }

  return {
    initialState,
    steps: buildTimeline(initialState, moves),
  };
}

describe("playback pause state", () => {
  it("commits the previewed move when pausing during its highlight", () => {
    const { initialState, steps } = sampleTimeline();

    // The second move has completed; playback is previewing the third.
    const paused = resolvePausedPlaybackState(
      initialState,
      steps,
      2,
      3,
    );

    expect(paused.stepIndex).toBe(3);
    expect(paused.currentState.hash).toBe(
      GameState.fromSnapshot(steps[2].after, initialState.hashBits).hash,
    );
  });

  it("resumes from the move after the preview instead of replaying it", () => {
    const { initialState, steps } = sampleTimeline(4);
    const paused = resolvePausedPlaybackState(
      initialState,
      steps,
      2,
      3,
    );
    const resumedState = paused.currentState.clone();

    applyMove(resumedState, steps[paused.stepIndex].move);

    expect(resumedState.hash).toBe(
      GameState.fromSnapshot(steps[3].after, initialState.hashBits).hash,
    );
  });

  it("keeps movement and inter-move pauses on the completed move", () => {
    const { initialState, steps } = sampleTimeline();

    // Both the active movement and pause-after-move phases have step 3
    // selected while the board state is already at step 3's destination.
    for (const completedStepIndex of [3]) {
      const paused = resolvePausedPlaybackState(
        initialState,
        steps,
        completedStepIndex,
        completedStepIndex,
      );
      expect(paused.stepIndex).toBe(completedStepIndex);
      expect(paused.currentState.hash).toBe(
        GameState.fromSnapshot(
          steps[completedStepIndex - 1].after,
          initialState.hashBits,
        ).hash,
      );
    }
  });

  it("falls back to the completed step when no move is highlighted", () => {
    expect(
      resolvePausedPlaybackStep({
        completedStepIndex: 2,
        highlightedStep: null,
        stepCount: 4,
      }),
    ).toBe(2);
  });

  it("clamps invalid pause targets to the timeline", () => {
    expect(
      resolvePausedPlaybackStep({
        completedStepIndex: 2,
        highlightedStep: -1,
        stepCount: 4,
      }),
    ).toBe(0);
    expect(
      resolvePausedPlaybackStep({
        completedStepIndex: 2,
        highlightedStep: 99,
        stepCount: 4,
      }),
    ).toBe(4);
  });

  it("builds every paused state from an immutable timeline snapshot", () => {
    const { initialState, steps } = sampleTimeline();

    expect(playbackStateAtStep(initialState, steps, 0).hash).toBe(
      initialState.hash,
    );
    for (let stepIndex = 1; stepIndex <= steps.length; stepIndex += 1) {
      expect(playbackStateAtStep(initialState, steps, stepIndex).hash).toBe(
        GameState.fromSnapshot(
          steps[stepIndex - 1].after,
          initialState.hashBits,
        ).hash,
      );
    }
  });

  it("derives destination moves from the timeline instead of preview DOM state", () => {
    const { initialState, steps } = sampleTimeline(3);

    const destination = playbackDestinationStateAtStep(
      initialState,
      steps,
      1,
    );

    expect(destination.hash).toBe(
      GameState.fromSnapshot(steps[1].after, initialState.hashBits).hash,
    );
  });

  it("continues canonically after a resize previews the highlighted move", () => {
    const { initialState, steps } = sampleTimeline(4);

    // During playback, resizing rebuilds the board from the highlight's
    // destination snapshot while the next move's source remains the completed
    // step. The following move must still be reconstructed from that source.
    const resizedPreview = playbackStateAtStep(initialState, steps, 2);
    const previewedDestination = playbackDestinationStateAtStep(
      initialState,
      steps,
      1,
    );
    expect(previewedDestination.hash).toBe(
      GameState.fromSnapshot(steps[1].after, initialState.hashBits).hash,
    );
    expect(previewedDestination.hash).toBe(resizedPreview.hash);

    const canonicalContinuation = playbackDestinationStateAtStep(
      initialState,
      steps,
      2,
    );
    expect(canonicalContinuation.hash).toBe(
      GameState.fromSnapshot(steps[2].after, initialState.hashBits).hash,
    );
  });
});
