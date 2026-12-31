/**
 * Live detection and its replay (synthetic, offline).
 *
 * Every mint, event, time and price is a fixture built here. Clocks are plain numbers and the stored capture is
 * a string or a buffer. The detector returns its whole input. Equal results therefore mean equal inputs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { applyRollback, compareEvents, eventId, type EventEnvelope, type EventKind } from "@bark/stream";
import { mulberry32Uint32 } from "../src/bootstrap.js";
import { replayLaunchCapture } from "../src/capture.js";
import { auditJoinedDataset, joinDataset, readStoredMints, renderJoin, type DetectionWindow } from "../src/dataset.js";
import * as evaluation from "../src/index.js";
import type { LabelFile } from "../src/labelling.js";
import { confusionMatrix } from "../src/metrics.js";
import {
  MAX_CAPTURE_BYTES, createCaptureWriter, replayCaptureRecords, resumeCaptureWriter, type CaptureMark,
} from "../src/replay-capture-records.js";
import {
  replayLiveDetection, resumeLiveDetection, startLiveDetection, type Detection, type LiveDetection,
} from "../src/replay-live-detection-window.js";

const START = "{\"kind\":\"capture-start\",\"version\":1}\n";
const POLICY = { windowSeconds: 30, maxEvents: 1_000, maxBytes: 1_000_000 };

const trade = (mint: string, blockTime: number, extra: Record<string, unknown> = {}, payload: Record<string, unknown> = {}): EventEnvelope => {
  const { kind = "trade", signature = "sig" + blockTime, index = 0 } = extra as { kind?: EventKind; signature?: string; index?: number };
  return {
    id: eventId(signature, index, "pumpfun", kind), kind, source: "pumpfun", slot: blockTime * 2, index, blockTime, signature, mint,
    ...extra, payload: { side: "sell", baseSize: "10", quoteSize: "20", trader: "T1", ...payload },
  };
};

/** The sold share of all traded size, plus everything that the detector could see. */
function detect(window: DetectionWindow) {
  const size = (events: readonly EventEnvelope[]): bigint =>
    events.reduce((sum, { payload }) => sum + BigInt((payload as { baseSize: string }).baseSize), 0n);
  const trades = window.events.filter((event) => event.kind === "trade");
  const total = size(trades);
  const sold = size(trades.filter(({ payload }) => (payload as { side: string }).side === "sell"));
  return { score: total === 0n ? null : Number(sold * 100n / total) / 100, seen: JSON.stringify(window) };
}
type Result = ReturnType<typeof detect>;
const times = (window: { result: Result }): number[] =>
  (JSON.parse(window.result.seen) as DetectionWindow).events.map((event) => event.blockTime);

/** The host's side of a live run: it stores every text and keeps every detection. */
function host(live: LiveDetection<Result>, stored = "", found: { detection: Detection<Result>; length: number }[] = []) {
  let text = stored + live.start;
  const append = (more: string): void => { text += more; };
  return {
    text: () => text,
    detections: () => found.map(({ detection }) => detection),
    /** Detections whose mark ends within the first `length` characters. */
    storedBy: (length: number) => found.filter((entry) => entry.length <= length),
    observe(event: object, at: number) {
      const seen = live.observe(event, at);
      append(seen.text);
      return seen.status;
    },
    decide(mint: string, at: number) {
      const { detection, text: line } = live.decide(mint, at);
      append(line);
      // Without its line break the mark is still whole.
      found.push({ detection, length: text.length - 1 });
      return detection;
    },
    lost: (at: number) => append(live.lost(at)),
    resume: (at: number) => append(live.resume(at)),
    retract: (id: string, at: number) => append(live.retract(id, at)),
    end: () => append(live.end()),
  };
}
const begin = (at: number, policy = POLICY) => host(startLiveDetection(policy, at, detect));

/** Lines written by hand and closed with a correct end line, so a refusal is never about the frame. */
function framed(lines: readonly object[]): string {
  const text = START + lines.map((line) => JSON.stringify(line) + "\n").join("");
  const records = lines.filter((line) => !String((line as { kind?: unknown }).kind).startsWith("capture-")).length;
  return text + JSON.stringify({ kind: "capture-end", version: 1, records, sha256: createHash("sha256").update(text).digest("hex") }) + "\n";
}
const OPEN = { kind: "capture-window", at: 100, ...POLICY };

test("late, repeated and unordered events give the replay the live results", () => {
  const live = begin(60);
  assert.equal(live.observe(trade("A", 91), 92), "added");
  assert.equal(live.observe(trade("A", 95, {}, { side: "buy" }), 96), "added");
  assert.equal(live.observe(trade("B", 96), 97), "added");
  assert.equal(live.observe(trade("A", 95, {}, { side: "buy" }), 98), "repeated");
  const early = live.decide("A", 100);
  // It happened before the first decision and arrived after it.
  assert.equal(live.observe(trade("A", 93), 101), "added");
  assert.equal(live.observe(trade("A", 70), 102), "late");
  const later = live.decide("A", 102);
  live.decide("B", 102);
  // Arrived early: its own time is still ahead.
  assert.equal(live.observe(trade("A", 105), 103), "added");
  live.decide("A", 104);
  const last = live.decide("A", 124);
  live.end();

  assert.deepEqual(live.detections().map(times), [[91, 95], [91, 93, 95], [96], [91, 93, 95], [95, 105]]);
  assert.deepEqual([early.result.score, later.result.score], [0.5, 0.66]);
  assert.deepEqual(live.detections().map((detection) => detection.partial), [false, false, false, false, false]);
  assert.deepEqual([last.mint, last.from, last.at, last.events, last.gaps, last.conflicting], ["A", 94, 124, 2, [], 0]);

  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual(replay.capture, { status: "complete", framed: true, records: 7, refused: 0, reason: null });
  assert.deepEqual(replay.detections, live.detections());
  assert.deepEqual(replayLiveDetection(live.text(), detect), replay, "a second replay gives the same");

  // The usual backtest sorts the finished history. It knows the late trade too early and scores the first decision wrong.
  const sorted = begin(60);
  for (const at of [91, 93, 95]) sorted.observe(trade("A", at, {}, at === 95 ? { side: "buy" } : {}), at);
  assert.equal(sorted.decide("A", 100).result.score, 0.66);

  // So the evaluation of the replay equals the evaluation of the live run.
  const matrix = (detections: readonly Detection<Result>[]) => confusionMatrix(
    detections.map(({ mint, at, result }) => ({ id: mint + at, label: mint === "A" ? 1 as const : 0 as const, score: result.score!, at })), 0.6);
  assert.deepEqual(matrix(replay.detections), matrix(live.detections()));
  assert.deepEqual([matrix(replay.detections).truePositives, matrix(replay.detections).falseNegatives], [2, 2]);
});

