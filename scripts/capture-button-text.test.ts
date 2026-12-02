import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(
  new URL("../src/ui/app.ts", import.meta.url),
  "utf8",
);

describe("image capture button", () => {
  it("labels the Screen Capture API action as a game-window capture", () => {
    expect(appSource).toContain(">Capture game window</button>");
    expect(appSource).not.toContain(">Capture screen</button>");
  });

  it("uses the game-window guidance for the button tooltip", () => {
    expect(appSource).toContain(
      'title="Select the game window to attempt to import the game"',
    );
    expect(appSource).toContain(
      '"Select the game window to attempt to import the game";',
    );
  });
});
