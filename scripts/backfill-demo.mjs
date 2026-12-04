#!/usr/bin/env node
/**
 * Drive the backfill loop with a fake provider, twice.
 *
 * This is the shape a real stream client plugs into: receive a slot range, return events, let the loop save
 * events and progress. The second run plans nothing because the state file covers the range. No network.
 *
 * Usage: node scripts/backfill-demo.mjs [--state /tmp/bark-backfill.json]
 */

import { closeSync, fsyncSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BackfillProgress, mergeBackfillWithConflicts, ReplayConflictError, runBackfill } from "../packages/stream/dist/src/index.js";

const stateAt = process.argv.indexOf("--state");
const statePath = stateAt >= 0 ? (process.argv[stateAt + 1] ?? "/tmp/bark-backfill.json") : "/tmp/bark-backfill.json";

let snapshot = { events: [], progress: [] };
try {
  const restored = JSON.parse(readFileSync(statePath, "utf8"));
  // Old range-only checkpoints did not persist events and must be replayed.
  if (Array.isArray(restored?.events) && Array.isArray(restored?.progress)) snapshot = restored;
} catch {
  // No readable snapshot: replay the gaps.
}
const progress = BackfillProgress.fromJSON(snapshot.progress);

const provider = async (batch) => {
  const events = [];
  for (let slot = batch.from; slot <= batch.to; slot += 1) events.push({ id: "slot:" + slot, slot, payload: { slot } });
  return events;
};

// Replace a single snapshot atomically, never truncate the already committed events on checkpoint writes.
const persist = (next) => {
  const parent = dirname(statePath);
  const tempDir = mkdtempSync(join(parent, ".bark-backfill-"));
  try {
    const temp = join(tempDir, "state.json");
    writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", { flush: true });
    renameSync(temp, statePath);
    const fd = openSync(parent, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
  snapshot = next;
};

const sink = {
  commitEvents: (events) => {
    const merged = mergeBackfillWithConflicts(snapshot.events, events);
    if (merged.conflicts.length > 0) {
      // Keep first accepted history and durable conflict evidence; do not advance the checkpoint.
      persist({ ...snapshot, conflicts: [...(snapshot.conflicts ?? []), ...merged.conflicts] });
      throw new ReplayConflictError(merged.conflicts);
    }
    persist({ ...snapshot, events: merged.events });
  },
  saveProgress: (state) => {
    persist({ ...snapshot, progress: state });
    process.stdout.write("saved " + JSON.stringify(state) + String.fromCharCode(10));
  },
};

const gaps = [{ from: 100, to: 109 }];
const first = await runBackfill(gaps, progress, provider, sink, { maxSlotsPerBatch: 4 });
process.stdout.write("run 1: planned " + first.planned + ", completed " + first.completed + ", events " + first.events.length + String.fromCharCode(10));
const second = await runBackfill(gaps, progress, provider, sink, { maxSlotsPerBatch: 4 });
process.stdout.write("run 2: planned " + second.planned + ", completed " + second.completed + String.fromCharCode(10));