function permutations<T>(items: readonly T[]): T[][] {
  return items.length < 2 ? [[...items]]
    : items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

test("the same events in live and in replayed order give the same detection", () => {
  // Only a trade must name its token. This event gets its token from its second copy.
  const bare = trade("A", 95, { signature: "x", kind: "liquidity" });
  const { mint: _mint, ...unnamed } = { ...bare, transactionIndex: 3 };
  const legacy = { ...bare, id: "x:0", pool: "P", payload: { trader: "T1", route: { b: 1, a: 2 } } };
  const events: object[] = [
    trade("A", 95, { signature: "y", transactionIndex: 7 }, { side: "buy" }), bare, unnamed, legacy,
    // Two decoders disagree about one more event. One of them names another token.
    trade("A", 97, { signature: "z" }), trade("B", 97, { signature: "z" }),
  ];
  const run = (order: readonly object[]) => {
    const live = begin(60);
    const statuses = order.map((event) => live.observe(event, 98));
    assert.ok(!statuses.includes("refused") && statuses.includes("conflicting"));
    // No decision can use this event before a copy names its token. The caller hears so.
    assert.equal(statuses.includes("unattributed"), order.findIndex((event) => event === unnamed) < Math.min(order.indexOf(bare), order.indexOf(legacy)));
    live.decide("A", 100);
    live.decide("B", 100);
    live.end();
    assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
    return live.detections();
  };
  const inChainOrder = run([...events].sort((a, b) => compareEvents(a as EventEnvelope, b as EventEnvelope)));
  const [a, b] = inChainOrder as [Detection<Result>, Detection<Result>];
  // The merged copy knows its place in the block, so it comes first.
  assert.deepEqual((JSON.parse(a.result.seen) as DetectionWindow).events.map((event) => [event.id, event.transactionIndex, event.pool]), [
    ["x:pumpfun:liquidity:0", 3, "P"], ["y:pumpfun:trade:0", 7, undefined],
  ]);
  assert.deepEqual([a.conflicting, a.partial, b.events, b.conflicting, b.partial], [1, true, 0, 1, true]);
  let orders = 0;
  for (const order of permutations(events)) {
    orders += 1;
    assert.deepEqual(run(order), inChainOrder);
  }
  assert.equal(orders, 720);
});

test("a capture cut at any byte resumes with a reported hole and stays partial", () => {
  const live = begin(60);
  live.observe(trade("A", 95, {}, { note: "h\u00e9llo \u{1f436}" }), 96);
  live.decide("A", 97);
  live.observe(trade("A", 96), 98);
  live.observe(trade("A", 94), 99);
  live.decide("A", 99);
  live.end();
  const bytes = Buffer.from(live.text(), "utf8");
  const labels: LabelFile = { problems: [], records: [
    { mint: "A", verdict: "rug", verifier: "synthetic", labelledAt: "2026-12-30T00:00:00Z", notes: "synthetic", evidence: [] },
  ] };
  const opened = live.text().indexOf("\n", START.length);
  let resumed = 0;
  let kept = 0;
  for (let length = 1; length < bytes.length - 1; length += 1) {
    const stored = bytes.subarray(0, length).toString("utf8");
    // Before anyone resumes it, a cut capture gives nothing.
    assert.deepEqual(replayLiveDetection(stored, detect).detections, [], "cut at " + length);
    if (length < opened) {
      assert.throws(() => resumeLiveDetection(stored, 110, detect), /only a framed capture|no detection window/, "cut at " + length);
      continue;
    }
    const next = resumeLiveDetection(stored, 110, detect);
    // The host does with its file exactly what the contract says.
    const prefix = bytes.subarray(0, next.keepBytes).toString("utf8");
    assert.ok(stored.startsWith(prefix), "cut at " + length);
    const clock = JSON.parse(prefix.trimEnd().split("\n").filter((line) => line.includes("\"at\":")).at(-1)!) as { at: number };
    const again = host(next, prefix, live.storedBy(prefix.length));
    kept += again.detections().length;
    const inside = again.decide("A", 120);
    assert.deepEqual(inside.gaps, [{ cause: "missed", from: Math.max(clock.at, 90), to: 110 }], "cut at " + length);
    // An event from inside the hole arrives after all. The hole stays: others may be missing too.
    again.observe(trade("A", 105), 121);
    const filled = again.decide("A", 130);
    assert.deepEqual([filled.partial, times(filled)], [true, [105]], "cut at " + length);
    // Once the window has moved past the hole, a decision is whole again. The capture is not.
    const after = again.decide("A", 140);
    assert.deepEqual([after.partial, after.gaps], [false, []], "cut at " + length);
    again.end();
    const replay = replayLiveDetection(again.text(), detect);
    assert.equal(replay.capture.status, "partial", "cut at " + length);
    assert.match(replay.capture.reason!, /^line \d+: the capture was interrupted$/);
    assert.deepEqual(replay.detections, again.detections(), "cut at " + length);
    const dataset = readStoredMints(again.text());
    assert.deepEqual([dataset.mints, dataset.malformed], [[], 1], "cut at " + length);
    const audit = auditJoinedDataset(joinDataset(dataset, labels), 0);
    assert.match(audit.blockers[0]!, /^store capture partial: line \d+: the capture was interrupted$/);
    resumed += 1;
  }
  assert.ok(resumed > 700 && kept > 700, "the loop resumed " + resumed + " captures with " + kept + " earlier detections");
});

/** What a decision may use, worked out from the whole history on each call. It shares no code with the package. */
function model(history: readonly { event: EventEnvelope; at: number }[], mint: string, from: number, at: number) {
  const copies: Record<string, EventEnvelope[]> = {};
  for (const { event } of history) {
    if (event.blockTime > from && event.blockTime <= at) (copies[event.signature] ??= []).push(event);
  }
  const usable: EventEnvelope[] = [];
  let conflicting = 0;
  for (const group of Object.values(copies)) {
    const all = (name: "trader" | "baseSize") => new Set(group.map((event) => (event.payload as Record<string, unknown>)[name]).filter((value) => value !== undefined));
    const mints = new Set(group.map((event) => event.mint));
    if (!mints.has(mint)) continue;
    if (mints.size > 1 || all("trader").size > 1 || all("baseSize").size > 1) conflicting += 1;
    else usable.push(group[0]!);
  }
  return { ids: usable.sort((a, b) => a.slot - b.slot || (a.signature < b.signature ? -1 : 1)).map((event) => event.signature), conflicting };
}

test("random runs with stops and restarts match the replay and an independent model", () => {
  let decisions = 0;
  let partial = 0;
  let conflicts = 0;
  let restarts = 0;
  let late = 0;
  let ahead = 0;
  let rolledBack = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const next = mulberry32Uint32(seed);
    const roll = (sides: number): number => next() % sides;
    const small = seed % 3 === 0;
    const policy = { ...POLICY, windowSeconds: 20, ...(small ? { maxEvents: 6 } : {}) };
    let clock = 1_000;
    let run = begin(clock, policy);
    // Entries count only while their lines are stored. A stop removes what the file lost.
    let history: { event: EventEnvelope; at: number; length: number; goneAt?: number }[] = [];
    // Every stored retraction keeps the capture partial, even one for an unknown event.
    let retractions: number[] = [];
    let holes: { from: number; to: number; length: number }[] = [{ from: 0, to: clock, length: 0 }];
    let lostAt: number | null = null;
    const past: EventEnvelope[] = [];
    for (let step = 0; step < 90; step += 1) {
      clock += roll(3);
      const action = roll(21);
      if (action < 12) {
        const copy = roll(3) === 0 && past.length > 0 ? past[roll(past.length)]! : undefined;
        const time = clock - roll(roll(5) === 0 ? 30 : 6) + roll(2);
        const event = copy === undefined ? trade("M" + roll(2), time, { signature: "s" + seed + "n" + step }, { baseSize: String(1 + roll(9)) })
          : roll(6) === 0 ? { ...copy, payload: { ...copy.payload as object, baseSize: "77" } }
            : roll(6) === 0 ? { ...copy, mint: "M" + roll(2) } : structuredClone(copy);
        past.push(event);
        const status = run.observe(event, clock);
        if (status === "late") late += 1;
        else history.push({ event, at: clock, length: run.text().length - 1 });
      } else if (action < 17) {
        const mint = "M" + roll(2);
        const detection = run.decide(mint, clock);
        const from = clock - policy.windowSeconds;
        const expected = model(history.filter((entry) => entry.goneAt === undefined), mint, from, clock);
        const missing: boolean = holes.some((hole) => hole.to > from) || lostAt !== null;
        const seen = (JSON.parse(detection.result.seen) as DetectionWindow).events.map((event) => event.signature);
        if (!small) {
          assert.deepEqual([seen, detection.conflicting], [expected.ids, expected.conflicting], "seed " + seed + " step " + step);
          assert.equal(detection.partial, missing || expected.conflicting > 0, "seed " + seed + " step " + step);
        } else if (seen.length < expected.ids.length) {
          // A small window may hold less, but it says so.
          assert.ok(detection.gaps.some((gap) => gap.cause === "evicted"), "seed " + seed + " step " + step);
        }
        decisions += 1;
        if (detection.partial) partial += 1;
        conflicts += detection.conflicting;
      } else if (action === 17) {
        if (lostAt === null) { run.lost(clock); lostAt = clock; }
        else { run.resume(clock); holes.push({ from: lostAt, to: clock, length: run.text().length }); lostAt = null; }
      } else if (action === 18) {
        const time = clock - 10 + roll(40);
        assert.equal(run.observe({ ...trade("M0", time), slot: -1 }, clock), "refused");
        const to = Math.min(Math.max(clock, time), clock + policy.windowSeconds);
        if (to > clock) ahead += 1;
        holes.push({ from: Math.min(clock, time), to, length: run.text().length - 1 });
      } else if (action === 19) {
        // The chain drops a recent event, an old one or one that never arrived.
        const { id } = roll(4) > 0 && past.length > 0 ? past[past.length - 1 - roll(Math.min(past.length, 12))]! : { id: "never:pumpfun:trade:" + step };
        run.retract(id, clock);
        const length = run.text().length - 1;
        for (const entry of history) {
          if (entry.event.id !== id || entry.goneAt !== undefined) continue;
          entry.goneAt = length;
          if (entry.event.blockTime > clock - policy.windowSeconds) rolledBack += 1;
        }
        retractions.push(length);
      } else if (roll(2) === 0) {
        // The process dies. Its file keeps everything, or loses at most the last 300 characters.
        const text = run.text();
        const stored = text.slice(0, text.length - roll(300));
        if (!stored.includes("\n", START.length)) continue;
        const resumed = resumeLiveDetection(stored, clock += roll(4), detect);
        const prefix = Buffer.from(stored, "utf8").subarray(0, resumed.keepBytes).toString("utf8");
        // A retraction that the file lost never happened, so its event is back.
        history = history.filter((entry) => entry.length <= prefix.length)
          .map(({ goneAt, ...entry }) => (goneAt === undefined || goneAt > prefix.length ? entry : { ...entry, goneAt }));
        retractions = retractions.filter((length) => length <= prefix.length);
        holes = holes.filter((entry) => entry.length <= prefix.length);
        run = host(resumed, prefix, run.storedBy(prefix.length));
        // The resume mark covers the arrivals in the lost end.
        holes.push({ from: 0, to: clock, length: 0 });
        lostAt = null;
        restarts += 1;
      }
    }
    run.end();
    const replay = replayLiveDetection(run.text(), detect);
    assert.ok(replay.capture.status === "complete" || replay.capture.status === "partial");
    assert.equal(replay.capture.status === "complete", holes.length === 1 && lostAt === null && retractions.length === 0, "seed " + seed);
    assert.deepEqual(replay.detections, run.detections(), "seed " + seed);
  }
  for (const [name, count] of Object.entries({ decisions, partial, whole: decisions - partial, conflicts, restarts, late, ahead, rolledBack })) {
    assert.ok(count > 100, name + " happened only " + count + " times");
  }
});

