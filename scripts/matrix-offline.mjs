#!/usr/bin/env node
/**
 * Recompute the per-cohort detector matrix from a signal cache, without touching the network.
 *
 * The scored snapshot in docs/recon/benchmark-200.md used to be produced by an ad-hoc script. This is the
 * committed version: same rules, same cohorts, and an optional --json that writes the evidence object the
 * integration test validates. It never fetches; a cache that is short just means fewer scored rows.
 *
 * Usage: node scripts/matrix-offline.mjs [--file labels.jsonl] [--cache /tmp/bark-signals.jsonl] [--json out]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";

// Piping into head closes stdout early; that is a normal way to read a table, not an error.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const cachePath = valueOf("--cache", "/tmp/bark-signals.jsonl");
const jsonOut = valueOf("--json", "");

const labels = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const cache = new Map();
for (const line of readFileSync(cachePath, "utf8").split(String.fromCharCode(10))) {
  if (!line.trim()) continue;
  try { const row = JSON.parse(line); if (row.owners !== undefined) cache.set(row.mint, row); } catch { /* skip corrupt cache line */ }
}

const sourceOf = (row) => /(uniform|random)-sample/.test(String(row.verifier)) ? "uniform sample" : "promoted feeds";
const decidable = labels.filter((row) => row.verdict === "rug" || row.verdict === "survivor");
const scored = decidable.filter((row) => cache.has(row.mint));
const rules = {
  share: (record) => record.share >= 0.3 ? "rug" : "survivor",
  owners: (record) => record.owners < 50 ? "rug" : "survivor",
  union: (record) => (record.share >= 0.3 || record.owners < 50) ? "rug" : "survivor",
};

const results = {};
for (const [rule, decide] of Object.entries(rules)) {
  const records = scored.map((row) => ({ source: sourceOf(row), label: row.verdict, predicted: decide(cache.get(row.mint)) }));
  const pooled = confusionCounts(records);
  const bySource = Object.fromEntries(countsBySource(records).map((entry) => [entry.source, entry.confusion]));
  results[rule] = {
    "promoted feeds": bySource["promoted feeds"] ?? null,
    "uniform sample": bySource["uniform sample"] ?? null,
    pooled,
  };
}

const verdicts = scored.reduce((counts, row) => { counts[row.verdict] = (counts[row.verdict] ?? 0) + 1; return counts; }, {});
const evidence = {
  labels: labels.length,
  decidable: decidable.length,
  scored: scored.length,
  verdicts,
  results: Object.fromEntries(Object.entries(results).map(([rule, cohorts]) => [rule, Object.fromEntries(Object.entries(cohorts).map(([cohort, confusion]) => [cohort, confusion === null ? null : { n: confusion.total, precision: confusion.precision === null ? null : Number(confusion.precision.toFixed(4)), recall: confusion.recall === null ? null : Number(confusion.recall.toFixed(4)) }]))])),
  unscored: decidable.filter((row) => !cache.has(row.mint)).map((row) => ({ mint: row.mint, verdict: row.verdict, source: sourceOf(row) })),
};

process.stdout.write("labels " + evidence.labels + ", decidable " + evidence.decidable + ", scored " + evidence.scored + String.fromCharCode(10));
for (const rule of Object.keys(evidence.results)) {
  process.stdout.write("rule " + rule + String.fromCharCode(10));
  for (const [cohort, entry] of Object.entries(evidence.results[rule])) {
    if (entry === null) continue;
    const precision = entry.precision === null ? "n/a" : (entry.precision * 100).toFixed(1) + "%";
    const recall = entry.recall === null ? "n/a" : (entry.recall * 100).toFixed(1) + "%";
    process.stdout.write("  " + cohort.padEnd(16) + String(entry.n).padEnd(5) + precision.padEnd(10) + recall + String.fromCharCode(10));
  }
}
if (jsonOut.length > 0) {
  writeFileSync(jsonOut, JSON.stringify(evidence, null, 2) + String.fromCharCode(10));
  process.stdout.write("wrote " + jsonOut + String.fromCharCode(10));
}
