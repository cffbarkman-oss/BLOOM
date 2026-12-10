import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { eventId } from "@bark/stream";
import { canonicalReplayHash, scanReplayJournal } from "../src/replay-journal.js";

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-replay-journal-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
function fixture(signature: string, slot: number, overrides: Record<string, unknown> = {}) {
  return {
    synthetic: true, id: eventId(signature, 0, "pumpfun", "trade"), signature, slot, index: 0,
    blockTime: 1800000000 + slot, kind: "trade", source: "pumpfun", mint: "replay-mint",
    projectId: "replay-project", chain: "solana-localnet", programId: PUMP_PROGRAM_ID.toString(),
    commitment: "finalized", observedAt: "2027-01-15T08:00:00.000Z",
    payload: {type: "trade", baseSize: "9007199254740993", quoteSize: "100"},
    ...overrides,
  };
}
function line(value: unknown): string { return JSON.stringify(value) + "\n"; }
function journal(t: TestContext, rows: readonly unknown[]): string {
  const path = join(directory(t), "journal.synthetic.jsonl");
  writeFileSync(path, rows.map(line).join(""));
  return path;
}

test("journal retry and enrichment preserve distinct commitment tracks", t => {
  const first = fixture("event-a", 2);
  const legacy = {...first, id: "event-a:0"};
  const enriched = {...first, transactionIndex: 7};
  const retry = {...enriched, observedAt: "2027-01-15T09:00:00.000Z"};
  const confirmed = {...first, commitment: "confirmed"};
  const path = journal(t, [legacy, confirmed, enriched, retry, retry]);
  const before = readFileSync(path);
  const scan = scanReplayJournal(path, 2, 2);
  assert.deepEqual(scan.counts, {rows: 5, accepted: 2, duplicates: 2, enriched: 1, malformed: 0, conflicts: 0, outsideRange: 0});
  assert.equal(scan.partitions.length, 2);
  assert.notEqual(scan.partitions[0]!.hash, scan.partitions[1]!.hash);
  const row = scan.events.find(e => e.commitment === "finalized")!;
  assert.deepEqual(row.payload, {type: "trade", baseSize: 9007199254740993n, quoteSize: 100n});
  assert.equal(row.transactionIndex, 7);
  assert.equal(row.observedAt, first.observedAt);
  assert.equal(scan.orderingUncertain, true);
  assert.equal(scan.coverage, "unknown");
  assert.deepEqual(scan.gaps, []);
  assert.deepEqual(readFileSync(path), before);
});

test("journal contradictions retain first occurrence and both implicated slots", t => {
  const first = fixture("event-a", 1);
  const bad = {...first, slot: 3, programId: "changed-program", transactionIndex: 9};
  // Full-file reconciliation detects a conflict even across the requested range boundary.
  const path = journal(t, [first, bad, fixture("event-b", 4)]);
  const scan = scanReplayJournal(path, 2, 4);
  assert.equal(scan.counts.conflicts, 1);
  assert.equal(scan.counts.accepted, 1);
  assert.equal(scan.counts.outsideRange, 1);
  assert.equal(scan.events[0]!.signature, "event-b");
  assert.deepEqual(scan.conflicts[0]!.fields, ["/programId", "/slot"]);
  assert.equal(scan.conflicts[0]!.firstSlot, 1);
  assert.equal(scan.conflicts[0]!.incomingSlot, 3);
  assert.equal(scan.partitions.find(p => p.programId === "changed-program")!.count, 0);
  assert.deepEqual(scan.gaps, [{from: 2, to: 4}]);
  const full = scanReplayJournal(path, 1, 4);
  assert.equal(full.events.find(row => row.signature === "event-a")!.transactionIndex, undefined);
});

test("corrupt rows and unterminated JSON remain explicit diagnostics", t => {
  const path = journal(t, []);
  const noMark = {...fixture("no-mark", 3), synthetic: false};
  writeFileSync(path, Buffer.concat([
    Buffer.from(line(fixture("sound-a", 1)) + "{bad-json}\n" + line(noMark) +
      line(fixture("unsafe-amount", 3, {payload: {type:"trade", baseSize: 9007199254740992, quoteSize: "10"}}))),
    Buffer.from([0xff, 10]),
    Buffer.from(line(fixture("sound-b", 5)) + JSON.stringify(fixture("torn", 6))),
  ]));
  const before = readFileSync(path);
  const scan = scanReplayJournal(path, 1, 6);
  assert.deepEqual(scan.malformedLines, [2, 3, 4, 5, 7]);
  assert.deepEqual(scan.events.map(e => e.signature), ["sound-a", "sound-b"]);
  assert.equal(scan.unknownExtent, true);
  assert.equal(scan.counts.malformed, 5);
  assert.deepEqual(scan.gaps, [{from: 2, to: 4}, {from: 6, to: 6}]);
  assert.deepEqual(readFileSync(path), before);
});