test("a complete live capture is a valid store for the dataset join too", () => {
  const events = [trade("A", 95), trade("B", 96), trade("A", 93), trade("A", 95), trade("A", 60, { kind: "launch" })];
  const live = begin(60);
  for (const [at, event] of events.entries()) live.observe(event, 100 + at);
  live.decide("A", 105);
  live.end();
  const plain = readStoredMints(events.map((event) => JSON.stringify(event) + "\n").join(""));
  const stored = readStoredMints(live.text());
  assert.deepEqual(stored.mints, [{ mint: "A", trades: 2, lastTradeAt: 95 }, { mint: "B", trades: 1, lastTradeAt: 96 }]);
  assert.deepEqual(stored, { ...plain, capture: { status: "complete", framed: true, records: 5, refused: 0, reason: null } });
  const labels: LabelFile = { problems: [], records: ["A", "B"].map((mint) => (
    { mint, verdict: "rug" as const, verifier: "synthetic", labelledAt: "2026-12-30T00:00:00Z", notes: "synthetic", evidence: [] })) };
  const join = joinDataset(stored, labels);
  assert.deepEqual([join.rows.length, join.malformedStoreLines], [2, 0]);
  assert.equal(auditJoinedDataset(join, 0).capture, "complete");

  // The same run with one lost connection supplies no row. The report says why.
  const holed = begin(60);
  for (const [at, event] of events.entries()) holed.observe(event, 100 + at);
  holed.lost(105);
  holed.resume(106);
  holed.end();
  const refused = joinDataset(readStoredMints(holed.text()), labels);
  assert.deepEqual([refused.rows, refused.labelsWithRejectedTrades, refused.malformedStoreLines], [[], ["A", "B"], 1]);
  const report = renderJoin(refused, "events", "labels");
  assert.match(report, /\n {2}store capture {3}partial, line 13: the feed was lost\n[^]*partial data[^]*holds only in a partial capture:\n {4}A\n {4}B$/);
  assert.deepEqual(replayLiveDetection(holed.text(), detect).detections, []);
});

test("a hole is reported from its start until the window has passed it", () => {
  const live = begin(100);
  // The capture began inside this window.
  assert.deepEqual(live.decide("A", 120).gaps, [{ cause: "not-started", from: 90, to: 100 }]);
  assert.deepEqual(live.decide("A", 129.5).gaps, [{ cause: "not-started", from: 99.5, to: 100 }]);
  assert.deepEqual(live.decide("A", 130).gaps, []);
  live.lost(140);
  // Half the feed may still work. What it delivers counts, and the decision is partial anyway.
  live.observe(trade("A", 141), 142);
  const during = live.decide("A", 145);
  assert.deepEqual([during.events, during.partial, during.gaps], [1, true, [{ cause: "missed", from: 140, to: 145 }]]);
  // A second loss does not shorten the first one.
  live.lost(146);
  assert.deepEqual(live.decide("A", 147).gaps, [{ cause: "missed", from: 140, to: 147 }]);
  live.resume(150);
  assert.deepEqual(live.decide("A", 175).gaps, [{ cause: "missed", from: 145, to: 150 }]);
  assert.deepEqual(live.decide("A", 180).gaps, []);
  // Without a loss notice, everything since the last known time is in doubt.
  live.resume(185);
  assert.deepEqual(live.decide("A", 190).gaps, [{ cause: "missed", from: 180, to: 185 }]);
  live.observe(trade("A", 100), 200);
  live.resume(210);
  assert.deepEqual(live.decide("A", 211).gaps, [{ cause: "missed", from: 181, to: 185 }, { cause: "missed", from: 200, to: 210 }]);
  live.lost(212);
  live.end();
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual([replay.capture.status, replay.detections], ["partial", live.detections()]);
});

