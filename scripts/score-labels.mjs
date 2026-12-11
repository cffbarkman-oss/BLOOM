#!/usr/bin/env node
/**
 * Score a detector on the label file, per source and pooled.
 *
 * No real detector has produced scores for these mints yet, so the default detector is always-rug - and that
 * is the demonstration: a trivial detector whose precision equals the base rate of whatever population it is
 * run on. Pooled, it looks mediocre; split, it is perfect on one source and wrong on another.
 *
 * Usage: node scripts/score-labels.mjs [--file labels.jsonl]
 */

import { readFileSync } from "node:fs";
import { alwaysRug, confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");

const records = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const decidable = records.filter((record) => record.verdict === "rug" || record.verdict === "survivor");
const unclearSkipped = records.length - decidable.length;

const sourceOf = (record) => /(uniform|random)-sample/.test(String(record.verifier)) ? "uniform launchpad sample" : "promoted feeds";
const scored = alwaysRug(decidable.map((record) => ({ label: record.verdict }))).map((row, index) => ({ source: sourceOf(decidable[index]), ...row }));

process.stdout.write("decidable labels: " + decidable.length + ", unclear skipped: " + unclearSkipped + String.fromCharCode(10));
process.stdout.write("detector: always-rug" + String.fromCharCode(10));
process.stdout.write("source".padEnd(26) + "n     precision  recall" + String.fromCharCode(10));
for (const entry of countsBySource(scored)) {
  const c = entry.confusion;
  process.stdout.write(entry.source.padEnd(26) + String(c.total).padEnd(6) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(11) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
}
const pooled = confusionCounts(scored);
process.stdout.write("pooled".padEnd(26) + String(pooled.total).padEnd(6) + (pooled.precision === null ? "n/a" : (pooled.precision * 100).toFixed(1) + "%").padEnd(11) + (pooled.recall === null ? "n/a" : (pooled.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
