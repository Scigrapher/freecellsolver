import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = styles.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Missing CSS rule for ${selector}`);
  }
  return match[1];
}

describe("play/pause button appearance", () => {
  it("uses the same icon colors and hover treatment as the other playback buttons", () => {
    const iconButton = ruleFor(".icon-button");
    const iconButtonHover = ruleFor(".icon-button:hover:not(:disabled)");
    const playToggle = ruleFor(".play-toggle");

    expect(iconButton).toContain("color: var(--green)");
    expect(iconButtonHover).toContain("background: #fffdf7");
    expect(iconButtonHover).toContain("transform: translateY(-1px)");
    expect(playToggle).not.toMatch(/(?:^|\s)(?:background|color)\s*:/);
  });

  it("keeps play/pause icons visible with pointer hover, keyboard focus, and disabled states", () => {
    expect(styles).toMatch(
      /button:focus-visible,[\s\S]*?outline: 3px solid rgba\(217, 173, 97, 0\.72\);/,
    );
    expect(ruleFor(".icon-button:disabled")).toContain("opacity: 0.35");
    expect(ruleFor(".icon-button:disabled")).toContain("cursor: not-allowed");
    expect(styles).not.toMatch(
      /\.play-toggle:hover:not\(:disabled\)\s*\{[^}]*(?:background|color)\s*:/,
    );
  });

  it("updates the visible icon and accessible title for play and pause states", () => {
    expect(app).toContain(
      '<button class="icon-button play-toggle" id="play-toggle" type="button" title="Play">',
    );
    expect(app).toMatch(
      /this\.playButton\.textContent = this\.isPlaying \? "[^"]+" : "[^"]+";/,
    );
    expect(app).toContain(
      'this.playButton.title = this.isPlaying ? "Pause" : "Play";',
    );
    expect(app).toContain("this.playButton.disabled = !playingControls;");
  });
});
