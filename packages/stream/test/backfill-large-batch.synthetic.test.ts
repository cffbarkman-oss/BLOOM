import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mergeBackfillWithConflicts, ReplayConflictError, type EventEnvelopeLike, type SlotRange } from "../src/backfill.js";
import { BackfillProgress } from "../src/backfill-progress.js";
import { runBackfill, type BackfillSink } from "../src/backfill-run.js";

// Synthetic slots and events only. Property runs use a fixed seed, so every run checks the same cases.
const SEED = 20261227;

// Node 22 already overflows its default stack when a call spreads 150,000 items.
const LARGE = 300_000;
const EVENTS_PER_SLOT = 600;

type SyntheticEvent = EventEnvelopeLike<number>;

/** `EVENTS_PER_SLOT` events for every slot of the batch, in slot order. */
function eventsFor(batch: SlotRange): SyntheticEvent[] {
  const events: SyntheticEvent[] = [];
  for (let slot = batch.from; slot <= batch.to; slot += 1) {
    for (let index = 0; index < EVENTS_PER_SLOT; index += 1) {
      events.push({ id: `synthetic-${slot}-${index}`, slot, payload: index });
    }
  }
  return events;
}

/** Fails at the first difference. A deepEqual over this many events would build an enormous diff. */
function assertSameEvents(actual: readonly SyntheticEvent[], expected: readonly SyntheticEvent[]): void {
  assert.equal(actual.length, expected.length);
  for (let index = 0; index < expected.length; index += 1) {
    if (actual[index] !== expected[index]) assert.fail(`event ${index} is not the event the provider returned`);
  }
}

/** A sink that stores events by id and keeps the checkpoint as JSON text, as a file or table would. */
function memorySink(): { sink: BackfillSink<number>; stored: Map<string, SyntheticEvent>; checkpoint: () => unknown } {
  const stored = new Map<string, SyntheticEvent>();
  let saved = "[]";
  return {
    stored,
    checkpoint: () => JSON.parse(saved),
    sink: {
      commitEvents: (events) => { for (const event of events) stored.set(event.id, event); },
      saveProgress: (state) => { saved = JSON.stringify(state); },
    },
  };
}

test("a batch of 300,000 events completes, saves its checkpoint and is not refetched", async () => {
  const progress = new BackfillProgress();
  const gaps = [{ from: 1_000, to: 1_501 }];
  const { sink, stored, checkpoint } = memorySink();
  const steps: string[] = [];
  const returned: SyntheticEvent[] = [];
  const provider = async (batch: SlotRange) => {
    steps.push(`fetch ${batch.from}-${batch.to}`);
    const events = eventsFor(batch);
    for (const event of events) returned.push(event);
    return events;
  };
  const recorded: BackfillSink<number> = {
    commitEvents: async (events) => {
      steps.push(`commit ${events.length}`);
      await sink.commitEvents(events);
    },
    saveProgress: async (state) => {
      // The batch is stored before its checkpoint, and memory only advances after the save.
      steps.push(`save ${JSON.stringify(state)} after ${stored.size} with memory ${JSON.stringify(progress.toJSON())}`);
      await sink.saveProgress(state);
    },
  };

  const result = await runBackfill(gaps, progress, provider, recorded, { maxSlotsPerBatch: 500 });

  assert.equal(result.failed, undefined);
  assert.equal(result.planned, 2);
  assert.equal(result.completed, 2);
  assert.deepEqual(steps, [
    "fetch 1000-1499",
    `commit ${LARGE}`,
    `save [{"from":1000,"to":1499}] after ${LARGE} with memory []`,
    "fetch 1500-1501",
    "commit 1200",
    `save [{"from":1000,"to":1501}] after ${LARGE + 1_200} with memory [{"from":1000,"to":1499}]`,
  ]);
  assertSameEvents(result.events, returned);
  assert.deepEqual(checkpoint(), gaps);
  assert.deepEqual(progress.toJSON(), gaps);

  const restarted = await runBackfill(gaps, BackfillProgress.fromJSON(checkpoint()), async () => assert.fail("covered slots were fetched"), sink);
  assert.deepEqual(restarted, { planned: 0, completed: 0, events: [] });
});

