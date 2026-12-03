import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "@bark/runner";
import { eventId } from "@bark/stream";
import {
  FixtureReplaySource,
  prepareReplay,
  projectEvents,
  type EventSource,
  type FixtureEvent,
  type Observation,
} from "../src/index.js";
import { fixture, pumpEvents, time, blockTime } from "./fixtures/replay.synthetic.js";

function value<T>(observation: Observation<T>): T {
  assert.equal(observation.status, "observed");
  return observation.value;
}

test("fixture replay requires explicit synthetic identity and observation metadata", () => {
  const valid = fixture("stage", 8, { type: "stage", stage: "published" });
  for (const invalid of [
    { ...valid, synthetic: false },
    { ...valid, synthetic: undefined },
    { ...valid, projectId: "" },
    { ...valid, chain: "" },
    { ...valid, mint: "" },
    { ...valid, programId: "" },
    { ...valid, commitment: "processed" },
    { ...valid, observedAt: "not-a-time" },
    { ...valid, observedAt: "2026-12-03" },
    { ...valid, source: "unknown" },
    { ...valid, id: "mismatched-id" },
    { ...valid, slot: 1.5 },
    { ...valid, blockTime: 0 },
  ]) {
    assert.throws(() => new FixtureReplaySource([invalid as unknown as FixtureEvent]));
  }
  assert.throws(() => projectEvents({ synthetic: false, read: () => [valid] } as unknown as EventSource),
    /Only synthetic fixture replay/);
  assert.throws(() => projectEvents({
    synthetic: true,
    read: () => [{ ...valid, mint: "" }],
  }), /explicit project identity/);
  assert.doesNotThrow(() => new FixtureReplaySource([valid]));
});

test("fixture replay is detached from caller objects and returned snapshots", () => {
  const payload = { type: "trade", baseSize: 5n, quoteSize: 7n } as const;
  const mutablePayload = { type: "trade" as const, baseSize: 5n, quoteSize: 7n };
  const original = fixture("trade", 8, mutablePayload);
  const incoming = [original];
  const source = new FixtureReplaySource(incoming);

  mutablePayload.baseSize = 99n;
  incoming[0] = fixture("other", 10, { type: "stage", stage: "published" });

  const snapshot = source.read();
  assert.deepEqual(snapshot[0]?.payload, payload);
  Object.assign(snapshot[0]!.payload, { quoteSize: 0n });
  Object.assign(snapshot[0]!, { projectId: "changed" });
  assert.deepEqual(source.read()[0]?.payload, payload);
  assert.equal(source.read()[0]?.projectId, original.projectId);
  assert.equal(source.read().length, 1);
});

test("FileEventStore fixture replay preserves both commitments and never writes to storage", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-projection-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const confirmedPath = join(directory, "confirmed.synthetic.jsonl");
  const finalizedPath = join(directory, "finalized.synthetic.jsonl");
  const confirmedStore = new FileEventStore(confirmedPath);
  const finalizedStore = new FileEventStore(finalizedPath);
  const confirmed = fixture("shared-trade", 101, {
    type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 17n,
  });
  const finalized: FixtureEvent = {
    ...confirmed, commitment: "finalized", observedAt: time(blockTime(101) + 90),
  };
  confirmedStore.append([confirmed, ...pumpEvents.slice(4)]);
  finalizedStore.append([finalized]);
  const beforeConfirmed = readFileSync(confirmedPath);
  const beforeFinalized = readFileSync(finalizedPath);

  // Reload from disk, then take a detached read-only snapshot of the stores.
  const reloadedConfirmed = new FileEventStore(confirmedPath);
  const reloadedFinalized = new FileEventStore(finalizedPath);
  const source = FixtureReplaySource.fromStores(reloadedConfirmed, reloadedFinalized);
  const projected = projectEvents(source).projects.get(confirmed.projectId)!;
  const confirmedTrade = value(projected.confirmed.tradeHistory)[0]!;
  const finalizedTrade = value(projected.finalized.tradeHistory)[0]!;
  assert.equal(confirmedTrade.value.baseSize, 9_007_199_254_740_993n);
  assert.equal(finalizedTrade.value.baseSize, 9_007_199_254_740_993n);
  assert.equal(confirmedTrade.evidence.id, finalizedTrade.evidence.id);
  assert.equal(confirmedTrade.commitment, "confirmed");
  assert.equal(finalizedTrade.commitment, "finalized");
  assert.equal(confirmedTrade.observedAt, confirmed.observedAt);
  assert.equal(finalizedTrade.observedAt, finalized.observedAt);
  assert.equal(value(projected.confirmed.stage), "graduated");
  assert.equal(projected.finalized.stage.status, "unknown");
  assert.equal(projected.finalized.poolId.status, "unknown");
  assert.equal(projected.finalized.tradeHistory.coverage, "partial");
  assert.deepEqual(projectEvents(source), projectEvents(source));
  assert.deepEqual(readFileSync(confirmedPath), beforeConfirmed);
  assert.deepEqual(readFileSync(finalizedPath), beforeFinalized);

  // Subsequent store appends cannot change a source which has already captured its snapshot.
  const detached = source.read();
  reloadedFinalized.append([fixture("new-finalized-trade", 109,
    { type: "trade", baseSize: 1n, quoteSize: 1n }, { commitment: "finalized" })]);
  assert.deepEqual(source.read(), detached);
});

