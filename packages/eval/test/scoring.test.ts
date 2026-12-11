import assert from "node:assert/strict";
import { test } from "node:test";
import { alwaysRug, confusionCounts, countsBySource } from "../src/scoring.js";

test("confusion counts the four cells and derives precision and recall", () => {
  const result = confusionCounts([
    { label: "rug", predicted: "rug" },
    { label: "rug", predicted: "survivor" },
    { label: "survivor", predicted: "rug" },
    { label: "survivor", predicted: "survivor" },
  ]);
  assert.deepEqual({ tp: result.truePositives, fp: result.falsePositives, fn: result.falseNegatives, tn: result.trueNegatives }, { tp: 1, fp: 1, fn: 1, tn: 1 });
  assert.equal(result.precision, 0.5);
  assert.equal(result.recall, 0.5);
  // an unexpected verdict is refused rather than counted as a true negative
  for (const unknown of ["unclear", "RUG", "", null, undefined, 1, true]) {
    assert.throws(
      () => confusionCounts([{ label: unknown, predicted: "rug" }] as unknown as never),
      /label must be rug or survivor/,
    );
    assert.throws(
      () => confusionCounts([{ label: "rug", predicted: unknown }] as unknown as never),
      /predicted must be rug or survivor/,
    );
  }
});

test("an empty class reports null instead of a fake zero", () => {
  const result = confusionCounts([{ label: "survivor", predicted: "survivor" }]);
  assert.equal(result.precision, null);
  assert.equal(result.recall, null);
});

test("the same trivial detector has different precision per source, which is the point", () => {
  const records = [
    { source: "promoted", label: "rug" as const, predicted: "rug" as const },
    { source: "promoted", label: "survivor" as const, predicted: "rug" as const },
    { source: "uniform", label: "rug" as const, predicted: "rug" as const },
    { source: "uniform", label: "rug" as const, predicted: "rug" as const },
  ];
  const perSource = countsBySource(records);
  assert.equal(perSource[0]?.source, "promoted");
  assert.equal(perSource[0]?.confusion.precision, 0.5);
  assert.equal(perSource[1]?.confusion.precision, 1);
});

test("alwaysRug predicts rug for every record", () => {
  assert.deepEqual(alwaysRug([{ label: "survivor" }]), [{ label: "survivor", predicted: "rug" }]);
});
