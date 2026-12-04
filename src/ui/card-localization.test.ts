import { describe, expect, it } from "vitest";
import {
  applyProfileColumnFaceEvidence,
  estimateStackStepFromAlignedRows,
  estimateStackStepFromColumnPositions,
  registerProfileColumns,
  registerTableauTop,
  robustLinearFit,
} from "./card-localization";

const prior = {
  imageWidth: 1000,
  cardWidth: 78,
  columnPitch: 104,
  baseLeft: 84,
  tableauTop: 320,
  cardHeight: 109,
  stackStep: 31,
};

describe("card layout localization", () => {
  it("rejects one bad anchor while fitting a translated column lattice", () => {
    const fit = robustLinearFit([
      { x: 0, y: 103 },
      { x: 1, y: 206 },
      { x: 2, y: 309 },
      { x: 3, y: 760 },
      { x: 4, y: 516 },
      { x: 5, y: 619 },
    ]);

    expect(fit).not.toBeNull();
    expect(fit?.slope).toBeCloseTo(103.24, 1);
    expect(fit?.intercept).toBeCloseTo(103.1, 0);
    expect(fit?.inliers).toBe(5);
  });

  it("registers observed columns to the profile with a small window offset", () => {
    const observed = [0, 2, 3, 5, 6, 7].map((slot) => ({
      slot,
      left: 96 + slot * 105,
      width: 81,
      weight: 20,
      confidence: 0.9,
    }));

    const registered = registerProfileColumns(prior, observed);

    expect(registered.usedPrior).toBe(false);
    expect(registered.slope).toBeCloseTo(105, 1);
    expect(registered.intercept).toBeCloseTo(96, 1);
    expect(registered.columns[0].left).toBeCloseTo(96, 1);
    expect(registered.columns[7].left).toBeCloseTo(96 + 7 * 105, 1);
    expect(registered.columns.map((column) => column.score > 0)).toEqual([
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);
  });

  it("promotes short columns only when face evidence confirms a card", () => {
    const columns = Array.from({ length: 8 }, (_, slot) => ({
      left: 84 + slot * 104,
      right: 84 + slot * 104 + 78,
      width: 78,
      score: slot === 1 || slot === 4 ? 0 : 1,
    }));

    const recovered = applyProfileColumnFaceEvidence(
      columns,
      [0, 0.72, 0, 0, 0.12, 0, 0, 0],
      0.35,
    );

    expect(recovered.map((column) => column.score > 0)).toEqual([
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(recovered[1].left).toBe(columns[1].left);
    expect(recovered[1].width).toBe(columns[1].width);
  });

  it("keeps the profile lattice when only one column anchor is visible", () => {
    const registered = registerProfileColumns(prior, [
      {
        slot: 4,
        left: 500,
        width: 18,
        weight: 5,
        confidence: 0.5,
      },
    ]);

    expect(registered.usedPrior).toBe(true);
    expect(registered.slope).toBe(prior.columnPitch);
    expect(registered.intercept).toBe(prior.baseLeft);
  });

  it("recovers the fundamental stack interval from repeated per-column gaps", () => {
    const positions = [
      [410, 450, 490, 530, 570, 610],
      [412, 452, 492, 532, 572],
      [409, 449, 489, 529, 569, 609, 649],
    ];

    const fit = estimateStackStepFromColumnPositions(positions, 78, 31);

    expect(fit.usedPrior).toBe(false);
    expect(fit.step).toBeCloseTo(40, 0);
    expect(fit.evidenceCount).toBeGreaterThanOrEqual(12);
  });

  it("falls back to the profile stack interval without repeated evidence", () => {
    const fit = estimateStackStepFromColumnPositions(
      [[410, 1540], [412, 1560]],
      78,
      31,
    );

    expect(fit.usedPrior).toBe(true);
    expect(fit.step).toBe(31);
  });

  it("uses the registered card top to recover a missed-row stack interval", () => {
    const fit = estimateStackStepFromAlignedRows(
      [
        [325, 358, 388, 423, 508, 549, 582],
        [325, 356, 386, 416, 446, 476, 506],
        [325, 357, 387, 417, 507, 537],
      ],
      [325, 325, 325],
      78,
      31,
    );

    expect(fit.step).toBeCloseTo(31.06, 1);
    expect(fit.evidenceCount).toBeGreaterThanOrEqual(14);
    expect(fit.usedPrior).toBe(false);
  });

  it("registers a shared tableau top near the profile prior", () => {
    const fit = registerTableauTop(
      [327, 326, 328, null, 327, 326, 328, 327],
      304,
      78,
      109,
    );

    expect(fit.usedPrior).toBe(false);
    expect(fit.top).toBeCloseTo(322.71, 1);
    expect(fit.supportingColumns).toBe(7);
  });

  it("ignores top-cell rank blocks far above the profile tableau top", () => {
    const fit = registerTableauTop(
      [205, 205, 205, 205, 327, 326, 326],
      320,
      78,
      109,
    );

    expect(fit.top).toBeCloseTo(321.71, 1);
    expect(fit.supportingColumns).toBe(3);
  });
});
