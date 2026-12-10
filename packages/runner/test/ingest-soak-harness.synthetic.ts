/** Offline, test-only process harness. A checkpoint acknowledges input delivery, not finality. */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { INTERVAL_SECONDS, type Interval } from "@bark/chart";
import { canonicalEventId, compareEvents, type EventEnvelope, type TradePayload } from "@bark/stream";
import { FileEventStore, MAX_HISTORY_ITEMS } from "../src/store.js";
import {
  expectedSoakCounts, SOAK_BATCH_SIZE, SOAK_PROJECTS, SOAK_SEED, syntheticBatch,
} from "./ingest-soak-generator.synthetic.js";

export const SOAK_SAMPLE_EVENTS = 100_000;
const MIB = 1024 * 1024;

/** Initial engineering budgets, not production limits or calibrated service SLOs. */
export const SOAK_BUDGET = {
  rssBytes: 5_120 * MIB, heapBytes: 3_072 * MIB,
  intervalMs: 90_000, openMs: 120_000, hashMs: 120_000,
};
type BudgetKey = keyof typeof SOAK_BUDGET;
export function budgetBreaches(sample: Partial<Record<BudgetKey, number>>): BudgetKey[] {
  return (Object.keys(SOAK_BUDGET) as BudgetKey[]).filter(key => {
    const observed = sample[key];
    if (observed === undefined) return false;
    assert.ok(Number.isFinite(observed) && observed >= 0, "invalid measurement");
    return observed > SOAK_BUDGET[key];
  });
}

type KillPhase = "before-append" | "after-append";
type KillPoint = { offset: number; phase: KillPhase };
export function seededKillPoints(seed: number, total: number): KillPoint[] {
  assert.ok(total % SOAK_BATCH_SIZE === 0 && total >= 6 * SOAK_BATCH_SIZE);
  const batches = total / SOAK_BATCH_SIZE;
  const third = Math.floor(batches / 3);
  // Independent, separated seeded positions, away from the first and last batch.
  return [
    { offset: (1 + ((Math.imul(seed, 0x45d9f3b) >>> 0) % third)) * SOAK_BATCH_SIZE, phase: "before-append" },
    { offset: (1 + third + ((Math.imul(seed, 0x27d4eb2d) >>> 0) % third)) * SOAK_BATCH_SIZE, phase: "after-append" },
  ];
}

function checkpointFile(journal: string): string { return journal + ".checkpoint.synthetic.json"; }
export function readCheckpoint(path: string, seed: number, total: number): number {
  let content: string;
  try { content = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  const value: unknown = JSON.parse(content);
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), "invalid checkpoint");
  const row = value as Record<string, unknown>;
  assert.equal(row.synthetic, true);
  assert.equal(row.version, 1);
  assert.equal(row.seed, seed);
  assert.equal(row.total, total);
  const offset = row.nextOffset;
  assert.ok(typeof offset === "number" && Number.isSafeInteger(offset) &&
    offset >= 0 && offset <= total && (offset === total || offset % SOAK_BATCH_SIZE === 0), "invalid checkpoint offset");
  return offset;
}

function writeCheckpoint(path: string, seed: number, total: number, nextOffset: number): void {
  // Atomic replacement for process-interruption coverage, not proof of power-loss ordering.
  const temp = path + ".tmp";
  writeFileSync(temp, JSON.stringify({ synthetic: true, version: 1, seed, total, nextOffset }) + "\n", { flag: "wx" });
  renameSync(temp, path);
}

type Lane = "clean" | "restarted" | "rebuilt";
type Sample = {
  synthetic: true;
  lane: Lane;
  phase: "open" | "progress" | "pause" | "hash";
  offset: number;
  rssBytes: number;
  currentRssBytes: number;
  heapBytes: number;
  openMs?: number;
  hashMs?: number;
  intervalMs?: number;
};
type State = {
  synthetic: true;
  accepted: number;
  projects: number;
  orderedEventsSha256: string;
  historySha256: string;
  history: { status: "unknown"; finality: "unverified"; unknownIntervals: number;
    unknownExtent: boolean; malformedRows: number; conflicts: number; quarantined: number; orderingUncertain: boolean };
  observationsSha256: string;
  candlesSha256: string;
  candles: number;
  gapRows: number;
  gapSha256: string;
  journalSha256: string;
  journalBytes: number;
};
type Finished = { kind: "finished"; state: State; physicalGapBytes: number };
type Pause = { kind: "pause"; point: KillPoint; sample: Sample; checkpoint: number; accepted: number };
type WorkerMessage = { kind: "sample"; sample: Sample } | Pause | Finished;
type WorkerPlan = {
  synthetic: true;
  lane: Lane;
  journal: string;
  total: number;
  seed: number;
  checkpoint: number;
  retryPersistedBatch?: true;
  replayedGapOffset?: number;
  kill?: KillPoint;
};

