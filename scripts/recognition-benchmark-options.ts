export interface RecognitionBenchmarkCliOptions {
  filter: string | null;
  write: boolean;
}

export function parseRecognitionBenchmarkCliOptions(
  argv: readonly string[],
): RecognitionBenchmarkCliOptions {
  let filter: string | null = null;
  let write = true;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--filter") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("--filter requires an entry-id substring.");
      }
      filter = value;
      index += 1;
    } else if (argument.startsWith("--filter=")) {
      filter = argument.slice("--filter=".length);
      if (filter.length === 0) {
        throw new Error("--filter requires an entry-id substring.");
      }
    } else if (argument === "--no-write") {
      write = false;
    } else {
      throw new Error(`Unknown recognition benchmark option ${argument}.`);
    }
  }
  return { filter, write };
}
