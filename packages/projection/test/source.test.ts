import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  // Legacy records still replay under their exact qualified identity, including mixed-format retries.
  const legacy = {...first, id: eventId(first.signature, first.index)};
  assert.equal(first.id, "duplicate:pumpfun:trade:0");
  assert.deepEqual(prepareReplay([legacy]).events, [first]);
  assert.deepEqual(projectEvents(new FixtureReplaySource([legacy, duplicate, later])), clean);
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

test("unknown transaction positions use deterministic signature/ordinal replay order, not chain chronology", () => {
  const trade = { type: "trade", baseSize: 1n, quoteSize: 2n } as const;
  const alpha = fixture("a-tie", 11, trade);
  const zeta = fixture("z-tie", 11, trade);
  const indexed = fixture("a-indexed", 11, trade, { index: 1 });
  const earlier = fixture("earlier", 10, trade);
  const events = [indexed, zeta, earlier, alpha];
  // AUD-016: within a slot without transaction positions, signature precedes occurrence ordinal.
  const expectedOrder = ["earlier:pumpfun:trade:0", "a-indexed:pumpfun:trade:1", "a-tie:pumpfun:trade:0", "z-tie:pumpfun:trade:0"];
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

test("fixture replay rejects sparse snapshots instead of accepting missing events", () => {
  const valid = fixture("present-entry", 8, {type: "stage", stage: "published"});
  const sparse = [valid];
  sparse.length = 2;
  assert.throws(() => new FixtureReplaySource(sparse), /explicit project identity/);
  assert.throws(() => new FixtureReplaySource(new Array<FixtureEvent>(1)), /explicit project identity/);
  assert.throws(() => prepareReplay(sparse), /explicit project identity/);
  assert.throws(() => projectEvents({synthetic: true, read: () => sparse}), /explicit project identity/);
  for (const malformed of [{}, {length: 0}, "", null]) {
    assert.throws(() => new FixtureReplaySource(malformed as unknown as FixtureEvent[]));
  }
  // An explicitly empty replay, unlike a missing entry, is valid.
  assert.deepEqual(new FixtureReplaySource([]).read(), []);
  assert.deepEqual(prepareReplay([]), {events: [], streamCoverage: []});
});

test("prepareReplay and custom sources reject malformed envelope entries before reporting coverage", () => {
  const valid = fixture("valid-entry", 8, {type: "stage", stage: "published"});
  for (const malformed of [
    {...valid, slot: -1}, {...valid, slot: NaN}, {...valid, slot: 1.5},
    {...valid, slot: Number.MAX_SAFE_INTEGER + 1},
    {...valid, index: Infinity}, {...valid, blockTime: 8_640_000_000_001},
    {...valid, observedAt: "2026-12-03T00:00:00+00:00"},
    {...valid, observedAt: "2026-02-30T00:00:00.000Z"},
    undefined, null, 0, "not an event",
  ]) {
    const invalid = malformed as FixtureEvent;
    assert.throws(() => new FixtureReplaySource([invalid]));
    assert.throws(() => prepareReplay([invalid]));
    assert.throws(() => projectEvents({synthetic: true, read: () => [invalid]}));
  }
  // A retry is not a license to bypass validation of a malformed observation.
  const malformedRetry = {...valid, payload: {type: "stage", stage: "not-a-stage"}} as unknown as FixtureEvent;
  assert.throws(() => prepareReplay([valid, malformedRetry]), /Invalid fixture payload/);
  assert.throws(() => projectEvents({synthetic: true, read: () => [valid, malformedRetry]}), /Invalid fixture payload/);
});

test("fixture replay rejects malformed payload forms without coercing missing or invalid data", () => {
  const account = fixture("account-form", 10, {type: "account", accountKind: "curve", address: "curve", dataHex: "ff"});
  const trade = fixture("trade-form", 11, {type: "trade", baseSize: 0n, quoteSize: 9_007_199_254_740_993n});
  const migration = fixture("migration-form", 12, {type: "migration", fromCurve: "curve"}, {pool: "pool"});
  const holders = fixture("holders-form", 13, {type: "holders", snapshotReference: "snapshot", accounts: []});
  const stage = fixture("stage-form", 9, {type: "stage", stage: "published"});
  const pumpTrade = fixture("pump-trade-form", 14, {type: "pump-trade", dataHex: "ff"});
  const malformed = [
    {...stage, payload: null}, {...stage, payload: {type: "stage", stage: "graduated"}},
    {...stage, payload: {type: "unknown"}}, {...stage, payload: {}},
    ...["", "f", "ff0", "ffxx", " ff", "0xff", "ff\n"].map(dataHex => (
      {...account, payload: {...account.payload, dataHex}}
    )),
    {...account, payload: {...account.payload, accountKind: "unknown"}},
    {...account, payload: {...account.payload, address: " "}},
    ...[-1n, 0, "0", undefined].map(baseSize => ({...trade, payload: {...trade.payload, baseSize}})),
    ...[-1n, 1, "1", undefined].map(quoteSize => ({...trade, payload: {...trade.payload, quoteSize}})),
    ...[-0.1, NaN, Infinity, "1", null].map(price => ({...trade, payload: {...trade.payload, price}})),
    {...trade, payload: {...trade.payload, side: "unknown"}},
    // Keep the envelope id consistent so these still exercise the payload-kind guard, not the identity guard.
    {...trade, kind: "launch", id: eventId(trade.signature, trade.index, trade.source, "launch")},
    {...pumpTrade, kind: "launch", id: eventId(pumpTrade.signature, pumpTrade.index, pumpTrade.source, "launch")},
    {...pumpTrade, payload: {...pumpTrade.payload, dataHex: "f"}},
    {...migration, kind: "trade", id: eventId(migration.signature, migration.index, migration.source, "trade")},
    {...migration, pool: undefined}, {...migration, pool: "curve"},
    {...holders, payload: {...holders.payload, snapshotReference: ""}},
    {...holders, payload: {...holders.payload, accounts: null}},
  ];
  for (const event of malformed) {
    assert.throws(() => new FixtureReplaySource([event as FixtureEvent]), /fixture payload/i);
  }
  assert.deepEqual(new FixtureReplaySource([trade]).read()[0]!.payload, trade.payload);
});

test("fixture replay detaches nested holder rows as well as the outer payload", () => {
  const row = {address: "token-account", amount: "9007199254740993"};
  const accounts = [row];
  const event = fixture("holder-detached", 9, {type: "holders", snapshotReference: "holder-snapshot", accounts});
  const source = new FixtureReplaySource([event]);
  row.amount = "0";
  accounts.push({address: "another-account", amount: "1"});
  const captured = source.read()[0]!.payload;
  assert.equal(captured.type, "holders");
  assert.deepEqual(captured.accounts, [{address: "token-account", amount: "9007199254740993"}]);
  Object.assign(captured.accounts[0]!, {amount: "10"});
  assert.deepEqual(source.read()[0]!.payload, {
    type: "holders", snapshotReference: "holder-snapshot",
    accounts: [{address: "token-account", amount: "9007199254740993"}],
  });
});

test("slot gaps use exact safe-integer endpoints and never expand a large gap into events", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const first = fixture("zero-slot", 0, {type: "stage", stage: "published"});
  const last = fixture("max-slot-index", 0, {type: "stage", stage: "published"}, {
    slot: max, index: max,
    blockTime: 8_640_000_000_000,
  });
  const replay = prepareReplay(new FixtureReplaySource([last, first]).read());
  assert.deepEqual(replay.events, [first, last]);
  assert.deepEqual(replay.streamCoverage, [{
    chain: first.chain, commitment: first.commitment,
    window: {from: 0, to: max}, coverage: "partial",
    gaps: [{
      from: 1, to: max - 1, status: "unknown", coverage: "unknown", source: null,
      observedAt: null, evidence: null, commitment: first.commitment,
    }],
    missingSlots: max - 1,
  }]);
});

test("bounded replay coverage property: missing slots equal the unobserved in-window slots in each partition", () => {
  // Exhaustive six-slot subsets, including empty and single-slot windows; differing masks
  // have overlapping ids across both chain and commitment partitions.
  for (let mask = 0; mask < 64; mask++) {
    const partitions = [
      ["solana-localnet", "confirmed", mask],
      ["solana-localnet", "finalized", mask ^ 63],
      ["solana-devnet", "confirmed", ((mask << 1) | (mask >> 5)) & 63],
      ["solana-devnet", "finalized", 63],
    ] as const;
    const events = partitions.flatMap(([chain, commitment, bits]) =>
      Array.from({length: 6}, (_, n) => n).filter(n => (bits & (1 << n)) !== 0)
        .flatMap(n => [0, 1].map(index => fixture("subset-" + n, n + 100,
          {type: "stage", stage: "published"}, {
            chain, commitment, projectId: chain, index,
          }))));
    const canonical = prepareReplay(events);
    const retries = events.map(event => ({
      ...event, slot: event.slot + 100, payload: {type: "stage", stage: "draft"} as const,
    }));
    // The first observation wins even when a retry has different slot metadata.
    assert.deepEqual(prepareReplay([...events].reverse().concat(retries)), canonical);
    assert.equal(canonical.events.length, events.length);
    assert.equal(canonical.streamCoverage.length, partitions.filter(([, , bits]) => bits !== 0).length);
    for (const [chain, commitment, bits] of partitions) {
      const observed = Array.from({length: 6}, (_, n) => n + 100)
        .filter((_, n) => (bits & (1 << n)) !== 0);
      const coverage = canonical.streamCoverage.find(c => c.chain === chain && c.commitment === commitment);
      if (observed.length === 0) {
        assert.equal(coverage, undefined);
        continue;
      }
      assert.ok(coverage);
      const from = observed[0]!;
      const to = observed[observed.length - 1]!;
      assert.deepEqual(coverage.window, {from, to});
      assert.equal(coverage.coverage, "partial");
      const missing = Array.from({length: to - from + 1}, (_, n) => from + n)
        .filter(slot => !observed.includes(slot));
      const actualMissing = coverage.gaps.flatMap(gap => {
        assert.equal(gap.status, "unknown");
        assert.equal(gap.coverage, "unknown");
        assert.equal(gap.evidence, null);
        assert.equal(gap.commitment, commitment);
        return Array.from({length: gap.to - gap.from + 1}, (_, n) => gap.from + n);
      });
      assert.deepEqual(actualMissing, missing);
      assert.equal(coverage.missingSlots, missing.length);
    }
  }
});

test("a torn fixture store line never becomes an observed event or complete coverage", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-projection-torn-"));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, "torn.synthetic.jsonl");
  const store = new FileEventStore(path);
  const valid = fixture("persisted", 8, {type: "stage", stage: "published"});
  store.append([valid]);
  appendFileSync(path, '{"synthetic":true,"slot":9,');
  const before = readFileSync(path);
  const source = FixtureReplaySource.fromStores(new FileEventStore(path));
  assert.deepEqual(source.read(), [valid]);
  const projection = projectEvents(source);
  assert.deepEqual(projection.streamCoverage, [{
    chain: valid.chain, commitment: valid.commitment,
    window: {from: 8, to: 8}, coverage: "partial", gaps: [], missingSlots: 0,
  }]);
  const track = projection.projects.get(valid.projectId)!.confirmed;
  assert.equal(track.tradeHistory.status, "unknown");
  assert.equal(track.risk.status, "unknown");
  assert.deepEqual(track.evidenceReferences.map(ref => ref.value.id), [valid.id]);
  assert.deepEqual(readFileSync(path), before);
});