test("a failed save of a large batch reports its events, stays pending and replays after a restart", async () => {
  const gaps = [{ from: 1, to: 500 }];
  const batch = eventsFor(gaps[0]);
  assert.equal(batch.length, LARGE);
  const progress = new BackfillProgress();
  const { sink, stored, checkpoint } = memorySink();

  const interrupted = await runBackfill(gaps, progress, async () => batch, {
    ...sink,
    saveProgress: () => { throw new Error("interrupted before checkpoint"); },
  });
  assert.deepEqual(interrupted.failed, { range: { from: 1, to: 500, slots: 500 }, error: "interrupted before checkpoint" });
  assert.equal(interrupted.planned, 1);
  assert.equal(interrupted.completed, 0);
  assertSameEvents(interrupted.events, batch);
  assert.equal(stored.size, LARGE);
  assert.deepEqual(progress.toJSON(), []);
  assert.deepEqual(checkpoint(), []);

  // A new process knows only the stored checkpoint. It fetches the batch again and stores nothing twice.
  const restored = BackfillProgress.fromJSON(checkpoint());
  const retried = await runBackfill(gaps, restored, async () => batch, sink);
  assert.equal(retried.failed, undefined);
  assert.equal(retried.completed, 1);
  assertSameEvents(retried.events, batch);
  assert.equal(stored.size, LARGE);
  assert.deepEqual(restored.toJSON(), gaps);
  assert.deepEqual(checkpoint(), gaps);
});

test("one contradiction at the end of a large batch keeps the whole batch out of the run and the checkpoint", async () => {
  const gaps = [{ from: 1, to: 500 }];
  const batch = eventsFor(gaps[0]);
  const last = batch[batch.length - 1];
  const live: SyntheticEvent[] = [{ ...last, payload: last.payload + 1 }];
  const progress = BackfillProgress.fromJSON([{ from: 900, to: 950 }]);
  let saves = 0;
  const result = await runBackfill(gaps, progress, async () => batch, {
    commitEvents: (events) => {
      const { conflicts } = mergeBackfillWithConflicts(live, events);
      if (conflicts.length > 0) throw new ReplayConflictError(conflicts);
    },
    saveProgress: () => { saves += 1; },
  });
  assert.equal(result.failed?.error, "backfill has 1 conflicting replay observation(s)");
  assert.equal(result.completed, 0);
  assert.equal(result.events.length, 0);
  assert.equal(saves, 0);
  assert.deepEqual(progress.toJSON(), [{ from: 900, to: 950 }]);
});

test("a fragmented checkpoint resumes with only its holes and closes into one range", async () => {
  const fragments = Array.from({ length: 200 }, (_, index) => ({ from: index * 10, to: index * 10 + 4 }));
  const progress = BackfillProgress.fromJSON([...fragments].reverse());
  assert.deepEqual(progress.toJSON(), fragments);
  const fetched: SlotRange[] = [];
  const { sink, checkpoint } = memorySink();
  const result = await runBackfill([{ from: 0, to: 1_999 }], progress, async ({ from, to }) => {
    fetched.push({ from, to });
    return [];
  }, sink, { maxSlotsPerBatch: 5 });
  assert.equal(result.completed, 200);
  assert.deepEqual(fetched, fragments.map(({ from }) => ({ from: from + 5, to: from + 9 })));
  assert.deepEqual(checkpoint(), [{ from: 0, to: 1_999 }]);
});

// Entries a damaged checkpoint might hold in place of a range.
const CORRUPT: ReadonlyArray<readonly [label: string, entry: unknown]> = [
  ["null", null],
  ["undefined", undefined],
  ["number", 7],
  ["string", "0-7"],
  ["boolean", true],
  ["empty object", {}],
  ["empty array", []],
  ["tuple", [0, 7]],
  ["missing end", { from: 0 }],
  ["missing start", { to: 7 }],
  ["numeric strings", { from: "0", to: "7" }],
  ["one numeric string", { from: 0, to: "7" }],
  ["null end", { from: 0, to: null }],
  ["boxed numbers", { from: Object(0), to: Object(7) }],
  ["bigint bounds", { from: 0n, to: 7n }],
  ["inverted", { from: 7, to: 0 }],
  ["negative start", { from: -1, to: 7 }],
  ["fractional start", { from: 0.5, to: 7 }],
  ["fractional end", { from: 0, to: 7.5 }],
  ["NaN start", { from: Number.NaN, to: 7 }],
  ["infinite end", { from: 0, to: Number.POSITIVE_INFINITY }],
  ["end above the safe domain", { from: 0, to: Number.MAX_SAFE_INTEGER + 1 }],
];

/** Reference 1: mark one entry at a time through the public API, as `fromJSON` did before. */
function markedOneByOne(ranges: readonly SlotRange[]): SlotRange[] {
  const progress = new BackfillProgress();
  for (const range of ranges) progress.markDone(range);
  return progress.toJSON();
}

/** Reference 2: tick every covered slot below `size`, then read the runs back. Shares no code with the source. */
function runsOfTickedSlots(ranges: readonly SlotRange[], size: number): SlotRange[] {
  const ticked = new Uint8Array(size);
  for (const { from, to } of ranges) ticked.fill(1, from, to + 1);
  const runs: SlotRange[] = [];
  for (let slot = 0; slot < size; slot += 1) {
    if (ticked[slot] === 0) continue;
    if (slot > 0 && ticked[slot - 1] === 1) runs[runs.length - 1].to = slot;
    else runs.push({ from: slot, to: slot });
  }
  return runs;
}