test("deduplication keeps first observation by event id within a commitment; replay is idempotent", () => {
  const first = fixture("duplicate", 10, { type: "trade", baseSize: 7n, quoteSize: 11n });
  const duplicate = { ...first, payload: { type: "trade", baseSize: 999n, quoteSize: 1n } as const };
  const later = fixture("later", 11, { type: "trade", baseSize: 3n, quoteSize: 4n });
  const clean = projectEvents(new FixtureReplaySource([first, later]));
  const replayed = projectEvents(new FixtureReplaySource([later, first, duplicate, later, first]));
  assert.deepEqual(replayed, clean);
  const track = replayed.projects.get(first.projectId)!.confirmed;
  assert.deepEqual(value(track.tradeHistory).map(trade => trade.value.baseSize), [7n, 3n]);
  assert.deepEqual(track.evidenceReferences.map(reference => reference.value.id), [first.id, later.id]);
  assert.equal(track.risk.status, "unknown");
});

test("slot gaps are unknown for each commitment, not filled by another commitment", () => {
  const confirmed = [50, 52, 55].map(slot => fixture("slot-" + slot, slot,
    { type: "trade", baseSize: 1n, quoteSize: 2n }));
  const finalized = [50, 51, 52].map(slot => fixture("slot-" + slot, slot,
    { type: "trade", baseSize: 1n, quoteSize: 2n }, { commitment: "finalized" }));
  const projection = projectEvents(new FixtureReplaySource([...confirmed, ...finalized]));
  const confirmedCoverage = projection.streamCoverage.find(c => c.commitment === "confirmed")!;
  const finalizedCoverage = projection.streamCoverage.find(c => c.commitment === "finalized")!;
  assert.deepEqual(confirmedCoverage.window, { from: 50, to: 55 });
  assert.equal(confirmedCoverage.coverage, "partial");
  assert.deepEqual(confirmedCoverage.gaps, [
    { from: 51, to: 51, status: "unknown", coverage: "unknown", source: null, observedAt: null,
      evidence: null, commitment: "confirmed" },
    { from: 53, to: 54, status: "unknown", coverage: "unknown", source: null, observedAt: null,
      evidence: null, commitment: "confirmed" },
  ]);
  assert.equal(confirmedCoverage.missingSlots, 3);
  assert.deepEqual(finalizedCoverage.gaps, []);
  assert.equal(finalizedCoverage.coverage, "partial");
  const track = projection.projects.get(confirmed[0]!.projectId)!.confirmed;
  assert.deepEqual(value(track.tradeHistory).map(trade => trade.slot), [50, 52, 55]);
  assert.equal(track.stage.status, "unknown");
  assert.equal(track.risk.status, "unknown");
});

test("events tied on slot and index have deterministic id order independent of fixture order", () => {
  const trade = { type: "trade", baseSize: 1n, quoteSize: 2n } as const;
  const alpha = fixture("a-tie", 11, trade);
  const zeta = fixture("z-tie", 11, trade);
  const indexed = fixture("a-indexed", 11, trade, { index: 1, id: eventId("a-indexed", 1) });
  const earlier = fixture("earlier", 10, trade);
  const events = [indexed, zeta, earlier, alpha];
  const expectedOrder = [earlier.id, alpha.id, zeta.id, indexed.id];
  assert.deepEqual(prepareReplay(events).events.map(event => event.id), expectedOrder);
  assert.deepEqual(prepareReplay([...events].reverse()).events.map(event => event.id), expectedOrder);
  const projected = projectEvents(new FixtureReplaySource(events));
  const reversed = projectEvents(new FixtureReplaySource([...events].reverse()));
  assert.deepEqual(reversed, projected);
  const track = projected.projects.get(alpha.projectId)!.confirmed;
  assert.deepEqual(value(track.tradeHistory).map(trade => trade.value.id), expectedOrder);
});

test("a slot from another fixture chain does not cover a local replay gap", () => {
  const localA = fixture("local-first", 20, { type: "stage", stage: "published" });
  const localB = fixture("local-later", 22, { type: "stage", stage: "curve-trading" });
  const dev = fixture("dev-other", 21, { type: "stage", stage: "published" },
    { chain: "solana-devnet", projectId: "project-dev" });
  const result = projectEvents(new FixtureReplaySource([localA, dev, localB]));
  const localWindow = result.streamCoverage.find(c => c.chain === "solana-localnet")!;
  assert.deepEqual(localWindow.gaps.map(gap => [gap.from, gap.to, gap.status]), [[21, 21, "unknown"]]);
  assert.equal(localWindow.missingSlots, 1);
  assert.equal(result.streamCoverage.find(c => c.chain === "solana-devnet")!.coverage, "partial");
});
