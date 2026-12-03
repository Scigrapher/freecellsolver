import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");

describe("solution playback speed options", () => {
  it("offers five-times playback alongside the existing speeds", () => {
    expect(app).toMatch(
      /<select id="playback-speed">[\s\S]*?<option value="0\.5">0\.5×<\/option>[\s\S]*?<option value="1" selected>1×<\/option>[\s\S]*?<option value="1\.75">1\.75×<\/option>[\s\S]*?<option value="3">3×<\/option>[\s\S]*?<option value="5">5×<\/option>[\s\S]*?<\/select>/,
    );
  });

  it("uses the selected numeric speed for playback timing", () => {
    expect(app).toMatch(
      /this\.speedSelect\.addEventListener\("change", \(\) => \{\s*void this\.runAction\("Change playback speed", \(\) => \{\s*this\.speed = Number\(this\.speedSelect\.value\);\s*\}\);\s*\}\);/,
    );
    expect(app).toMatch(
      /scaledPlaybackDuration\([\s\S]*?this\.speed[\s\S]*?\)/,
    );
  });
});
