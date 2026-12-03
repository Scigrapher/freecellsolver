export type UiAction = () => unknown;

export interface ActionBoundaryOptions {
  recover(error: unknown, context: string): void | Promise<void>;
  report?(error: unknown, context: string): void;
}

const defaultReport = (error: unknown, context: string): void => {
  console.error(`[FreeCell] ${context} failed`, error);
};

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

/**
 * Keeps failures in UI actions from escaping event handlers while ensuring
 * transient application state is restored. Concurrent failures share one
 * recovery pass so recovery cannot race itself or run twice for one burst.
 */
export class ActionBoundary {
  private readonly recover: ActionBoundaryOptions["recover"];
  private readonly report: NonNullable<ActionBoundaryOptions["report"]>;
  private recovery: Promise<void> | null = null;

  constructor(options: ActionBoundaryOptions) {
    this.recover = options.recover;
    this.report = options.report ?? defaultReport;
  }

  run(context: string, action: UiAction): Promise<void> {
    let result: unknown;
    try {
      result = action();
    } catch (error) {
      return this.fail(context, error);
    }

    if (!isPromiseLike(result)) {
      return Promise.resolve();
    }

    return Promise.resolve(result).then(
      () => undefined,
      (error: unknown) => this.fail(context, error),
    );
  }

  private fail(context: string, error: unknown): Promise<void> {
    this.reportSafely(error, context);
    if (this.recovery) {
      return this.recovery;
    }

    const recovery = Promise.resolve()
      .then(() => this.recover(error, context))
      .catch((recoveryError: unknown) => {
        this.reportSafely(recoveryError, `${context} recovery`);
      })
      .finally(() => {
        this.recovery = null;
      });
    this.recovery = recovery;
    return recovery;
  }

  private reportSafely(error: unknown, context: string): void {
    try {
      this.report(error, context);
    } catch (reportError) {
      console.error(`[FreeCell] Could not report "${context}" failure`, reportError);
    }
  }
}