test("unusable provider data is recorded as missing and does not stop the run", () => {
  let reads = 0;
  const once = { ...trade("A", 95, { signature: "once" }), get mint() { reads += 1; return reads === 1 ? "A" : "B"; } };
  const cyclic: Record<string, unknown> = { ...trade("A", 95) };
  cyclic.payload = cyclic;
  const nested = (levels: number): unknown => {
    let value: unknown = 1;
    for (let level = 0; level < levels; level += 1) value = { value };
    return value;
  };
  const bad: Array<[unknown, RegExp]> = [
    [null, /JSON object/], [[], /JSON object/], ["text", /JSON object/], [cyclic, /JSON object/], [{ ...trade("A", 95), slot: 1n }, /JSON object/],
    [{ ...trade("A", 95), get mint(): string { throw new Error("getter"); } }, /JSON object/],
    [{}, /signature/], [{ ...trade("A", 95), signature: 5 }, /signature/], [{ ...trade("A", 95), id: "other" }, /id-mismatch/],
    [{ ...trade("A", 95), kind: "capture-decision" }, /unknown-kind/], [{ ...trade("A", 95), source: "elsewhere" }, /unknown-source/],
    [{ ...trade("A", 95), slot: -1 }, /negative-slot/], [{ ...trade("A", 95), blockTime: null }, /invalid-time/],
    [{ ...trade("A", 95), blockTime: "95" }, /invalid-time/], [{ ...trade("A", 95), mint: " A" }, /mint/], [{ ...trade("A", 95), mint: undefined }, /malformed trade/],
    [trade("A", 95, {}, { baseSize: "1.5" }), /malformed trade/], [trade("A", 131), /too far ahead/], [trade("A", 95, {}, { deep: nested(40) }), /nested too deeply/],
    // Deep enough to end the stack of a careless walk.
    [trade("A", 95, {}, { deep: nested(200_000) }), /JSON object|nested too deeply/],
  ];
  for (const [event, reason] of bad) {
    const session = startLiveDetection(POLICY, 60, detect);
    const live = host(session);
    assert.equal(live.observe(trade("A", 94), 99), "added");
    const seen = session.observe(event as object, 100);
    assert.equal(seen.status, "refused", String(reason));
    assert.match(seen.reason!, reason);
    // The mark names the event's own time if the event was readable and has a usable one.
    const { blockTime } = (/JSON object/.test(seen.reason!) ? {} : event) as { blockTime?: unknown };
    const own = typeof blockTime === "number" ? ",\"blockTime\":" + blockTime : "";
    assert.equal(seen.text, "{\"kind\":\"capture-dropped\",\"at\":100" + own + "}\n", String(reason));
  }
  const live = begin(60);
  live.observe(trade("A", 94), 99);
  live.observe(bad[11]![0] as object, 100);
  assert.equal(live.observe(once, 101), "added");
  const near = live.decide("A", 102);
  assert.deepEqual([near.events, near.gaps, reads], [2, [{ cause: "missed", from: 95, to: 100 }], 1]);
  assert.equal(live.decide("A", 130).partial, false);
  live.end();
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual([replay.capture.status, replay.capture.reason], ["partial", "line 5: an event could not be kept"]);
  assert.deepEqual(replay.detections, live.detections());
});

test("a refused event leaves a hole that reaches its own time", () => {
  const broken = (blockTime: unknown): object => ({ ...trade("A", 95), slot: -1, blockTime });
  // The event arrives at 100. Decision times follow, each with the hole that it reports.
  type Hole = readonly [from: number, to: number] | null;
  const cases: Array<[object, Array<[at: number, hole: Hole]>]> = [
    [broken(103), [[100, [100, 100]], [102, [100, 102]], [132, [102, 103]], [133, null]]],
    [broken(90), [[110, [90, 100]], [125, [95, 100]], [130, null]]],
    // No event may be that far ahead, so this time must be wrong. The hole ends at the last time that could be right.
    [trade("A", 131), [[131, [101, 130]], [135, [105, 130]], [159, [129, 130]], [160, null]]],
    [broken(1_700_000_000_000), [[131, [101, 130]], [159, [129, 130]], [160, null]]],
    // Without a usable time only the arrival is known.
    ...[null, undefined, "103", 0, -5, 1e13].map((time): [object, Array<[number, Hole]>] => [broken(time), [[129, [100, 100]], [130, null]]]),
  ];
  for (const [event, decisions] of cases) {
    const live = begin(60);
    assert.equal(live.observe(event, 100), "refused");
    const stored = live.text();
    const expected = decisions.map(([, hole]) => (hole === null ? [] : [{ cause: "missed", from: hole[0], to: hole[1] }]));
    const found = decisions.map(([at]) => live.decide("A", at));
    assert.deepEqual(found.map(({ gaps }) => gaps), expected, stored);
    assert.deepEqual(found.map(({ partial }) => partial), expected.map((gaps) => gaps.length > 0), stored);
    live.end();
    const replay = replayLiveDetection(live.text(), detect);
    assert.deepEqual([replay.capture.status, replay.detections], ["partial", live.detections()]);
    // A restart reads the same hole from the file.
    const resumed = host(resumeLiveDetection(stored, 100, detect), stored);
    assert.deepEqual(decisions.map(([at]) => resumed.decide("A", at).gaps), expected, stored);
  }

  // A later hole that ends earlier must not shorten the one before it.
  const live = begin(60);
  live.observe(broken(120), 100);
  live.observe(broken(104), 104);
  live.lost(105);
  live.resume(106);
  assert.deepEqual(live.decide("A", 121).gaps, [{ cause: "missed", from: 100, to: 120 }]);
  live.observe(broken(125), 125);
  assert.deepEqual(live.decide("A", 126).gaps, [{ cause: "missed", from: 100, to: 120 }, { cause: "missed", from: 125, to: 125 }]);
  assert.deepEqual(live.decide("A", 150).gaps, [{ cause: "missed", from: 125, to: 125 }]);
  live.end();
  assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
});