/** Sorted object keys; tagged decimal text preserves bigint amount identity without Number conversion. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, field) => {
    if (typeof field === "bigint") return { syntheticBigint: field.toString() };
    if (field !== null && typeof field === "object" && !Array.isArray(field)) {
      return Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]]));
    }
    return field;
  });
}

async function hashJournal(path: string): Promise<{ journalSha256: string; journalBytes: number }> {
  const digest = createHash("sha256");
  let bytes = 0;
  for await (const data of createReadStream(path)) {
    const chunk = data as Buffer;
    bytes += chunk.byteLength;
    digest.update(chunk);
  }
  return { journalSha256: digest.digest("hex"), journalBytes: bytes };
}

/** Only the one acknowledged-to-disk/replayed batch may repeat gap evidence. Check that
 * its repeated lines exactly match the originals before omitting them from the digest.
 * Retain at most one batch of diagnostic lines, never the whole gap journal. */
async function hashGaps(plan: WorkerPlan): Promise<{ gapRows: number; gapSha256: string }> {
  const digest = createHash("sha256");
  const expected = 2 * expectedSoakCounts(plan.total).conflicts;
  const start = plan.replayedGapOffset === undefined ? expected :
    2 * expectedSoakCounts(plan.replayedGapOffset).conflicts;
  const replayRows = plan.replayedGapOffset === undefined ? 0 :
    2 * expectedSoakCounts(plan.replayedGapOffset + SOAK_BATCH_SIZE).conflicts - start;
  const original: string[] = [];
  let physical = 0;
  const input = createReadStream(plan.journal + ".history-gaps.jsonl");
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    const n = physical++;
    const row = JSON.parse(line) as { signature?: string; occurrenceId?: string; reason?: string };
    assert.ok(row.signature?.startsWith("synthetic-soak-") && row.occurrenceId?.startsWith("synthetic-soak-"));
    assert.equal(row.reason, "conflicting-occurrence");
    if (n >= start && n < start + replayRows) original.push(line);
    if (n >= start + replayRows && n < start + 2 * replayRows) {
      assert.equal(line, original[n - start - replayRows], "repeated gap evidence changed");
      continue;
    }
    digest.update(line + "\n");
  }
  assert.equal(physical, expected + replayRows);
  assert.equal(original.length, replayRows);
  return { gapRows: expected, gapSha256: digest.digest("hex") };
}

