import assert from "node:assert/strict";
import { test } from "node:test";
import { EVIDENCE_THRESHOLD, describe, resolve, validateLabel, type LabelRecord } from "../src/labels.js";

const ADDRESS = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const NOW = 1_700_000_000;

function label(overrides: Partial<LabelRecord> = {}): LabelRecord {
  return {
    address: ADDRESS,
    label: "Exchange hot wallet",
    kind: "exchange",
    source: "manual-review",
    confidence: 0.8,
    observedAt: NOW - 1_000,
    ...overrides,
  };
}

test("a complete label validates", () => {
  assert.deepEqual(validateLabel(label(), NOW), []);
});

test("a label without a source is not a label", () => {
  assert.equal(validateLabel(label({ source: " " }))[0]?.code, "empty-source");
});

test("high confidence without evidence is refused", () => {
  assert.equal(EVIDENCE_THRESHOLD, 0.9);
  assert.ok(validateLabel(label({ confidence: 0.95 })).some((e) => e.code === "high-confidence-without-evidence"));
  assert.deepEqual(validateLabel(label({ confidence: 0.95, evidence: "https://example.com/proof" })), []);
});

test("bad addresses, empty labels and impossible confidences are named", () => {
  assert.equal(validateLabel(label({ address: "nope" }))[0]?.code, "invalid-address");
  assert.equal(validateLabel(label({ label: "" }))[0]?.code, "empty-label");
  assert.equal(validateLabel(label({ confidence: 1.5 }))[0]?.code, "confidence-out-of-range");
  assert.equal(validateLabel(label({ observedAt: NOW + 3_600 }), NOW)[0]?.code, "future-observation");
});

test("resolution prefers confidence, then recency", () => {
  const strong = label({ label: "Fund", confidence: 0.9, evidence: "sig", observedAt: NOW - 5_000 });
  const recent = label({ label: "Bot", confidence: 0.6, observedAt: NOW - 10 });
  assert.equal(resolve([recent, strong], ADDRESS, NOW).best?.label, "Fund");

  const sameConfidenceOld = label({ label: "Old", confidence: 0.7, observedAt: NOW - 9_000 });
  const sameConfidenceNew = label({ label: "New", confidence: 0.7, observedAt: NOW - 10 });
  assert.equal(resolve([sameConfidenceOld, sameConfidenceNew], ADDRESS, NOW).best?.label, "New");
});

test("an address with no labels resolves to unlabelled", () => {
  const resolution = resolve([label()], "So11111111111111111111111111111111111111112", NOW);
  assert.equal(resolution.best, null);
  assert.equal(describe(resolution), "unlabelled");
});

test("conflicting labels within a confidence band are surfaced", () => {
  const a = label({ label: "Team", confidence: 0.8 });
  const b = label({ label: "Bot distributor", confidence: 0.75, source: "clusterer" });
  const resolution = resolve([a, b], ADDRESS, NOW);
  assert.equal(resolution.best?.label, "Team");
  assert.equal(resolution.conflicts.length, 1);
  assert.match(describe(resolution), /conflicting/);
});

/** The conflicts found between two labels of these confidences, the same for both input orders. */
function conflictsBetween(strong: number, weak: number, rival: Partial<LabelRecord> = {}): string[] {
  const a = label({ label: "Team", confidence: strong, evidence: "tx:1" });
  const b = label({ label: "Bot distributor", confidence: weak, source: "clusterer", evidence: "tx:2", ...rival });
  const forward = resolve([a, b], ADDRESS, NOW);
  assert.equal(forward.best, a);
  assert.deepEqual(resolve([b, a], ADDRESS, NOW), forward);
  return forward.conflicts.map((record) => record.label);
}

test("labels exactly 0.2 apart conflict at every tenth", () => {
  const pairs: Array<[number, number]> = [
    [0.3, 0.1], [0.4, 0.2], [0.5, 0.3], [0.6, 0.4], [0.7, 0.5], [0.8, 0.6], [0.9, 0.7], [1, 0.8],
  ];
  // The rounding this guards against: a plain comparison puts these two pairs outside the band.
  assert.deepEqual(pairs.filter(([strong, weak]) => strong - weak > 0.2), [[0.8, 0.6], [0.9, 0.7]]);
  for (const [strong, weak] of pairs) {
    assert.deepEqual(conflictsBetween(strong, weak), ["Bot distributor"], strong + " against " + weak);
  }
});

test("labels more than 0.2 apart do not conflict, even by a ten-billionth", () => {
  const pairs: Array<[number, number]> = [
    [0.8, 0.59], [0.9, 0.69], [0.3, 0.09], [1, 0.79], [0.8, 0.599999], [0.9, 0.699999], [0.8, 0.5999999999],
  ];
  for (const [strong, weak] of pairs) {
    assert.deepEqual(conflictsBetween(strong, weak), [], strong + " against " + weak);
  }
});

test("the conflict band agrees with whole-percent arithmetic for every pair", () => {
  const wrong: string[] = [];
  for (let strong = 1; strong <= 100; strong += 1) {
    for (let weak = 0; weak < strong; weak += 1) {
      const found = conflictsBetween(strong / 100, weak / 100).length === 1;
      if (found !== (strong - weak <= 20)) wrong.push(strong + "% against " + weak + "%");
    }
  }
  assert.deepEqual(wrong, []);
});

test("at the edge of the band, other kinds and equal text still do not conflict", () => {
  assert.deepEqual(conflictsBetween(0.8, 0.6, { kind: "behavior" }), []);
  assert.deepEqual(conflictsBetween(0.8, 0.6, { label: "Team" }), []);
});

test("a clear winner produces no conflict", () => {
  const a = label({ label: "Exchange", confidence: 0.95, evidence: "sig" });
  const b = label({ label: "Bot", confidence: 0.2 });
  assert.equal(resolve([a, b], ADDRESS, NOW).conflicts.length, 0);
});

test("stale labels are flagged rather than silently trusted", () => {
  const old = label({ observedAt: NOW - 40 * 86_400, confidence: 0.5 });
  const resolution = resolve([old], ADDRESS, NOW);
  assert.equal(resolution.stale, true);
  assert.match(describe(resolution), /stale/);
});

test("the description carries provenance and confidence", () => {
  const resolution = resolve([label({ confidence: 0.84 })], ADDRESS, NOW);
  assert.equal(describe(resolution), "Exchange hot wallet (manual-review, 84%)");
});