test("a call with a wrong time or a wrong token throws and changes nothing", () => {
  const session = startLiveDetection(POLICY, 60, detect);
  const live = host(session);
  live.observe(trade("A", 95), 100);
  const wrong: Array<[() => unknown, RegExp]> = [
    // This decision would be dated before data that it already has.
    [() => session.decide("A", 99.9), /older than the data/], [() => session.decide("A", Number.NaN), /older than the data/],
    [() => session.decide("", 101), /usable mint/], [() => session.decide("A B", 101), /usable mint/],
    [() => session.observe(trade("A", 96), 99.9), /older than the one before/], [() => session.observe({}, 99.9), /older than the one before/],
    [() => session.lost(99), /older than the one before/], [() => session.resume(99), /older than the one before/],
    [() => session.resume(Number.POSITIVE_INFINITY), /without a usable time/], [() => session.observe(trade("A", 96), Number.NaN), /without a usable time/],
    [() => session.lost("101" as unknown as number), /must be a number/], [() => session.observe(trade("A", 96), new Date(0) as unknown as number), /must be a number/],
  ];
  for (const [call, message] of wrong) assert.throws(call, message);
  live.decide("A", 100);
  live.observe(trade("A", 97), 101);
  assert.deepEqual(times(live.decide("A", 101)), [95, 97]);
  live.end();
  assert.throws(() => session.end(), /has ended/);
  assert.throws(() => session.observe(trade("A", 98), 102), /has ended/);
  assert.throws(() => session.decide("A", 102), /has ended/);
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual([replay.capture.status, replay.detections], ["complete", live.detections()]);

  for (const policy of [
    { windowSeconds: 0 }, { windowSeconds: Number.POSITIVE_INFINITY }, { maxEvents: 0 }, { maxEvents: 1.5 }, { maxEvents: undefined },
    { maxBytes: 0 }, { maxBytes: MAX_CAPTURE_BYTES + 1 }, { maxBytes: 1_000 },
  ]) assert.throws(() => startLiveDetection({ ...POLICY, ...policy } as typeof POLICY, 60, detect), RangeError, JSON.stringify(policy));
  assert.throws(() => startLiveDetection(POLICY, 0, detect), RangeError);
  for (const call of [startLiveDetection.bind(null, POLICY, 60), resumeLiveDetection.bind(null, START, 60), replayLiveDetection.bind(null, START)]) {
    assert.throws(() => (call as (detector: unknown) => void)(undefined), TypeError);
  }
});

test("a detector that fails or writes to the capture leaves no decision mark", () => {
  let mode = "fail";
  const session: LiveDetection<number> = startLiveDetection(POLICY, 60, (window) => {
    if (mode === "fail") throw new Error("detector failed");
    if (mode === "observe") session.observe(trade("A", 96), 101);
    if (mode === "end") session.end();
    if (mode === "retract") session.retract(trade("A", 95).id, 101);
    assert.equal(window.events.length, mode === "count" ? 2 : 1);
    if (mode === "edit") (window.events as EventEnvelope[]).pop();
    if (mode === "edit payload") (window.events[0]!.payload as { baseSize: string }).baseSize = "0";
    return window.events.length;
  });
  let text = session.start + session.observe(trade("A", 71), 100).text + session.observe(trade("A", 95), 100).text;
  for (const [next, message] of [["fail", /detector failed/], ["observe", /must not change/], ["end", /must not change/], ["retract", /must not change/],
    ["edit", TypeError], ["edit payload", TypeError]] as const) {
    mode = next;
    // The failed decision is later than the one below. It must not move the clock or drop an event.
    assert.throws(() => session.decide("A", 110), message as RegExp, next);
  }
  mode = "count";
  const { detection, text: line } = session.decide("A", 100);
  text += line + session.end();
  assert.equal(detection.result, 2);
  assert.deepEqual(replayLiveDetection(text, (window) => window.events.length).detections, [detection]);
});

test("a full window gives up its oldest events for good and says so", () => {
  const live = begin(60, { ...POLICY, maxEvents: 3 });
  for (const time of [93, 91, 95]) live.observe(trade("A", time), 96);
  assert.equal(live.decide("A", 96).partial, false);
  assert.equal(live.observe(trade("A", 94), 97), "added");
  const full = live.decide("A", 97);
  assert.deepEqual([times(full), full.gaps], [[93, 94, 95], [{ cause: "evicted", from: 67, to: 91 }]]);
  // The feed delivers the evicted event again, then one that is older still.
  assert.equal(live.observe(trade("A", 91), 98), "late");
  assert.equal(live.observe(trade("A", 90), 98), "late");
  assert.deepEqual(times(live.decide("A", 98)), [93, 94, 95]);
  // Another token pushes one out too. Its loss is not silent for this one.
  live.observe(trade("B", 96), 99);
  const pushed = live.decide("A", 99);
  assert.deepEqual([times(pushed), pushed.gaps], [[94, 95], [{ cause: "evicted", from: 69, to: 93 }]]);
  assert.equal(live.decide("B", 123).gaps.length, 0);
  live.end();
  // The capture lost nothing. Only the window was small.
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual([replay.capture.status, replay.detections], ["complete", live.detections()]);
  for (const order of permutations([91, 92, 93, 94, 95])) {
    const other = begin(60, { ...POLICY, maxEvents: 3 });
    for (const time of order) other.observe(trade("A", time), 96);
    const { gaps, result } = other.decide("A", 96);
    assert.deepEqual([times({ result }), gaps], [[93, 94, 95], [{ cause: "evicted", from: 66, to: 92 }]]);
  }
});

test("a contradiction between copies outlives the older of their times", () => {
  for (const [first, second] of [[95, 110], [110, 95]] as const) {
    const live = begin(60);
    const copy = trade("A", 95, { signature: "moved" });
    live.observe({ ...copy, blockTime: first }, 100);
    live.observe({ ...copy, blockTime: second }, 100);
    live.observe({ ...copy, blockTime: first }, 101);
    assert.deepEqual([105, 110, 139, 140].map((at) => live.decide("A", at)).map(({ events, conflicting }) => [events, conflicting]), [[0, 1], [0, 1], [0, 1], [0, 0]]);
    live.end();
    assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
    // The dataset keeps its own stricter rule for the same file.
    assert.equal(readStoredMints(live.text()).capture?.status, "corrupt");
  }
});

test("a full capture is complete if it ends at once and partial if more events come", () => {
  const policy = { ...POLICY, maxBytes: 4_000 };
  const events = [95, 96, 97].map((time) => trade("A", time));
  // Too long for what is left. The events after it would still fit.
  const long = trade("A", 98, {}, { note: "x".repeat(2_300) });
  const fill = () => {
    const session = startLiveDetection(policy, 60, detect);
    const live = host(session);
    for (const event of events) live.observe(event, event.blockTime);
    assert.equal(live.decide("A", 97).partial, false);
    assert.throws(() => live.observe(long, 98), /the capture is full/);
    // This decision would lack the event at 98.
    assert.throws(() => session.decide("A", 98), /the capture is full/);
    return { session, live };
  };
  const verdict = (live: ReturnType<typeof host>) => {
    live.end();
    assert.ok(Buffer.byteLength(live.text()) <= policy.maxBytes, "the capture has " + Buffer.byteLength(live.text()) + " bytes");
    const { capture, detections } = replayLiveDetection(live.text(), detect);
    assert.deepEqual(detections, live.detections());
    const { mints, malformed } = readStoredMints(live.text());
    return [capture.status, capture.reason, capture.records, mints, malformed];
  };

  const closed = fill().live;
  assert.deepEqual(verdict(closed), ["complete", null, 3, [{ mint: "A", trades: 3, lastTradeAt: 97 }], 0]);
  // The event that did not fit opens the next capture. So the two hold every event.
  const next = begin(98, policy);
  assert.equal(next.observe(long, 98), "added");
  assert.deepEqual(verdict(next), ["complete", null, 1, [{ mint: "A", trades: 1, lastTradeAt: 98 }], 0]);

  // A feed loop that catches each error goes on offering events. They are lost, and the capture says so.
  const carried = fill();
  for (let time = 99; time < 140; time += 1) assert.throws(() => carried.live.observe(trade("A", time), time), /the capture is full/);
  assert.throws(() => carried.session.decide("A", 140), /the capture is full/);
  const marked = carried.live.text().length;
  assert.deepEqual(verdict(carried.live), ["partial", "line 10: an event could not be kept", 3, [], 1]);
  assert.match(carried.live.text().slice(marked), /^\{"kind":"capture-dropped","at":97\}\n\{"kind":"capture-end",[^\n]+\}\n$/);

  // The other marks still fit, up to the room for the end line. The loss stays visible then too.
  const noisy = fill().live;
  noisy.lost(99);
  noisy.resume(100);
  assert.throws(() => { for (;;) noisy.observe({}, 101); }, /the capture is full/);
  assert.throws(() => noisy.observe(trade("A", 101), 101), /the capture is full/);
  const filled = noisy.text().length;
  assert.deepEqual(verdict(noisy).slice(0, 2), ["partial", "line 10: the feed was lost"]);
  // Another mark would use room that is kept for the longest end line.
  assert.match(noisy.text().slice(filled), /^\{"kind":"capture-end",[^\n]+\}\n$/);

  // A decision that does not fit loses no event.
  const quiet = begin(60, policy);
  assert.throws(() => { for (;;) quiet.decide("A", 100); }, /the capture is full/);
  assert.ok(quiet.detections().length > 5);
  assert.deepEqual(verdict(quiet).slice(0, 3), ["complete", null, 0]);
});

