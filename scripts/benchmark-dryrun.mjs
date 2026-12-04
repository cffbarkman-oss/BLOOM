#!/usr/bin/env node
/**
 * A synthetic run of the whole benchmark path.
 *
 * Everything here is fabricated except the code path: a generated store, generated labels, the
 * real join, the real audit, the real temporal split and the real threshold rules. The point is
 * to prove the harness works end to end BEFORE a person spends hours labelling, so a bug in the
 * plumbing is found today rather than after 200 hand-made decisions.
 *
 * Every line of output says SYNTHETIC. The numbers are not an accuracy claim and the doc says so.
 *
 * Usage: node scripts/benchmark-dryrun.mjs [--count 200] [--seed 20261119]
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { joinDataset, parseLabels, readStoredMints, auditJoinedDataset } from "../packages/eval/dist/src/index.js";
import { temporalSplit, thresholdFromTraining, thresholdForF1, evaluate } from "../packages/eval/dist/src/index.js";

const arg = (name, fallback) => {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};

const count = Number(arg("count", "200"));
const seed = Number(arg("seed", "20261119"));

// a deterministic generator: xorshift, so a rerun reproduces the same file
let state = seed >>> 0;
const random = () => {
  state ^= state << 13; state >>>= 0;
  state ^= state >> 17;
  state ^= state << 5; state >>>= 0;
  return state / 4294967296;
};

const dir = mkdtempSync(joinPath(tmpdir(), "bark-dryrun-"));
const storePath = joinPath(dir, "events.synthetic.jsonl");
const labelsPath = joinPath(dir, "labels.synthetic.jsonl");

const storeLines = [];
const labelLines = [];
const baseTime = 1_795_000_000;
for (let index = 0; index < count; index += 1) {
  const mint = "SYNTH" + String(index).padStart(4, "0") + "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  const at = baseTime + index * 60;
  // a synthetic feature: trade count, which the label will partially depend on
  const trades = 1 + Math.floor(random() * 40);
  for (let trade = 0; trade < trades; trade += 1) {
    storeLines.push(JSON.stringify({ synthetic: true, id: mint + ":" + trade, kind: "trade", source: "pumpfun", slot: index, index: trade, blockTime: at, signature: mint, mint, payload: { price: random() * 1e-5 } }));
  }
  // synthetic label: a feature (trade count) plus noise, and deliberately spread across time so
  // both halves of the temporal split contain both classes - a dry run with zero positives in the
  // test half exercises nothing, which the first version of this script discovered.
  const rug = (trades < 12) !== (random() < 0.1);
  labelLines.push(JSON.stringify({ synthetic: true, mint, verdict: rug ? "rug" : "survivor", verifier: "synthetic", labelledAt: new Date(at * 1000).toISOString(), notes: "generated for a harness dry run", evidence: [] }));
}

writeFileSync(storePath, storeLines.join(String.fromCharCode(10)) + String.fromCharCode(10));
writeFileSync(labelsPath, labelLines.join(String.fromCharCode(10)) + String.fromCharCode(10));

const stored = readStoredMints(String(storeLines.join(String.fromCharCode(10))));
const parsed = parseLabels(labelLines.join(String.fromCharCode(10)));
const join = joinDataset(stored, parsed);
const audit = auditJoinedDataset(join)
if (audit.blockers.length > 0) throw new Error("synthetic dataset not ready: " + audit.blockers.join("; "));

// a synthetic prediction that correlates with the feature the label depends on
const samples = join.rows.map((row) => ({
  id: row.mint,
  at: row.lastTradeAt,
  score: Math.min(1, Math.max(0, 1 - row.trades / 40 + (random() - 0.5) * 0.2)),
  label: row.label === "rug" ? 1 : 0,
}));
const times = samples.map((sample) => sample.at).sort((a, b) => a - b);
// splitAt is a timestamp, not an index: the 70th percentile of the observation times
const splitAt = times[Math.floor(times.length * 0.7)] ?? 0;
const split = temporalSplit(samples, splitAt);
const thresholdA = thresholdFromTraining(split.train, 0.8);
const thresholdB = thresholdForF1(split.train, 0.5);
const report = {
  synthetic: true,
  seed,
  stores: { events: storePath, labels: labelsPath },
  join: { rows: join.rows.length, labelsWithoutTrades: join.labelsWithoutTrades.length, unlabelled: join.unlabelledMints.length, unclear: join.unclear },
  audit: { rows: audit.rows, rug: audit.rug, survivor: audit.survivor, missingTimestamps: audit.missingTimestamps, blockers: audit.blockers },
  split: { train: split.train.length, test: split.test.length, splitAt: split.splitAt },
  rules: {
    precisionFirst: { threshold: thresholdA, ...evaluate(split.test, thresholdA).matrix },
    f1WithFloor: { threshold: thresholdB, ...evaluate(split.test, thresholdB).matrix },
  },
};

console.log("SYNTHETIC benchmark dry run - no accuracy claim is being made");
console.log(JSON.stringify(report, null, 2));
