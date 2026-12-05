import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const appSource = readFileSync(
  new URL("../src/ui/app.ts", import.meta.url),
  "utf8",
);
const imageImportSource = readFileSync(
  new URL("../src/ui/image-import.ts", import.meta.url),
  "utf8",
);

describe("image import cancellation", () => {
  it("cancels recognition when the dialog closes", () => {
    expect(appSource).toMatch(
      /imageImportDialog\.addEventListener\("close"[\s\S]*?cancelImageImport\(\)/,
    );
    expect(appSource).toMatch(
      /private cancelImageImport\(\): void \{[\s\S]*?controller\.abort\(\)[\s\S]*?this\.isImportingImage = false;[\s\S]*?this\.updateImageImportControls\(\);/,
    );
    expect(appSource).toContain(
      "private imageCaptureAbortController: AbortController | null = null;",
    );
    expect(appSource).toMatch(
      /const captureController = this\.imageCaptureAbortController;[\s\S]*?captureController\.abort\(\)/,
    );
  });

  it("keeps the cancel button usable while recognition is running", () => {
    expect(appSource).toContain(
      "// Keep Cancel available while work is in progress so the click can abort",
    );
    expect(appSource).toContain("cancelButton.disabled = false;");
    expect(appSource).toMatch(
      /addEventListener\("click", \(\) => \{\s*void this\.runAction\("Cancel image import", \(\) => \{\s*this\.cancelImageImport\(\);\s*this\.imageImportDialog\.close\("cancel"\);/,
    );
  });

  it("passes an abort signal through the local recognition worker", () => {
    expect(appSource).toContain("{ signal: controller.signal }");
    expect(imageImportSource).toContain(
      "runRecognitionWorker(file, progress, options.signal)",
    );
    expect(imageImportSource).toContain(
      'signal?.addEventListener("abort", onAbort, { once: true });',
    );
    expect(imageImportSource).toContain("worker.terminate();");
    expect(imageImportSource).toContain(
      "screenshot-recognizer.worker.ts",
    );
  });
});