test("a full capture can be resumed and ends within its limit", () => {
  const policy = { ...POLICY, maxBytes: 4_000 };
  const live = host(startLiveDetection(policy, 60, detect));
  let stored = 0;
  assert.throws(() => { for (; ; stored += 1) live.observe(trade("A", 95 + stored), 95 + stored); }, /the capture is full/);
  assert.ok(stored > 5);
  const before = live.text();
  const next = host(resumeLiveDetection(before + "{\"kind\":\"tr", 400, detect), before);
  // A decision line is shorter than an event, so a few may still fit. They know of the interruption.
  assert.throws(() => { for (;;) assert.equal(next.decide("A", 401).partial, true); }, /the capture is full/);
  next.lost(402);
  // Garbage cannot use up the room for the end line.
  assert.throws(() => { for (; ;) next.observe({}, 403); }, /the capture is full/);
  next.end();
  assert.ok(Buffer.byteLength(next.text()) <= policy.maxBytes, "the capture has " + Buffer.byteLength(next.text()) + " bytes");
  const replay = replayLiveDetection(next.text(), detect);
  assert.deepEqual([replay.capture.status, replay.detections], ["partial", next.detections()]);
  const longest = JSON.stringify({ kind: "capture-end", version: 1, records: Number.MAX_SAFE_INTEGER, sha256: "f".repeat(64) }) + "\n";
  assert.ok(longest.length <= 160);
  for (const read of [replayLiveDetection, (text: string) => resumeLiveDetection(text, 1, detect)]) {
    assert.throws(() => read(" ".repeat(MAX_CAPTURE_BYTES + 1), detect), /larger than/);
  }
});

test("many holes stay a short list that covers all of them", () => {
  const live = begin(60, { ...POLICY, windowSeconds: 1_000 });
  live.decide("A", 1_060);
  for (let at = 1_100; at < 1_300; at += 2) {
    live.observe({}, at);
    live.observe(trade("A", at), at + 1);
  }
  const { gaps, events } = live.decide("A", 1_300);
  assert.equal(events, 100);
  assert.equal(gaps.length, 20);
  for (let at = 1_100; at < 1_300; at += 2) assert.ok(gaps.some((gap) => gap.from <= at && at <= gap.to), "the hole at " + at + " is listed");
  live.end();
  assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
});

test("a replay refuses marks that contradict what they stand for", () => {
  const event = trade("A", 95);
  const decision = { kind: "capture-decision", at: 110, mint: "A" };
  const clock = { kind: "capture-clock", at: 110 };
  assert.equal(replayLiveDetection(framed([OPEN, clock, event, decision]), detect).detections.length, 1);
  // The last number counts the refused lines. It is one unless a second line depends on the first.
  const cases: Array<[object[], string, number?]> = [
    // The decision claims a time at which the event above it had not arrived.
    [[OPEN, clock, event, { ...decision, at: 109 }], "line 5: a capture mark older than the one before it"],
    [[OPEN, clock, { kind: "capture-resume", at: 109 }], "line 4: a capture mark older than the one before it"],
    [[OPEN, { ...decision, at: null }], "line 3: a capture mark without a usable time"],
    [[OPEN, { ...decision, at: "110" }], "line 3: a capture mark without a usable time"],
    [[OPEN, { ...decision, mint: "A B" }], "line 3: a decision without a usable mint"],
    [[OPEN, { ...decision, mint: undefined }], "line 3: a decision without a usable mint"],
    ...[null, "110", 0].map((blockTime): [object[], string] => [[OPEN, { kind: "capture-dropped", at: 110, blockTime }], "line 3: a dropped event with an unusable time"]),
    ...["", "a b", 5, null, undefined].map((id): [object[], string] => [[OPEN, { kind: "capture-retracted", at: 110, id }], "line 3: a retraction without a usable event id"]),
    [[OPEN, clock, { kind: "capture-retracted", at: 109, id: event.id }], "line 4: a capture mark older than the one before it"],
    [[clock, decision], "line 3: a decision without a detection window"],
    [[clock, { ...OPEN, at: 110 }, decision], "line 3: a detection window that does not open the capture", 2],
    [[OPEN, OPEN], "line 3: a detection window that does not open the capture"],
    [[event, { ...OPEN, at: 200 }], "line 3: a detection window that does not open the capture"],
    [[{ ...OPEN, windowSeconds: -1 }], "line 2: a detection window without a usable length"],
    [[{ ...OPEN, maxEvents: "5" }], "line 2: a detection window without usable limits"],
    [[{ ...OPEN, maxBytes: MAX_CAPTURE_BYTES * 2 }], "line 2: a detection window without usable limits"],
    [[OPEN, clock, trade("A", 500)], "line 4: an event time too far ahead of its arrival"],
    [[OPEN, clock, { kind: "trade", mint: "A", blockTime: 95 }], "line 4: an event without a usable signature"],
  ];
  for (const [lines, reason, refused = 1] of cases) {
    const { capture, detections } = replayLiveDetection(framed(lines), detect);
    assert.deepEqual([capture.status, capture.reason, capture.refused, detections], ["corrupt", reason, refused, []]);
    assert.throws(() => resumeLiveDetection(framed(lines).split("\n").slice(0, -2).join("\n") + "\n", 600, detect), /corrupt/, reason);
  }
  const headless = framed([OPEN, clock, event, decision]).slice(START.length);
  const cut = replayLiveDetection(headless, detect);
  assert.deepEqual([cut.capture.reason, cut.capture.framed, cut.detections], ["line 1: a capture mark without a capture start", true, []]);
  assert.deepEqual(readStoredMints(headless).mints, []);
});

test("a capture with any byte changed gives no detection", () => {
  const live = begin(60);
  live.observe(trade("A", 95), 96);
  live.lost(97);
  live.resume(98);
  live.decide("A", 99);
  live.end();
  const bytes = Buffer.from(live.text(), "utf8");
  assert.equal(replayLiveDetection(bytes.toString("utf8"), detect).detections.length, 1);
  for (let at = 0; at < bytes.length; at += 1) {
    const changed = Buffer.from(bytes);
    changed[at]! ^= 1;
    const { capture, detections } = replayLiveDetection(changed.toString("utf8"), () => 0);
    assert.deepEqual([capture.status === "complete" || capture.status === "partial", detections], [false, []], "byte " + at);
  }
});

