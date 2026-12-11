import assert from "node:assert/strict";
import { test } from "node:test";
import { labellingCost, renderCost } from "../src/labelling.js";
import type { LabelRecord } from "../src/labelling.js";

const at = (minutes: number): LabelRecord => ({ mint: "M".repeat(40), verdict: "rug", verifier: "cb", labelledAt: new Date(Date.UTC(2026, 10, 19, 15, 0) + minutes * 60_000).toISOString(), notes: "checked", evidence: [] });

test("a night between two labels is a break, not a slow decision", () => {
  const cost = labellingCost([at(0), at(2), at(3), at(600)]);
  assert.equal(cost.excludedBreaks, 1, "the 597-minute gap is excluded");
  assert.equal(cost.intervals, 2);
  assert.equal(cost.medianSeconds, 90);
});

test("fewer than two decisions is not measurable", () => {
  const cost = labellingCost([at(0)]);
  assert.equal(cost.medianSeconds, null);
  assert.match(renderCost(cost, 1), /not measurable yet/);
});

test("the estimate extrapolates to the target at the median", () => {
  const cost = labellingCost([at(0), at(1), at(2), at(3)]);
  const text = renderCost(cost, 4, 200);
  assert.match(text, /remaining   196 labels, about 3\.3h at the median/);
});

test("unsorted input is sorted by decision time", () => {
  const cost = labellingCost([at(3), at(0), at(1), at(2)]);
  assert.equal(cost.medianSeconds, 60);
});

