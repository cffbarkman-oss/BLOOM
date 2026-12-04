import assert from "node:assert/strict";
import { test } from "node:test";
import { labelsFromTrades, type TradeLike } from "../src/from-trades.js";
import { resolve, validateLabel, type LabelRecord } from "../src/labels.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ALICE = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const BOB = "So11111111111111111111111111111111111111112";
const CAROL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NOW = 1_700_000_000;

function trade(id: string, trader: string, at: number): TradeLike {
  return { id, mint: MINT, trader, at, side: "buy" };
}

test("early buyers are labelled by first appearance with decaying confidence", () => {
  const labels = labelsFromTrades([trade("a", ALICE, NOW), trade("b", BOB, NOW + 10), trade("c", CAROL, NOW + 20)], {
    earlyBuyers: 3,
  });
  assert.equal(labels.length, 3);
  assert.equal(labels[0]?.address, ALICE);
  assert.equal(labels[0]?.confidence, 0.9);
  assert.equal(labels[2]?.confidence, 0.5);
  assert.match(labels[0]?.label ?? "", /rank 1/);
  assert.equal(labels[0]?.kind, "behavior");
  assert.equal(labels[0]?.source, "trade-rank");
});

test("a trader's second trade does not give them two labels", () => {
  const labels = labelsFromTrades([trade("a", ALICE, NOW), trade("b", ALICE, NOW + 5)], { earlyBuyers: 5 });
  assert.equal(labels.length, 1);
});

test("only buys determine early-buyer ranks and evidence", () => {
  const trades = [
    { ...trade("later-buy", ALICE, NOW + 3), side: "buy" as const },
    { ...trade("only-sale", CAROL, NOW), side: "sell" as const },
    { ...trade("first-sale", ALICE, NOW), side: "sell" as const },
    { ...trade("first-buy", BOB, NOW + 1), side: "buy" as const },
  ];
  const labels = labelsFromTrades(trades, { earlyBuyers: 2 });
  assert.deepEqual(labels.map((label) => label.address), [BOB, ALICE]);
  assert.deepEqual(labels.map((label) => label.evidence), ["trade:first-buy", "trade:later-buy"]);
  assert.deepEqual(labels.map((label) => label.observedAt), [NOW + 1, NOW + 3]);
  assert.deepEqual(labels.map((label) => label.confidence), [0.9, 0.5]);
  assert.match(labels[0]?.label ?? "", /rank 1/);
  assert.match(labels[1]?.label ?? "", /rank 2/);
});

test("trades with missing or unrecognized sides are not assumed to be buys", () => {
  const trades = [
    { id: "missing-side", mint: MINT, trader: ALICE, at: NOW },
    { ...trade("unknown-side", BOB, NOW + 1), side: "unknown" as never },
  ];
  assert.deepEqual(labelsFromTrades(trades), []);
});

test("trades without a trader are ignored rather than labelled", () => {
  const labels = labelsFromTrades([
    { id: "x", mint: MINT, at: NOW, side: "buy" },
    trade("a", ALICE, NOW + 1),
  ]);
  assert.equal(labels.length, 1);
});

test("labels from trades are valid under the provenance rules", () => {
  const labels = labelsFromTrades([trade("a", ALICE, NOW)], { earlyBuyers: 1 });
  assert.deepEqual(validateLabel(labels[0]!, NOW), []);
  assert.match(labels[0]?.evidence ?? "", /^trade:/);
});

test("a behavioural label and a creator label are not a conflict", () => {
  const creator: LabelRecord = {
    address: ALICE,
    label: "creator of DezXAZ",
    kind: "creator",
    source: "launch-index",
    confidence: 1,
    observedAt: NOW,
    evidence: "mint:" + MINT,
  };
  const behavior = labelsFromTrades([trade("a", ALICE, NOW)], { earlyBuyers: 1 })[0]!;
  const resolution = resolve([creator, behavior], ALICE, NOW);
  assert.equal(resolution.best?.kind, "creator");
  assert.equal(resolution.conflicts.length, 0, "different facts, not a disagreement");
  assert.equal(resolution.considered.length, 2);
});

test("two creator labels with different text still conflict", () => {
  const a: LabelRecord = { address: ALICE, label: "creator of DezXAZ", kind: "creator", source: "launch-index", confidence: 1, observedAt: NOW, evidence: "mint:" + MINT };
  const b: LabelRecord = { address: ALICE, label: "creator of So111", kind: "creator", source: "manual-review", confidence: 0.85, observedAt: NOW, evidence: "mint:other" };
  const resolution = resolve([a, b], ALICE, NOW);
  assert.equal(resolution.conflicts.length, 1);
  assert.equal(resolution.conflicts[0]?.source, "manual-review");
});
