export interface PlaybackWait {
  readonly promise: Promise<boolean>;
  cancel(): void;
}

/**
 * A playback delay that can be cancelled without waiting for its full
 * duration. Cancellation resolves the promise with false so callers can
 * abandon the current playback action immediately.
 */
export function createPlaybackWait(milliseconds: number): PlaybackWait {
  const duration = Number.isFinite(milliseconds)
    ? Math.max(0, milliseconds)
    : 0;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let completed = false;
  let resolvePromise!: (completed: boolean) => void;

  const promise = new Promise<boolean>((resolve) => {
    resolvePromise = resolve;
    timeout = setTimeout(() => finish(true), duration);
  });

  const finish = (result: boolean): void => {
    if (completed) {
      return;
    }
    completed = true;
    if (timeout !== null) {
      clearTimeout(timeout);
      timeout = null;
    }
    resolvePromise(result);
  };

  return {
    promise,
    cancel: () => finish(false),
  };
}