async function hashState(store: FileEventStore, plan: WorkerPlan): Promise<State> {
  const expected = expectedSoakCounts(plan.total);
  assert.equal(store.size(), expected.accepted);
  const events = createHash("sha256");
  const observedProjects = new Set<string>();
  let position: string | undefined;
  let previous: EventEnvelope | undefined;
  let count = 0;
  let enriched = 0;
  let unknownPosition = 0;
  // Use the actual replay-order read index, not a full-journal snapshot or a second copy of all rows.
  do {
    const page = store.tradeHistoryPage(undefined, MAX_HISTORY_ITEMS, position);
    assert.equal(page.stale, undefined);
    assert.equal(page.total, expected.accepted);
    assert.ok(page.items.length > 0);
    for (const row of page.items) {
      assert.equal((row as EventEnvelope & { synthetic?: boolean }).synthetic, true);
      assert.equal(row.kind, "trade");
      assert.equal(row.id, canonicalEventId(row));
      assert.ok(row.mint?.startsWith("synthetic-"));
      const prefix = "synthetic-soak-" + plan.seed + "-";
      assert.ok(row.signature.startsWith(prefix));
      const ordinal = Number(row.signature.slice(prefix.length));
      assert.ok(Number.isSafeInteger(ordinal) && ordinal >= 0 && ordinal < expected.accepted);
      const payload = row.payload as TradePayload & { synthetic?: boolean };
      assert.equal(payload.synthetic, true);
      assert.equal(payload.baseSize, 9_007_199_254_740_993n + BigInt(ordinal));
      assert.equal(typeof payload.quoteSize, "bigint");
      if (ordinal % 7 === 1) {
        assert.equal(payload.trader, "synthetic-trader-" + Math.floor(ordinal / 7));
        enriched++;
      } else assert.equal(payload.trader, undefined, "contradictory enrichment must not leak");
      if (row.transactionIndex === undefined) unknownPosition++;
      assert.equal(row.transactionIndex === undefined, ordinal % 7 === 3);
      observedProjects.add(row.mint!);
      if (previous !== undefined) assert.ok(compareEvents(previous, row) > 0, "descending replay order");
      events.update(canonical(row) + "\n");
      previous = row;
      count++;
      assert.ok(count <= expected.accepted, "history pagination did not advance");
    }
    position = page.nextPosition;
  } while (position !== undefined);
  assert.equal(count, expected.accepted);
  assert.equal(enriched, expected.enrichments);
  assert.equal(unknownPosition, plan.total / 10);
  assert.equal(observedProjects.size, SOAK_PROJECTS);

  // Hash the derived public observations and every candle of every fixture project, preserving
  // the read-view's existing order and exact bigint payloads (no new economic calculation).
  const summaries = store.tradeObservationSummaries().sort((a, b) => a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
  assert.equal(summaries.length, SOAK_PROJECTS);
  const candleHash = createHash("sha256");
  let candles = 0;
  let mintTrades = 0;
  for (const summary of summaries) {
    assert.ok(observedProjects.has(summary.mint));
    assert.equal(store.tradeCountFor(summary.mint), summary.trades);
    mintTrades += summary.trades;
    for (const interval of Object.keys(INTERVAL_SECONDS) as Interval[]) {
      let candlePosition: string | undefined;
      let received = 0;
      let totalTrades = 0;
      let expectedCandles: number | undefined;
      let latest = Infinity;
      do {
        const page = store.candleHistoryPage(summary.mint, interval, MAX_HISTORY_ITEMS, candlePosition);
        assert.equal(page.stale, undefined);
        expectedCandles ??= page.total;
        assert.equal(page.total, expectedCandles);
        assert.equal(page.orderingUncertain, store.orderingUncertainFor(summary.mint));
        assert.ok(page.items.length > 0);
        assert.ok(page.items.at(-1)!.time < latest);
        latest = page.items[0]!.time;
        for (const candle of page.items) {
          candleHash.update(canonical([summary.mint, interval, candle]) + "\n");
          totalTrades += candle.trades;
          received++;
          assert.ok(received <= expectedCandles, "candle pagination did not advance");
        }
        candlePosition = page.nextPosition;
      } while (candlePosition !== undefined);
      assert.equal(received, expectedCandles);
      assert.equal(totalTrades, summary.trades);
      candles += received;
    }
  }
  assert.equal(mintTrades, expected.accepted);
  const health = store.healthObservation();
  assert.equal(health.state, "degraded", "contradictory observations remain unknown evidence");
  assert.equal(health.events, expected.accepted);
  const history = health.history!;
  assert.equal(history.status, "unknown");
  assert.equal(history.finality, "unverified");
  assert.equal(history.conflicts, expected.conflicts);
  assert.equal(history.malformedRows, 0);
  assert.equal(history.quarantined, 0);
  assert.equal(history.orderingUncertain, true);
  assert.equal(history.unknownExtent, false);
  assert.ok(history.unknownIntervals.length > 0);
  const { unknownIntervals, ...status } = history;
  return {
    synthetic: true, accepted: count, projects: observedProjects.size,
    orderedEventsSha256: events.digest("hex"),
    historySha256: createHash("sha256").update(canonical({ health, lastEvent: store.lastEvent() })).digest("hex"),
    history: { ...status, unknownIntervals: unknownIntervals.length },
    observationsSha256: createHash("sha256").update(canonical(summaries)).digest("hex"),
    candlesSha256: candleHash.digest("hex"), candles,
    ...await hashGaps(plan),
    ...await hashJournal(plan.journal),
  };
}

function sample(plan: WorkerPlan, phase: Sample["phase"], offset: number, timings: Partial<Sample> = {}): Sample {
  const memory = process.memoryUsage();
  return {
    synthetic: true, lane: plan.lane, phase, offset,
    rssBytes: process.resourceUsage().maxRSS * 1024,
    currentRssBytes: memory.rss, heapBytes: memory.heapUsed, ...timings,
  };
}

async function send(message: WorkerMessage): Promise<void> {
  assert.ok(process.send, "worker requires an IPC parent");
  await new Promise<void>((resolve, reject) => {
    process.send!(message, error => error ? reject(error) : resolve());
  });
}

async function pause(plan: WorkerPlan, store: FileEventStore, point: KillPoint): Promise<never> {
  await send({ kind: "pause", point, sample: sample(plan, "pause", point.offset),
    checkpoint: readCheckpoint(checkpointFile(plan.journal), plan.seed, plan.total), accepted: store.size() });
  // There is no normal resume path in this process. The parent must kill it and reopen the journal.
  return new Promise<never>((_resolve, reject) => process.once("disconnect", () => reject(new Error("pause lost parent"))));
}

export async function runWorker(plan: WorkerPlan): Promise<void> {
  assert.equal(plan.synthetic, true);
  const file = checkpointFile(plan.journal);
  const offset = readCheckpoint(file, plan.seed, plan.total);
  assert.equal(offset, plan.checkpoint);
  const startOpen = performance.now();
  // Suppress repetitive synthetic conflict logging; the durable diagnostic remains in the store.
  const store = new FileEventStore(plan.journal, { logger: { log() {} } });
  const ahead = plan.retryPersistedBatch ? SOAK_BATCH_SIZE : 0;
  assert.equal(store.size(), expectedSoakCounts(offset + ahead).accepted, "checkpoint versus journal");
  await send({ kind: "sample", sample: sample(plan, "open", offset, { openMs: performance.now() - startOpen }) });
  if (plan.lane !== "rebuilt") {
    if (offset === 0) writeCheckpoint(file, plan.seed, plan.total, 0);
    for (let start = offset; start < plan.total; start += SOAK_BATCH_SIZE) {
      const end = Math.min(plan.total, start + SOAK_BATCH_SIZE);
      if (plan.kill?.offset === start && plan.kill.phase === "before-append") await pause(plan, store, plan.kill);
      const rows = syntheticBatch(plan.seed, start, end - start);
      const result = store.append(rows);
      const alreadyPersisted = plan.retryPersistedBatch && start === offset;
      const accepted = alreadyPersisted ? 0 : expectedSoakCounts(end).accepted - expectedSoakCounts(start).accepted;
      assert.deepEqual(result, { added: accepted, duplicates: end - start - accepted });
      assert.equal(store.size(), expectedSoakCounts(end).accepted);
      if (plan.kill?.offset === start && plan.kill.phase === "after-append") await pause(plan, store, plan.kill);
      writeCheckpoint(file, plan.seed, plan.total, end);
      if (end === plan.total || end % SOAK_SAMPLE_EVENTS === 0) await send({ kind: "sample", sample: sample(plan, "progress", end) });
    }
  }
  assert.equal(readCheckpoint(file, plan.seed, plan.total), plan.total);
  const startHash = performance.now();
  const state = await hashState(store, plan);
  await send({ kind: "sample", sample: sample(plan, "hash", plan.total, { hashMs: performance.now() - startHash }) });
  const physicalGapBytes = statSync(plan.journal + ".history-gaps.jsonl").size;
  await send({ kind: "finished", state, physicalGapBytes });
}

async function runChild(plan: WorkerPlan, signal: AbortSignal, observe: (sample: Sample) => void): Promise<Pause | Finished> {
  assert.ok(!signal.aborted, "soak aborted");
  const child = fork(fileURLToPath(new URL("./ingest-soak-worker.synthetic.js", import.meta.url)),
    [JSON.stringify(plan)], { execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] });
  return new Promise((resolve, reject) => {
    let paused: Pause | undefined;
    let finished: Finished | undefined;
    let error: unknown;
    const stop = () => { error = new Error("soak aborted"); child.kill("SIGKILL"); };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.on("message", (raw: WorkerMessage) => {
      try {
        if (raw.kind === "sample") observe(raw.sample);
        else if (raw.kind === "pause") {
          assert.deepEqual(raw.point, plan.kill);
          assert.equal(raw.checkpoint, raw.point.offset);
          const end = raw.point.offset + (raw.point.phase === "after-append" ? SOAK_BATCH_SIZE : 0);
          assert.equal(raw.accepted, expectedSoakCounts(end).accepted);
          assert.equal(paused, undefined);
          paused = raw;
          observe(raw.sample);
          assert.ok(child.kill("SIGKILL"), "kill did not reach worker");
        } else if (raw.kind === "finished") {
          assert.equal(plan.kill, undefined);
          assert.equal(finished, undefined);
          finished = raw;
        } else throw new Error("unexpected worker message");
      } catch (cause) { error = cause; child.kill("SIGKILL"); }
    });
    child.on("error", cause => { error = cause; });
    child.on("close", (code, exitSignal) => {
      signal.removeEventListener("abort", stop);
      try {
        if (error !== undefined) throw error;
        if (plan.kill !== undefined) {
          assert.equal(code, null);
          assert.equal(exitSignal, "SIGKILL");
          assert.ok(paused !== undefined, "worker died before reaching crash point");
          resolve(paused);
        } else {
          assert.equal(code, 0);
          assert.equal(exitSignal, null);
          assert.ok(finished !== undefined, "no final worker state");
          resolve(finished);
        }
      } catch (cause) { reject(cause); }
    });
  });
}