test("captures from before the live window read as they did", () => {
  const events = [trade("A", 95), trade("B", 96)];
  const old = framed(events);
  const verdict = { status: "complete", framed: true, records: 2, refused: 0, reason: null };
  assert.deepEqual(readStoredMints(old).capture, verdict);
  // It recorded no decision, so there is none to replay. That is not a finding about its tokens.
  assert.deepEqual(replayLiveDetection(old, detect), { capture: verdict, detections: [] });
  assert.throws(() => resumeLiveDetection(START, 100, detect), /no detection window/);
  assert.throws(() => resumeLiveDetection(old, 100, detect), /this one is complete/);
  const plain = events.map((event) => JSON.stringify(event) + "\n").join("");
  assert.equal(replayLiveDetection(plain, detect).capture.status, "unframed");
  assert.throws(() => resumeLiveDetection(plain, 100, detect), /this one is unframed/);
  assert.throws(() => resumeLiveDetection("", 100, detect), /this one is unframed/);

  // An ordinary framed capture can go on as well, and it stays partial like any other.
  const writer = createCaptureWriter();
  const stored = writer.start + writer.record({ mint: "m", liquidityUsd: 1, volume24hUsd: 0, capturedAt: 90, hasPair: true });
  for (const text of [stored, stored.slice(0, -1), stored + "{\"mint\":\"n\",\"liqu"]) {
    const seen: number[] = [];
    const next = resumeCaptureWriter(text, 100, (_record, line) => { seen.push(line); return null; });
    assert.deepEqual([seen, next.keepBytes], [[2], Math.min(text.length, stored.length)]);
    const whole = text.slice(0, next.keepBytes) + next.start + next.record({ mint: "n", liquidityUsd: 1, volume24hUsd: 0, capturedAt: 101, hasPair: true }, 101) + next.end();
    const replay = replayLaunchCapture(whole, "synthetic");
    assert.deepEqual([replay.capture.status, replay.capture.reason, replay.capture.records, replay.labels],
      ["partial", "line 3: the capture was interrupted", 2, []]);
    const marks: CaptureMark[] = [];
    replayCaptureRecords(whole, () => null, (mark) => { marks.push(mark); });
    assert.deepEqual(marks, [{ kind: "capture-resume", at: 100 }, { kind: "capture-clock", at: 101 }]);
  }
  for (const kind of ["capture-window", "capture-clock", "capture-decision", "capture-lost", "capture-resume", "capture-dropped", "capture-retracted"]) {
    assert.throws(() => createCaptureWriter().record({ kind }), /capture frame kind/, kind);
  }
  assert.throws(() => createCaptureWriter().mark({ kind: "trade", at: 1 } as unknown as CaptureMark), /not a capture mark/);
});

test("a rolled-back event is left out of the next decision, which is not partial", () => {
  const live = begin(60);
  const [kept, dropped] = [trade("A", 95, {}, { side: "buy" }), trade("A", 96)];
  live.observe(kept, 97);
  live.observe(dropped, 97);
  const before = live.decide("A", 98);
  const { removed } = applyRollback([kept, dropped].map((event) => ({ event, commitment: "processed" as const })), { slot: kept.slot });
  assert.deepEqual(removed.map(({ event }) => event), [dropped]);
  const length = live.text().length;
  for (const { event } of removed) live.retract(event.id, 99);
  assert.equal(live.text().slice(length), "{\"kind\":\"capture-retracted\",\"at\":99,\"id\":\"sig96:pumpfun:trade:0\"}\n");
  const after = live.decide("A", 99);
  live.end();
  assert.deepEqual([times(before), before.result.score, before.partial], [[95, 96], 0.5, false]);
  assert.deepEqual([times(after), after.events, after.result.score, after.partial, after.gaps, after.conflicting], [[95], 1, 0, false, [], 0]);

  // The replay gives both decisions as they were made. The earlier one keeps the event that the chain dropped later.
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual(replay.detections, [before, after]);
  assert.deepEqual(replay.capture, { status: "partial", framed: true, records: 2, refused: 0, reason: "line 7: an event was rolled back" });

  // The file still holds the dropped trade, so the label export gets no row from it and hears why.
  const labels: LabelFile = { problems: [], records: [
    { mint: "A", verdict: "rug", verifier: "synthetic", labelledAt: "2026-12-31T00:00:00Z", notes: "synthetic", evidence: [] },
  ] };
  const stored = readStoredMints(live.text());
  assert.deepEqual([stored.mints, stored.malformed, stored.rejectedMints], [[], 1, ["A"]]);
  const join = joinDataset(stored, labels);
  assert.deepEqual([join.rows, join.labelsWithRejectedTrades], [[], ["A"]]);
  assert.equal(auditJoinedDataset(join, 0).capture, "partial");
  assert.equal(auditJoinedDataset(join, 0).blockers[0], "store capture partial: line 7: an event was rolled back");
});

test("an event that returns on another fork counts once, with its new slot", () => {
  const first = trade("A", 95);
  const returned = { ...first, slot: 191, blockTime: 96 };
  const seen = (detection: Detection<Result>) => [detection.partial, detection.conflicting,
    ...(JSON.parse(detection.result.seen) as DetectionWindow).events.map((event) => [event.slot, event.blockTime])];

  // Without the retraction, the two slots contradict each other.
  const unaware = begin(60);
  unaware.observe(first, 97);
  assert.equal(unaware.observe(returned, 98), "conflicting");
  assert.deepEqual(seen(unaware.decide("A", 99)), [true, 1]);

  const live = begin(60);
  assert.equal(live.observe(first, 97), "added");
  live.decide("A", 97);
  live.retract(first.id, 98);
  live.decide("A", 98);
  assert.equal(live.observe(returned, 99), "added");
  assert.equal(live.observe(returned, 99), "repeated");
  live.decide("A", 99);
  // A second rollback and a second return work the same way.
  live.retract(first.id, 100);
  live.decide("A", 100);
  assert.equal(live.observe({ ...first, slot: 192 }, 101), "added");
  live.decide("A", 101);
  live.end();
  assert.deepEqual(live.detections().map(seen), [[false, 0, [190, 95]], [false, 0], [false, 0, [191, 96]], [false, 0], [false, 0, [192, 95]]]);
  assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
  // For the dataset the copies are no contradiction either. The capture is partial, not damaged.
  const stored = readStoredMints(live.text());
  assert.deepEqual([stored.capture?.status, stored.capture?.reason, stored.conflictingTrades, stored.mints], ["partial", "line 6: an event was rolled back", 0, []]);

  // A retraction excuses only the copies above it. Two later ones that disagree are still a contradiction.
  const disputed = begin(60);
  disputed.observe(first, 97);
  disputed.retract(first.id, 98);
  disputed.observe(returned, 99);
  assert.equal(disputed.observe({ ...returned, slot: 193 }, 99), "conflicting");
  assert.deepEqual(seen(disputed.decide("A", 99)), [true, 1]);
  // They go together, for both tokens that they name.
  disputed.observe({ ...returned, mint: "B" }, 99);
  assert.deepEqual(seen(disputed.decide("B", 99)), [true, 1]);
  disputed.retract(first.id, 100);
  assert.deepEqual([seen(disputed.decide("A", 100)), seen(disputed.decide("B", 100))], [[false, 0], [false, 0]]);
  disputed.end();
  assert.deepEqual(replayLiveDetection(disputed.text(), detect).detections, disputed.detections());
  assert.deepEqual([readStoredMints(disputed.text()).capture?.status, readStoredMints(disputed.text()).conflictingTrades], ["corrupt", 2]);
});