test("partition gaps include boundaries; sparse partitions cannot mask one another", t => {
  const path = journal(t, [
    fixture("event-a", 3, {programId: "program-a"}),
    fixture("event-b", 4, {programId: "program-b"}),
    fixture("event-c", 5, {programId: "program-a"}),
  ]);
  const scan = scanReplayJournal(path, 2, 6);
  const p = scan.partitions.find(x => x.programId === "program-a")!;
  assert.deepEqual(p.gaps, [{from: 2, to: 2}, {from: 4, to: 4}, {from: 6, to: 6}]);
  assert.deepEqual(p.backfill, [{from: 2, to: 2, slots: 1}, {from: 4, to: 4, slots: 1}, {from: 6, to: 6, slots: 1}]);
  assert.deepEqual(scan.gaps, [{from: 2, to: 6}]);
  assert.deepEqual(scan.backfill, [{from: 2, to: 6, slots: 5}]);
});

test("sidecar conflicts, quarantine and pending evidence cannot become healthy coverage", t => {
  const path = journal(t, [fixture("event-a", 1), fixture("event-b", 2)]);
  writeFileSync(path + ".history-gaps.jsonl", line({synthetic: true, source:"pumpfun", slot: 1,
    reason:"conflicting-occurrence", occurrenceId:"event-a:pumpfun:trade:0", conflictFields:["/payload"]}));
  writeFileSync(path + ".decode-failures.jsonl", line({synthetic: true, source:"pumpfun", slot: 2,
    reason:"decode-error", attempts: 2, signature:"decode-failed"}) + "broken\n");
  writeFileSync(path + ".pending.json", JSON.stringify([{synthetic: true, source:"pumpfun", slot: null, reason:"unpersisted-batch"}]));
  const scan = scanReplayJournal(path, 1, 2);
  assert.deepEqual(scan.gaps, [{from: 1, to: 2}]);
  assert.equal(scan.unknownExtent, true);
  assert.equal(scan.sidecars[0]!.evidence[0]!.occurrenceId, "event-a:pumpfun:trade:0");
  assert.equal(scan.sidecars[1]!.malformed, 1);
  assert.equal(scan.sidecars[2]!.evidence[0]!.slot, null);
  assert.deepEqual(scan.partitions[0]!.gaps, scan.gaps);
});

test("unreadable or absent sidecars are not known-empty sources", t => {
  const path = journal(t, [fixture("event-a", 1)]);
  symlinkSync(path, path + ".pending.json");
  const scan = scanReplayJournal(path, 1, 1);
  assert.equal(scan.unknownExtent, true);
  assert.deepEqual(scan.sidecars.map(s => ({status: s.status, count: s.count})), [
    {status:"absent", count:null}, {status:"absent", count:null}, {status:"unavailable", count:null},
  ]);
});

test("empty journal retains unknown extent and bounded gap plan", t => {
  const path = journal(t, []);
  const scan = scanReplayJournal(path, 0, Number.MAX_SAFE_INTEGER);
  assert.equal(scan.unknownExtent, true);
  assert.deepEqual(scan.gaps, [{from: 0, to: Number.MAX_SAFE_INTEGER}]);
  assert.equal(scan.backfill, null);
  const max = scanReplayJournal(path, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(max.backfill, [{from:Number.MAX_SAFE_INTEGER,to:Number.MAX_SAFE_INTEGER,slots:1}]);
});

test("journal refuses absent paths and file aliases", t => {
  const dir = directory(t);
  const path = join(dir, "events.synthetic.jsonl");
  assert.throws(() => scanReplayJournal(path, 1, 1), /unavailable/);
  const real = join(dir, "source.jsonl");
  writeFileSync(real, line(fixture("event-a", 1)));
  symlinkSync(real, path);
  assert.throws(() => scanReplayJournal(path, 1, 1), /regular file/);
  assert.throws(() => scanReplayJournal(real, 1, 1), /synthetic/);
  assert.throws(() => scanReplayJournal(path, 2, 1), /interval/);
});

test("replay digests are canonical, typed and insensitive to record key order", () => {
  assert.equal(canonicalReplayHash({a:1n,b:["x"]}), canonicalReplayHash({b:["x"],a:1n}));
  assert.equal(canonicalReplayHash(new Map([["a",1],["b",2]])), canonicalReplayHash(new Map([["b",2],["a",1]])));
  assert.notEqual(canonicalReplayHash({a:1n}), canonicalReplayHash({a:"1"}));
  assert.notEqual(canonicalReplayHash([1,2]), canonicalReplayHash([2,1]));
  assert.notEqual(canonicalReplayHash({a:undefined}), canonicalReplayHash({}));
});