const DOMAIN = 64;
const rangeInDomain = fc.tuple(fc.nat(DOMAIN - 1), fc.nat(DOMAIN - 1))
  .map(([a, b]): SlotRange => ({ from: Math.min(a, b), to: Math.max(a, b) }));
// Short ranges leave holes, so a random checkpoint holds many separate ranges instead of one block.
const shortRange = fc.tuple(fc.nat(DOMAIN - 4), fc.nat(3)).map(([from, width]): SlotRange => ({ from, to: from + width }));

test("fromJSON restores shuffled, overlapping, adjacent and nested ranges as their exact sorted union", () => {
  const cases: Array<[label: string, stored: SlotRange[], expected: SlotRange[]]> = [
    ["empty", [], []],
    ["shuffled", [{ from: 20, to: 24 }, { from: 0, to: 4 }, { from: 10, to: 14 }], [{ from: 0, to: 4 }, { from: 10, to: 14 }, { from: 20, to: 24 }]],
    ["overlapping", [{ from: 5, to: 12 }, { from: 0, to: 6 }], [{ from: 0, to: 12 }]],
    ["adjacent", [{ from: 4, to: 7 }, { from: 0, to: 3 }], [{ from: 0, to: 7 }]],
    ["one slot apart", [{ from: 5, to: 7 }, { from: 0, to: 3 }], [{ from: 0, to: 3 }, { from: 5, to: 7 }]],
    ["nested", [{ from: 0, to: 30 }, { from: 10, to: 12 }, { from: 31, to: 31 }], [{ from: 0, to: 31 }]],
    ["repeated", [{ from: 2, to: 2 }, { from: 2, to: 2 }], [{ from: 2, to: 2 }]],
    ["bridged late", [{ from: 0, to: 1 }, { from: 4, to: 5 }, { from: 2, to: 3 }], [{ from: 0, to: 5 }]],
  ];
  for (const [label, stored, expected] of cases) {
    assert.deepEqual(BackfillProgress.fromJSON(stored).toJSON(), expected, label);
    assert.deepEqual(markedOneByOne(stored), expected, `${label}, one by one`);
  }
  const top = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(BackfillProgress.fromJSON([{ from: top, to: top }, { from: 0, to: top - 1 }]).toJSON(), [{ from: 0, to: top }]);
});

test("fromJSON skips each kind of corrupt entry and keeps the valid ranges around it", () => {
  const before = { from: 100, to: 110 };
  const after = { from: 111, to: 120 };
  for (const [label, entry] of CORRUPT) {
    assert.deepEqual(BackfillProgress.fromJSON([entry]).toJSON(), [], label);
    assert.deepEqual(BackfillProgress.fromJSON([after, entry, before]).toJSON(), [{ from: 100, to: 120 }], label);
  }
  const holed: unknown[] = [before];
  holed[3] = after;
  assert.deepEqual(BackfillProgress.fromJSON(holed).toJSON(), [{ from: 100, to: 120 }]);
  for (const stored of [undefined, null, "[]", 7, {}, new Set([before]), { 0: before, length: 1 }]) {
    assert.deepEqual(BackfillProgress.fromJSON(stored).toJSON(), []);
  }
});

test("fromJSON matches both references on seeded random checkpoints with corrupt entries mixed in", () => {
  const corrupt = fc.constantFrom(...CORRUPT.map(([, entry]) => entry));
  const checkpoint = fc.array(fc.oneof(
    { weight: 5, arbitrary: shortRange.map((range) => ({ range, entry: range as unknown })) },
    { weight: 1, arbitrary: rangeInDomain.map((range) => ({ range, entry: range as unknown })) },
    { weight: 2, arbitrary: corrupt.map((entry) => ({ range: undefined, entry })) },
  ), { maxLength: 24 });
  let severalRanges = 0;
  fc.assert(fc.property(checkpoint, (rows) => {
    const valid = rows.flatMap(({ range }) => range === undefined ? [] : [range]);
    const restored = BackfillProgress.fromJSON(rows.map(({ entry }) => entry)).toJSON();
    assert.deepEqual(restored, runsOfTickedSlots(valid, DOMAIN));
    assert.deepEqual(restored, markedOneByOne(valid));
    assert.deepEqual(BackfillProgress.fromJSON(restored).toJSON(), restored);
    if (restored.length > 2) severalRanges += 1;
  }), { seed: SEED, numRuns: 1_000 });
  assert.ok(severalRanges > 100, `only ${severalRanges} checkpoints kept more than two ranges`);
});

