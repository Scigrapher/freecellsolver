import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlaybackWait } from "./playback-wait";

describe("playback waits", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves true after the requested duration", async () => {
    vi.useFakeTimers();
    const wait = createPlaybackWait(1_000);
    const result = wait.promise;

    await vi.advanceTimersByTimeAsync(999);
    expect(await Promise.race([result, Promise.resolve("pending")])).toBe(
      "pending",
    );

    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(true);
  });

  it("resolves false immediately when cancelled", async () => {
    vi.useFakeTimers();
    const wait = createPlaybackWait(3_000);

    wait.cancel();

    await expect(wait.promise).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores repeated cancellation", async () => {
    vi.useFakeTimers();
    const wait = createPlaybackWait(3_000);

    wait.cancel();
    wait.cancel();

    await expect(wait.promise).resolves.toBe(false);
  });
});
