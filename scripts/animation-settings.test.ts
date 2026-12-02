import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("playback animation settings", () => {
  it("renders accessible range and numeric controls with one-times defaults", () => {
    expect(app).toContain('id="animation-highlight-range"');
    expect(app).toContain('id="animation-highlight-duration"');
    expect(app).toContain('id="animation-move-range"');
    expect(app).toContain('id="animation-move-duration"');
    expect(app).toContain('id="animation-pause-range"');
    expect(app).toContain('id="animation-pause-duration"');
    expect(app).toMatch(
      /id="animation-highlight-range"[\s\S]*?min="0" max="5000" step="50" value="3000"/,
    );
    expect(app).toMatch(
      /id="animation-move-range"[\s\S]*?min="50" max="5000" step="10" value="420"/,
    );
    expect(app).toMatch(
      /id="animation-pause-range"[\s\S]*?min="0" max="5000" step="10" value="130"/,
    );
    expect(app.match(/aria-label="[^"]+ at 1× speed"/g)).toHaveLength(6);
    expect(app.match(/aria-describedby="animation-(?:highlight|move|pause)-help"/g))
      .toHaveLength(6);
  });

  it("updates and restores the shared animation timing configuration", () => {
    expect(app).toMatch(
      /private bindAnimationTimingControl\([\s\S]*?rangeInput\.addEventListener\("input"[\s\S]*?this\.animationTimings\[timingKey\] = next[\s\S]*?numberInput\.addEventListener\("change", commit\)[\s\S]*?numberInput\.addEventListener\("blur", commit\)/,
    );
    expect(app).toMatch(
      /private commitAnimationTimingControl\([\s\S]*?coerceAnimationTiming\([\s\S]*?this\.animationTimings\[timingKey\] = next/,
    );
    expect(app).toMatch(
      /private restoreSettingsDefaults\(\): void \{[\s\S]*?Object\.assign\(this\.animationTimings, DEFAULT_ANIMATION_TIMINGS\)/,
    );
    expect(app).toMatch(
      /this\.settingsDialog\.addEventListener\("close"[\s\S]*?this\.commitAnimationTimingControl/,
    );
  });

  it("lays out the controls as responsive accessible fieldsets", () => {
    expect(app.match(/<fieldset class="settings-field settings-range-field">/g))
      .toHaveLength(3);
    expect(app.match(/<legend>[^<]+<\/legend>/g)).toHaveLength(3);
    expect(styles).toMatch(
      /\.settings-range-field\s*\{[^}]*grid-column:\s*1 \/ -1/,
    );
    expect(styles).toMatch(
      /\.settings-range-controls\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 92px/,
    );
    expect(styles).toMatch(
      /\.settings-field input\[aria-invalid="true"\]\s*\{[^}]*border-color:/,
    );
  });
});