test("custom source snapshots and direct replay require an event array, even if another iterable is empty", () => {
  for (const nonArray of ["", new Set<FixtureEvent>()]) {
    const malformed = nonArray as unknown as FixtureEvent[];
    assert.throws(() => projectEvents({synthetic: true, read: () => malformed}), /fixture event array/);
    assert.throws(() => prepareReplay(malformed), /fixture event array/);
  }
});

test("read-only fixture store adapter preserves accepted rows and partial diagnostics across repeated reload", t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-projection-reload-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "replay.synthetic.jsonl");
  const valid = fixture("synthetic-persisted-event", 8, { type: "stage", stage: "published" });
  new FileEventStore(path).append([valid]);
  const row = readFileSync(path);
  appendFileSync(path, row); // an exact persisted replay
  appendFileSync(path, "{}\n{"); // malformed complete row and incomplete tail
  const before = readFileSync(path);
  const reopened = new FileEventStore(path);
  assert.equal(reopened.historyStatus().malformedRows, 2);
  assert.equal(reopened.historyStatus().unknownExtent, true);
  const source = FixtureReplaySource.fromStores(reopened);
  const detached = source.read();
  assert.deepEqual(detached, [valid]);
  Reflect.set(detached[0]!.payload, "stage", "draft");
  assert.deepEqual(source.read(), [valid]);
  const projection = projectEvents(source);
  assert.deepEqual(projection, projectEvents(FixtureReplaySource.fromStores(new FileEventStore(path))));
  assert.equal(projection.streamCoverage[0]!.coverage, "partial");
  assert.deepEqual(readFileSync(path), before);
});