test("fromJSON reads a stored bound once and skips an entry whose getter throws", () => {
  let reads = 0;
  const shifting = {
    get from(): number {
      reads += 1;
      return reads === 1 ? 5 : 50;
    },
    to: 9,
  };
  const throwing = { get from(): number { throw new Error("hostile getter"); }, to: 7 };
  // A second read would see an inverted range or store unchecked coverage.
  assert.deepEqual(BackfillProgress.fromJSON([throwing, shifting, { from: 20, to: 24 }]).toJSON(), [{ from: 5, to: 9 }, { from: 20, to: 24 }]);
  assert.equal(reads, 1);
});

test("a restored checkpoint shares no objects with its input or output", () => {
  const stored = [{ from: 5, to: 9 }, { from: 0, to: 2 }];
  const progress = BackfillProgress.fromJSON(stored);
  stored[0].to = 1_000;
  progress.toJSON()[0].to = 1_000;
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 2 }, { from: 5, to: 9 }]);
  assert.deepEqual(stored, [{ from: 5, to: 1_000 }, { from: 0, to: 2 }]);
});

test("fromJSON sorts a large checkpoint once, however many ranges it holds", () => {
  const stored = Array.from({ length: 2_000 }, (_, index) => ({ from: index * 3, to: index * 3 + 1 })).reverse();
  const original = Array.prototype.sort;
  let sorts = 0;
  let restored: BackfillProgress;
  // node:test cannot mock Array.prototype. This block is synchronous, so no other test sees the counter.
  Array.prototype.sort = function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
    sorts += 1;
    return original.call(this, compare);
  } as typeof original;
  try {
    restored = BackfillProgress.fromJSON(stored);
  } finally {
    Array.prototype.sort = original;
  }
  assert.equal(sorts, 1);
  assert.deepEqual(restored.toJSON(), [...stored].reverse());
});

/** The linear scan that `isCovered` used before. */
function coveredByScan(ranges: readonly SlotRange[], { from, to }: SlotRange): boolean {
  return ranges.some((done) => done.from <= from && to <= done.to);
}

test("isCovered matches a linear scan for every range in the domain of random checkpoints", () => {
  let covered = 0;
  let uncovered = 0;
  fc.assert(fc.property(fc.array(fc.oneof({ weight: 6, arbitrary: shortRange }, { weight: 1, arbitrary: rangeInDomain }), { maxLength: 16 }), (marked) => {
    const progress = BackfillProgress.fromJSON(marked);
    const ranges = runsOfTickedSlots(marked, DOMAIN);
    for (let from = 0; from < DOMAIN; from += 1) {
      for (let to = from; to < DOMAIN; to += 1) {
        const expected = coveredByScan(ranges, { from, to });
        if (progress.isCovered({ from, to }) !== expected) assert.fail(`${from}-${to} should be ${expected} in ${JSON.stringify(ranges)}`);
        if (expected) covered += 1;
        else uncovered += 1;
      }
    }
  }), { seed: SEED, numRuns: 200 });
  assert.ok(covered > 1_000 && uncovered > 1_000, `${covered} covered and ${uncovered} uncovered probes`);
});

test("isCovered refuses an invalid range, even before anything is done", () => {
  for (const progress of [new BackfillProgress(), BackfillProgress.fromJSON([{ from: 0, to: 9 }])]) {
    assert.equal(progress.isCovered({ from: 20, to: 20 }), false);
    assert.throws(() => progress.isCovered({ from: 5, to: 4 }), RangeError);
    assert.throws(() => progress.isCovered({ from: -1, to: 4 }), RangeError);
    assert.throws(() => progress.isCovered({ from: 0.5, to: 4 }), RangeError);
    assert.throws(() => progress.isCovered(null as unknown as SlotRange), TypeError);
  }
});

test("isCovered reads a logarithmic number of ranges from a large checkpoint", () => {
  const count = 4_096;
  const stored = Array.from({ length: count }, (_, index) => ({ from: index * 10, to: index * 10 + 4 }));
  const progress = BackfillProgress.fromJSON(stored);
  const inner = progress as unknown as { ranges: SlotRange[] };
  assert.equal(inner.ranges.length, count);
  let reads = 0;
  inner.ranges = new Proxy(inner.ranges, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/u.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  let worst = 0;
  for (let index = 0; index < count; index += 1) {
    const from = index * 10;
    for (const [probe, expected] of [[{ from: from + 1, to: from + 4 }, true], [{ from: from + 4, to: from + 5 }, false]] as const) {
      reads = 0;
      assert.equal(progress.isCovered(probe), expected);
      worst = Math.max(worst, reads);
    }
  }
  // Halving 4,096 ranges takes at most 13 reads, and one more checks the end of the range it found.
  assert.ok(worst > 0 && worst <= 14, `a probe read ${worst} ranges`);
});