export async function runSoak(total: number, signal: AbortSignal, enforced = false) {
  const seed = SOAK_SEED;
  const points = seededKillPoints(seed, total);
  const dir = mkdtempSync(join(tmpdir(), "bark-ingest-soak-"));
  try {
    const samples: Sample[] = [];
    const crashes: (Omit<Pause, "sample" | "kind"> & { synthetic: true; exitSignal: "SIGKILL" })[] = [];
    const cleanJournal = join(dir, "clean.synthetic.jsonl");
    const crashedJournal = join(dir, "crashed.synthetic.jsonl");
    let intervalStart = performance.now();
    const observe = (row: Sample) => {
      assert.equal(row.synthetic, true);
      if (row.phase === "progress") {
        const now = performance.now();
        row.intervalMs = now - intervalStart;
        intervalStart = now;
      }
      samples.push(row);
    };
    const worker = (lane: Lane, journal: string, checkpoint: number, extra: Partial<WorkerPlan> = {}) =>
      runChild({ synthetic: true, lane, journal, total, seed, checkpoint, ...extra }, signal, observe);
    const clean = await worker("clean", cleanJournal, 0);
    assert.equal(clean.kind, "finished");
    intervalStart = performance.now();
    let checkpoint = 0;
    for (const point of points) {
      const stopped = await worker("restarted", crashedJournal, checkpoint, { kill: point });
      assert.equal(stopped.kind, "pause");
      checkpoint = readCheckpoint(checkpointFile(crashedJournal), seed, total);
      assert.equal(checkpoint, point.offset, "a killed worker must not acknowledge unfinished delivery");
      crashes.push({ synthetic: true, exitSignal: "SIGKILL", point, checkpoint, accepted: stopped.accepted });
    }
    const restarted = await worker("restarted", crashedJournal, checkpoint, {
      retryPersistedBatch: true, replayedGapOffset: checkpoint,
    });
    assert.equal(restarted.kind, "finished");
    assert.deepEqual(restarted.state, clean.state);
    // Third independent final-state computation: fresh index reconstruction from persisted journal.
    const rebuilt = await worker("rebuilt", crashedJournal, total, { replayedGapOffset: checkpoint });
    assert.equal(rebuilt.kind, "finished");
    assert.deepEqual(rebuilt.state, clean.state);
    // Re-delivery may repeat conflict rows physically; neither the accepted bytes nor logical
    // diagnostics may diverge. A read-only rebuild must not append even physical diagnostics.
    assert.ok(restarted.physicalGapBytes > clean.physicalGapBytes);
    assert.equal(rebuilt.physicalGapBytes, restarted.physicalGapBytes);
    const offsets = Array.from({ length: Math.ceil(total / SOAK_SAMPLE_EVENTS) },
      (_, index) => Math.min(total, (index + 1) * SOAK_SAMPLE_EVENTS));
    for (const lane of ["clean", "restarted"]) {
      assert.deepEqual(samples.filter(row => row.lane === lane && row.phase === "progress").map(row => row.offset), offsets);
    }
    const breaches = samples.flatMap(row => budgetBreaches(row).map(metric => ({
      synthetic: true, lane: row.lane, phase: row.phase, offset: row.offset, metric,
      observed: row[metric], budget: SOAK_BUDGET[metric],
    })));
    return {
      synthetic: true as const, seed, total, expected: expectedSoakCounts(total), batchSize: SOAK_BATCH_SIZE,
      sampleEvents: SOAK_SAMPLE_EVENTS, crashes, clean, restarted, rebuilt,
      budgetPolicy: enforced ? "enforced" : "advisory", budget: SOAK_BUDGET, samples, breaches,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
