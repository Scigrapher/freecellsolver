import { describe, expect, it } from "vitest";
import { parseRecognitionBenchmarkCliOptions } from "./recognition-benchmark-options";

describe("recognition benchmark CLI options", () => {
  it("keeps the default full-corpus write behaviour", () => {
    expect(parseRecognitionBenchmarkCliOptions([])).toEqual({
      filter: null,
      write: true,
    });
  });

  it("accepts a filter substring in both flag forms", () => {
    expect(
      parseRecognitionBenchmarkCliOptions(["--filter", "microsoft-desktop"]),
    ).toEqual({ filter: "microsoft-desktop", write: true });
    expect(
      parseRecognitionBenchmarkCliOptions(["--filter=midgame"]),
    ).toEqual({ filter: "midgame", write: true });
  });

  it("disables coverage writes with --no-write", () => {
    expect(
      parseRecognitionBenchmarkCliOptions([
        "--filter",
        "microsoft-desktop",
        "--no-write",
      ]),
    ).toEqual({ filter: "microsoft-desktop", write: false });
  });

  it("rejects missing filter values and unknown options", () => {
    expect(() => parseRecognitionBenchmarkCliOptions(["--filter"])).toThrow(
      "--filter requires an entry-id substring.",
    );
    expect(() =>
      parseRecognitionBenchmarkCliOptions(["--filter", "--no-write"]),
    ).toThrow("--filter requires an entry-id substring.");
    expect(() => parseRecognitionBenchmarkCliOptions(["--bogus"])).toThrow(
      "Unknown recognition benchmark option --bogus.",
    );
  });
});
