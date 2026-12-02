import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as ort from "onnxruntime-web";
import {
  CARD_MODEL_RANK_LABELS,
  CARD_MODEL_SUIT_LABELS,
  candidateTopK,
} from "../src/recognition/card-model-geometry";
import {
  CARD_CLASSIFIER_MODEL_MAX_BYTES,
  CARD_CLASSIFIER_MODEL_VERSION,
  constrainSuitScoresToColor,
  fuseCandidateScores,
} from "../src/recognition/card-model-scoring";

const root = join(import.meta.dirname, "..");

async function modelBytes(): Promise<Uint8Array> {
  return new Uint8Array(
    await readFile(
      join(
        root,
        "public",
        "models",
        `${CARD_CLASSIFIER_MODEL_VERSION}.onnx`,
      ),
    ),
  );
}

describe("local ONNX card classifier assets", () => {
  it("pins the official onnxruntime-web release with a registry integrity", async () => {
    const packageJson = JSON.parse(
      await readFile(join(root, "package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
    };
    const packageLock = JSON.parse(
      await readFile(join(root, "package-lock.json"), "utf8"),
    ) as {
      packages: Record<
        string,
        { version?: string; resolved?: string; integrity?: string }
      >;
    };
    expect(packageJson.dependencies["onnxruntime-web"]).toBe("1.31.1");
    const locked = packageLock.packages["node_modules/onnxruntime-web"];
    expect(locked.version).toBe("1.31.1");
    expect(locked.resolved).toBe(
      "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz",
    );
    expect(locked.integrity).toMatch(/^sha512-/);
  });

  it("keeps all model assets below 10 MB and verifies the model checksum", async () => {
    const modelDirectory = join(root, "public", "models");
    let totalBytes = 0;
    for (const file of await readdir(modelDirectory)) {
      const metadata = await stat(join(modelDirectory, file));
      totalBytes += metadata.size;
    }
    expect(totalBytes).toBeLessThan(CARD_CLASSIFIER_MODEL_MAX_BYTES);

    const manifest = JSON.parse(
      await readFile(
        join(
          modelDirectory,
          `${CARD_CLASSIFIER_MODEL_VERSION}.json`,
        ),
        "utf8",
      ),
    ) as {
      version: string;
      bytes: number;
      sha256: string;
      outputs: {
        rank: { labels: string[] };
        suit: { labels: string[] };
      };
    };
    const bytes = await modelBytes();
    expect(manifest.version).toBe(CARD_CLASSIFIER_MODEL_VERSION);
    expect(manifest.bytes).toBe(bytes.byteLength);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      manifest.sha256,
    );
    expect(manifest.outputs.rank.labels).toEqual(CARD_MODEL_RANK_LABELS);
    expect(manifest.outputs.suit.labels).toEqual(CARD_MODEL_SUIT_LABELS);
  });

  it("loads the shipped ONNX model and returns both score heads", async () => {
    const session = await ort.InferenceSession.create(await modelBytes(), {
      executionProviders: ["wasm"],
    });
    expect(session.inputNames).toEqual(["card_corners"]);
    expect(session.outputNames).toEqual([
      "rank_scores",
      "suit_scores",
    ]);
    const input = new Float32Array(3 * 24 * 24);
    const outputs = await session.run({
      card_corners: new ort.Tensor("float32", input, [1, 3, 24, 24]),
    });
    const rank = outputs.rank_scores.data as Float32Array;
    const suit = outputs.suit_scores.data as Float32Array;
    expect(rank).toHaveLength(CARD_MODEL_RANK_LABELS.length);
    expect(suit).toHaveLength(CARD_MODEL_SUIT_LABELS.length);
    expect(Array.from(rank).reduce((sum, value) => sum + value, 0)).toBeCloseTo(
      1,
      4,
    );
    expect(Array.from(suit).reduce((sum, value) => sum + value, 0)).toBeCloseTo(
      1,
      4,
    );
  });

  it("tries WebGPU before the WASM fallback and waits for offline control", async () => {
    const source = await readFile(
      join(root, "src", "ui", "card-classifier-model.ts"),
      "utf8",
    );
    expect(source).toContain(
      'const attempts: CardClassifierExecutionProvider[] = ["webgpu", "wasm"]',
    );
    expect(source).toContain("await waitForOfflineShell()");
    expect(source).toContain("ort.env.wasm.wasmPaths");
    expect(source).toContain("loadedClassifierPromise = Promise.resolve(null)");
  });

  it("returns full top-k candidates rather than only the argmax", () => {
    const candidates = candidateTopK(
      [0.1, 0.6, 0.2, 0.05, 0.05],
      ["A", "B", "C", "D", "E"] as const,
      3,
    );
    expect(candidates).toEqual([
      { label: "B", index: 1, score: 0.6 },
      { label: "C", index: 2, score: 0.2 },
      { label: "A", index: 0, score: 0.1 },
    ]);
  });

  it("preserves the observed red/black suit constraint", () => {
    const red = constrainSuitScoresToColor([0.8, 0.05, 0.1, 0.05], "red");
    expect(red[0]).toBe(0);
    expect(red[3]).toBe(0);
    expect(red[1] + red[2]).toBeCloseTo(1);
    expect(red[2]).toBeGreaterThan(red[1]);

    const black = constrainSuitScoresToColor([0.2, 0.3, 0.4, 0.1], "black");
    expect(black[1]).toBe(0);
    expect(black[2]).toBe(0);
    expect(black[0] + black[3]).toBeCloseTo(1);
    expect(black[0]).toBeGreaterThan(black[3]);
  });

  it("keeps template scores unchanged when the model is unavailable", () => {
    const template = [0.2, 0.8, 0.1];
    expect(fuseCandidateScores(template, undefined, 0.65, 3)).toEqual(
      template,
    );
    const fused = fuseCandidateScores(template, [0.1, 0.3, 0.6], 0.5, 3);
    expect(fused[0]).toBeCloseTo(0.15);
    expect(fused[1]).toBeCloseTo(0.55);
    expect(fused[2]).toBeCloseTo(0.35);
  });
});
