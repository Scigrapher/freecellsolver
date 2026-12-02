import { GameState } from "../solver/state";
import type { TimelineStep } from "./timeline";

export interface PlaybackPauseSnapshot {
  completedStepIndex: number;
  highlightedStep: number | null;
  stepCount: number;
}

export interface PausedPlaybackState {
  stepIndex: number;
  currentState: GameState;
}

/**
 * The playback loop highlights the next move before moving it. If playback is
 * paused during that preview, the visual already uses the destination state,
 * so the committed step index must be advanced to match it.
 */
export function resolvePausedPlaybackStep({
  completedStepIndex,
  highlightedStep,
  stepCount,
}: PlaybackPauseSnapshot): number {
  const requestedStep = highlightedStep ?? completedStepIndex;
  return Math.max(0, Math.min(stepCount, Math.trunc(requestedStep)));
}

export function playbackStateAtStep(
  initialState: GameState,
  steps: readonly TimelineStep[],
  stepIndex: number,
): GameState {
  const clamped = Math.max(0, Math.min(steps.length, Math.trunc(stepIndex)));
  if (clamped === 0) {
    return initialState.clone();
  }
  return GameState.fromSnapshot(
    steps[clamped - 1].after,
    initialState.hashBits,
  );
}

export function resolvePausedPlaybackState(
  initialState: GameState,
  steps: readonly TimelineStep[],
  completedStepIndex: number,
  highlightedStep: number | null,
): PausedPlaybackState {
  const stepIndex = resolvePausedPlaybackStep({
    completedStepIndex,
    highlightedStep,
    stepCount: steps.length,
  });
  return {
    stepIndex,
    currentState: playbackStateAtStep(initialState, steps, stepIndex),
  };
}