test("a resumed capture remembers exactly the retractions that were stored", () => {
  const live = begin(60);
  for (const time of [94, 95, 96]) live.observe(trade("A", time), 97);
  live.retract(trade("A", 95).id, 98);
  live.decide("A", 98);
  live.retract(trade("A", 96).id, 99);
  const whole = live.text();
  const ends = [95, 96].map((time) => whole.indexOf(trade("A", time).id, whole.indexOf("capture-retracted")) + trade("A", time).id.length + "\"}".length);
  const found = new Set<string>();
  for (let length = whole.indexOf("capture-retracted") - 10; length <= whole.length; length += 1) {
    const stored = whole.slice(0, length);
    const next = resumeLiveDetection(stored, 100, detect);
    const again = host(next, stored.slice(0, next.keepBytes), live.storedBy(next.keepBytes));
    const left = times(again.decide("A", 101));
    assert.deepEqual(left, [94, ...(length < ends[0]! ? [95] : []), ...(length < ends[1]! ? [96] : [])], "cut at " + length);
    found.add(left.join());
    // The host does the rollback again. A retraction that was stored before changes nothing.
    for (const time of [95, 96]) again.retract(trade("A", time).id, 101);
    assert.deepEqual(times(again.decide("A", 102)), [94], "cut at " + length);
    again.end();
    const replay = replayLiveDetection(again.text(), detect);
    assert.deepEqual([replay.capture.status, replay.detections], ["partial", again.detections()], "cut at " + length);
  }
  assert.deepEqual([...found], ["94,95,96", "94,96", "94"]);
});

test("a retraction of an unknown event changes no decision, and a wrong one throws", () => {
  const session = startLiveDetection(POLICY, 60, detect);
  const live = host(session);
  live.observe(trade("A", 95), 96);
  live.observe(trade("A", 95, { kind: "launch" }), 96);
  live.observe(trade("A", 95, { index: 10 }), 96);
  const plain = live.decide("A", 97);
  const wrong: Array<[() => unknown, RegExp | typeof TypeError]> = [
    [() => session.retract("", 97), /usable event id/], [() => session.retract("a b", 97), /usable event id/],
    ...[undefined, null, 5, new String(trade("A", 95).id), { toJSON: () => trade("A", 95).id }].map((id): [() => unknown, RegExp] =>
      [() => session.retract(id as string, 97), /usable event id/]),
    [() => session.retract(trade("A", 95).id, 96), /older than the one before/],
    [() => session.retract(trade("A", 95).id, Number.NaN), /without a usable time/],
    [() => session.retract(trade("A", 95).id, "97" as unknown as number), /must be a number/],
  ];
  for (const [call, message] of wrong) assert.throws(call, message);
  assert.deepEqual(live.decide("A", 97), plain);
  // None of these names an event of this window, although some come close.
  for (const id of ["never:pumpfun:trade:0", "sig95:pumpswap:trade:0", "sig95:pumpfun:liquidity:0", "sig95:pumpfun:trade:1", "sig95:1", "sig9:0", "sig95", ":0", "0", ":"]) {
    live.retract(id, 97);
    assert.deepEqual(live.decide("A", 97), plain, id);
  }
  live.retract(trade("A", 95).id, 97);
  assert.equal(live.decide("A", 97).events, 2);
  live.end();
  assert.throws(() => session.retract(trade("A", 95).id, 98), /has ended/);
  const replay = replayLiveDetection(live.text(), detect);
  assert.deepEqual([replay.capture.status, replay.capture.reason, replay.detections], ["partial", "line 9: an event was rolled back", live.detections()]);

  // The window let this event go long ago. The file still has it, so the file must also get the retraction.
  const old = begin(60);
  old.observe(trade("A", 95), 96);
  old.decide("A", 130);
  old.retract(trade("A", 95).id, 131);
  assert.deepEqual([old.decide("A", 131).events, old.decide("A", 131).partial], [0, false]);
  old.end();
  assert.deepEqual([readStoredMints(old.text()).capture?.status, readStoredMints(old.text()).mints], ["partial", []]);
});

test("a retraction by legacy id removes every event at that index of the transaction", () => {
  // For an event stored in the old format, applyRollback gives back this old id.
  const legacy = { ...trade("A", 95), id: "sig95:0" };
  const others = [trade("A", 95, { index: 10 }), trade("A", 94)];
  const live = begin(60);
  for (const event of [legacy, trade("A", 95, { kind: "launch" }), ...others]) assert.equal(live.observe(event, 96), "added");
  live.decide("A", 96);
  const [removed] = applyRollback([{ event: legacy, commitment: "confirmed" }], { slot: 189 }).removed;
  live.retract(removed!.event.id, 97);
  live.decide("A", 97);
  assert.equal(live.observe({ ...legacy, slot: 191 }, 98), "added");
  live.end();
  assert.deepEqual(live.detections().map((detection) => (JSON.parse(detection.result.seen) as DetectionWindow).events.map(({ id }) => id)), [
    ["sig94:pumpfun:trade:0", "sig95:pumpfun:launch:0", "sig95:pumpfun:trade:0", "sig95:pumpfun:trade:10"],
    ["sig94:pumpfun:trade:0", "sig95:pumpfun:trade:10"],
  ]);
  assert.deepEqual(replayLiveDetection(live.text(), detect).detections, live.detections());
  assert.deepEqual([readStoredMints(live.text()).capture?.status, readStoredMints(live.text()).conflictingTrades], ["partial", 0]);
});

test("a full capture still records a retraction, and never ends as complete without it", () => {
  const policy = { ...POLICY, maxBytes: 4_000 };
  const ended = (live: ReturnType<typeof host>) => {
    live.end();
    assert.ok(Buffer.byteLength(live.text()) <= policy.maxBytes, "the capture has " + Buffer.byteLength(live.text()) + " bytes");
    const { capture, detections } = replayLiveDetection(live.text(), detect);
    assert.deepEqual(detections, live.detections());
    return [capture.status, capture.reason];
  };
  const session = startLiveDetection(policy, 60, detect);
  const live = host(session);
  live.observe(trade("A", 95), 95);
  assert.throws(() => live.observe(trade("A", 96, {}, { note: "x".repeat(3_000) }), 96), /the capture is full/);
  live.retract(trade("A", 95).id, 96);
  assert.deepEqual(ended(live), ["partial", "line 5: an event was rolled back"]);

  // This id is too long for the room that a full capture keeps. A decision would still fit, and it would use the event.
  const long = trade("A", 95, { signature: "s".repeat(1_200) });
  const tight = host(startLiveDetection(policy, 60, detect));
  tight.observe(long, 95);
  assert.equal(tight.decide("A", 95).events, 1);
  assert.throws(() => tight.retract(long.id, 96), /the capture is full/);
  assert.throws(() => tight.decide("A", 96), /the capture is full/);
  assert.throws(() => tight.observe(trade("A", 96), 96), /the capture is full/);
  assert.deepEqual(ended(tight), ["partial", "line 6: an event could not be kept"]);
});

test("the package exports the live window and its replay", () => {
  assert.equal(evaluation.startLiveDetection, startLiveDetection);
  assert.equal(evaluation.resumeLiveDetection, resumeLiveDetection);
  assert.equal(evaluation.replayLiveDetection, replayLiveDetection);
});
