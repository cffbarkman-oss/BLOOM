#!/usr/bin/env node
/**
 * Drive the backfill loop with a fake provider, twice.
 *
 * This is the shape a real stream client plugs into: receive a slot range, return events, let the loop save
 * progress. The second run plans nothing because the state file says the range is covered. No network.
 *
 * Usage: node scripts/backfill-demo.mjs [--state /tmp/bark-backfill.json]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { BackfillProgress, runBackfill } from "../packages/stream/dist/src/index.js";

const stateAt = process.argv.indexOf("--state");
const statePath = stateAt >= 0 ? (process.argv[stateAt + 1] ?? "/tmp/bark-backfill.json") : "/tmp/bark-backfill.json";

let progress = new BackfillProgress();
try {
  progress = BackfillProgress.fromJSON(JSON.parse(readFileSync(statePath, "utf8")));
} catch {
  progress = new BackfillProgress();
}

const provider = async (batch) => {
  const events = [];
  for (let slot = batch.from; slot <= batch.to; slot += 1) events.push({ id: "slot:" + slot, slot, payload: { slot } });
  return events;
};

const save = (state) => {
  writeFileSync(statePath, JSON.stringify(state, null, 2) + String.fromCharCode(10));
  process.stdout.write("saved " + JSON.stringify(state) + String.fromCharCode(10));
};

const gaps = [{ from: 100, to: 109 }];
const first = await runBackfill(gaps, progress, provider, save, { maxSlotsPerBatch: 4 });
process.stdout.write("run 1: planned " + first.planned + ", completed " + first.completed + ", events " + first.events.length + String.fromCharCode(10));
const second = await runBackfill(gaps, progress, provider, save, { maxSlotsPerBatch: 4 });
process.stdout.write("run 2: planned " + second.planned + ", completed " + second.completed + String.fromCharCode(10));
