import { describe, expect, it } from "vitest";
import {
  RecognitionDiagnosticsCollector,
  normalizeDiagnosticRect,
  projectDiagnosticRect,
} from "./recognition-diagnostics";

describe("recognition diagnostics", () => {
  it("stores image metadata, geometry, crops, and predictions", () => {
    const diagnostics = new RecognitionDiagnosticsCollector();
    diagnostics.setImage({
      width: 2000,
      height: 1200,
      analysisWidth: 1000,
      analysisHeight: 600,
    });
    diagnostics.setSourceProfile({
      id: "generic",
      confidence: 0.5,
      method: "fallback",
      reason: "test",
    });
    diagnostics.addGeometry({
      id: "tableau",
      kind: "tableau-lattice",
      rects: [{ x: -1, y: 2, width: 0, height: 10 }],
    });
    diagnostics.addAnchor({
      id: "anchor",
      kind: "column-center",
      rect: { x: 5, y: 6, width: 2, height: 2 },
      confidence: 1.2,
      method: "test",
      notes: ["registered"],
    });
    diagnostics.addCrop({
      id: "crop",
      kind: "tableau-rank",
      rect: { x: 10, y: 20, width: 30, height: 40 },
      column: 0,
      row: 1,
      prediction: {
        card: "AS",
        rank: "A",
        suit: "S",
        confidence: 1.5,
        rankScores: [0.9],
        decision: {
          status: "accepted",
          reason: "selected by the global constrained decoder",
          confidence: 0.8,
          margin: 0.2,
        },
        candidates: [
          {
            card: "AS",
            score: 0.8,
            status: "accepted",
            reason: "selected",
          },
          {
            card: "AH",
            score: 0.4,
            status: "rejected",
            reason: "already selected for tableau-0-1",
          },
        ],
      },
    });

    const snapshot = diagnostics.snapshot();
    expect(snapshot.image?.width).toBe(2000);
    expect(snapshot.sourceProfile?.id).toBe("generic");
    expect(snapshot.geometry[0].rects[0]).toEqual({
      x: 0,
      y: 2,
      width: 1,
      height: 10,
    });
    expect(snapshot.anchors[0].confidence).toBe(1);
    expect(snapshot.anchors[0].notes).toEqual(["registered"]);
    expect(snapshot.crops[0].prediction?.confidence).toBe(1);
    expect(snapshot.crops[0].prediction?.rankScores).toEqual([0.9]);
    expect(snapshot.crops[0].prediction?.decision).toEqual({
      status: "accepted",
      reason: "selected by the global constrained decoder",
      confidence: 0.8,
      margin: 0.2,
    });
    expect(snapshot.crops[0].prediction?.candidates?.[1]).toEqual({
      card: "AH",
      score: 0.4,
      status: "rejected",
      reason: "already selected for tableau-0-1",
    });
  });

  it("normalizes and projects crop rectangles for an overlay", () => {
    const rect = normalizeDiagnosticRect({
      x: -10,
      y: 25,
      width: 0,
      height: 50,
    });
    expect(rect).toEqual({ x: 0, y: 25, width: 1, height: 50 });
    expect(
      projectDiagnosticRect(
        { x: 100, y: 50, width: 20, height: 10 },
        { width: 200, height: 100 },
        { width: 400, height: 300 },
      ),
    ).toEqual({ x: 200, y: 150, width: 40, height: 30 });
  });
});
