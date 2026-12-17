import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyRollback, type CommittedEvent } from "../src/rollback.js";
import { eventId, type EventEnvelope, type EventKind, type EventSource } from "../src/events.js";
import {
  createDedupeWindow,
  type DedupeDecision,
  type DedupeEviction,
  type DedupeWindowPolicy,
} from "../src/dedupe-window.js";

function ev(
  signature: string,
  slot: number,
  index = 0,
  source: EventSource = "pumpfun",
  kind: EventKind = "trade",
): EventEnvelope {
  return {
    id: eventId(signature, index, source, kind),
    kind,
    source,
    slot,
    index,
    blockTime: 1_700_000_000 + slot,
    signature,
    payload: { synthetic: true },
  };
}

const key = (signature: string, index = 0): string => eventId(signature, index, "pumpfun", "trade");

function statusOf(decision: DedupeDecision): string {
  return decision.status;
}

function evictedOf(decision: DedupeDecision): readonly DedupeEviction[] {
  assert.equal(decision.status, "admitted");
  return decision.status === "admitted" ? decision.evicted : [];
}

describe("createDedupeWindow", () => {
  test("a repeat at the same slot is dropped as a duplicate and counted", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 10 });
    const first = window.observe(ev("sig-a", 500));
    assert.deepEqual(first, { status: "admitted", key: key("sig-a"), slot: 500, evicted: [] });
    assert.deepEqual(window.observe(ev("sig-a", 500)), {
      status: "duplicate", key: key("sig-a"), slot: 500, firstSlot: 500,
    });
    assert.equal(statusOf(window.observe(ev("sig-a", 500))), "duplicate");
    const counts = window.counts();
    assert.equal(counts.observed, 3);
    assert.equal(counts.admitted, 1);
    assert.equal(counts.duplicates, 2);
    assert.equal(counts.held, 1);
  });

  test("a legacy id and the canonical id of one occurrence share a key", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 10 });
    const legacy = { ...ev("sig-a", 7, 3), id: eventId("sig-a", 3) };
    assert.equal(statusOf(window.observe(legacy)), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-a", 7, 3))), "duplicate");
  });

  test("another instruction index in the same transaction passes", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 10 });
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 0))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 1))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 1))), "duplicate");
    assert.deepEqual(window.remembered(), [{ key: key("sig-a", 0), slot: 9 }, { key: key("sig-a", 1), slot: 9 }]);
  });

  test("ordinal 0 of another kind or source in one transaction is a distinct event", () => {
    // The index counts per source and kind; a bare signature:index key would wrongly drop real events.
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 10 });
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 0, "pumpfun", "trade"))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 0, "pumpfun", "fee-claim"))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-a", 9, 0, "pumpswap", "trade"))), "admitted");
    assert.equal(window.counts().duplicates, 0);
  });

  test("the same key at another slot is a slot conflict: dropped, reported apart, first sighting kept", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 10 });
    window.observe(ev("sig-a", 40));
    assert.deepEqual(window.observe(ev("sig-a", 41)), {
      status: "slot-conflict", key: key("sig-a"), slot: 41, firstSlot: 40,
    });
    const counts = window.counts();
    assert.equal(counts.slotConflicts, 1);
    assert.equal(counts.duplicates, 0);
    assert.equal(window.highestSlot(), 40, "a conflicting repeat never advances the horizon");
    assert.deepEqual(window.remembered(), [{ key: key("sig-a"), slot: 40 }]);
  });

  test("keys older than the slot horizon are evicted and their slots become unknown", () => {
    const window = createDedupeWindow({ horizonSlots: 10, maxEntries: 100 });
    window.observe(ev("sig-a", 100));
    window.observe(ev("sig-b", 101));
    assert.deepEqual(evictedOf(window.observe(ev("sig-c", 110))), [], "slot 100 is exactly at the horizon");
    assert.deepEqual(evictedOf(window.observe(ev("sig-d", 111))), [{ key: key("sig-a"), slot: 100, cause: "horizon" }]);
    assert.equal(window.floorSlot(), 101);
    // A replay of the evicted key is undecidable here and must never be read as new.
    assert.deepEqual(window.observe(ev("sig-a", 100)), {
      status: "unknown", key: key("sig-a"), slot: 100, reason: "older-than-horizon", floorSlot: 101,
    });
    assert.equal(statusOf(window.observe(ev("sig-b", 101))), "duplicate");
    assert.equal(statusOf(window.observe(ev("sig-e", 101))), "admitted");
    const counts = window.counts();
    assert.equal(counts.evictedByHorizon, 1);
    assert.equal(counts.unknown, 1);
    assert.deepEqual(counts.unknownByReason, { "older-than-horizon": 1, "evicted-for-capacity": 0 });
  });

  test("a slot jump past the horizon evicts every older key in eviction order", () => {
    const window = createDedupeWindow({ horizonSlots: 5, maxEntries: 100 });
    window.observe(ev("sig-b", 20));
    window.observe(ev("sig-a", 18));
    window.observe(ev("sig-c", 20));
    const evicted = evictedOf(window.observe(ev("sig-z", 1_000)));
    assert.deepEqual(evicted.map((e) => [e.key, e.slot]), [[key("sig-a"), 18], [key("sig-b"), 20], [key("sig-c"), 20]]);
    assert.deepEqual(window.remembered(), [{ key: key("sig-z"), slot: 1_000 }]);
  });

  test("a zero horizon keeps only the highest admitted slot", () => {
    const window = createDedupeWindow({ horizonSlots: 0, maxEntries: 100 });
    window.observe(ev("sig-a", 3));
    window.observe(ev("sig-b", 3));
    window.observe(ev("sig-c", 4));
    assert.deepEqual(window.remembered(), [{ key: key("sig-c"), slot: 4 }]);
    assert.equal(statusOf(window.observe(ev("sig-a", 3))), "unknown");
  });

  test("out-of-order slots inside the horizon are admitted once and deduped", () => {
    const window = createDedupeWindow({ horizonSlots: 30, maxEntries: 100 });
    window.observe(ev("sig-tip", 120));
    assert.equal(statusOf(window.observe(ev("sig-late", 95))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-late", 95))), "duplicate");
    assert.equal(statusOf(window.observe(ev("sig-mid", 90))), "admitted", "slot 90 is the floor itself");
    assert.equal(statusOf(window.observe(ev("sig-old", 89))), "unknown");
    assert.equal(window.highestSlot(), 120, "a late slot never moves the horizon back");
    assert.deepEqual(window.remembered().map((e) => e.slot), [90, 95, 120]);
  });

  test("the entry cap evicts the lowest slot first, then the earliest admission, and never exceeds the cap", () => {
    const window = createDedupeWindow({ horizonSlots: 1_000, maxEntries: 3 });
    window.observe(ev("sig-a", 5));
    window.observe(ev("sig-b", 3));
    window.observe(ev("sig-c", 5));
    assert.deepEqual(evictedOf(window.observe(ev("sig-d", 4))), [{ key: key("sig-b"), slot: 3, cause: "capacity" }]);
    assert.deepEqual(evictedOf(window.observe(ev("sig-e", 6))), [{ key: key("sig-d"), slot: 4, cause: "capacity" }]);
    // Slot 5 holds two keys; the earlier admission (sig-a) leaves first.
    assert.deepEqual(evictedOf(window.observe(ev("sig-f", 6))), [{ key: key("sig-a"), slot: 5, cause: "capacity" }]);
    assert.deepEqual(window.remembered(), [
      { key: key("sig-c"), slot: 5 },
      { key: key("sig-e"), slot: 6 },
      { key: key("sig-f"), slot: 6 },
    ]);
    assert.equal(window.counts().held, 3);
    assert.equal(window.counts().evictedByCapacity, 3);
    assert.equal(window.floorSlot(), 6);
  });

  test("a key evicted for capacity replays as unknown, never as admitted", () => {
    const window = createDedupeWindow({ horizonSlots: 1_000, maxEntries: 2 });
    window.observe(ev("sig-a", 10));
    window.observe(ev("sig-b", 11));
    window.observe(ev("sig-c", 12));
    assert.deepEqual(window.observe(ev("sig-a", 10)), {
      status: "unknown", key: key("sig-a"), slot: 10, reason: "evicted-for-capacity", floorSlot: 11,
    });
    // sig-b at slot 11 is still held; a new key at slot 11 is provably new.
    assert.equal(statusOf(window.observe(ev("sig-b", 11))), "duplicate");
    assert.equal(statusOf(window.observe(ev("sig-n", 11))), "admitted");
    assert.equal(window.counts().unknownByReason["evicted-for-capacity"], 1);
  });

  test("an admission below every held key in a full window evicts itself at once", () => {
    const window = createDedupeWindow({ horizonSlots: 1_000, maxEntries: 2 });
    window.observe(ev("sig-a", 50));
    window.observe(ev("sig-b", 51));
    const decision = window.observe(ev("sig-old", 49));
    assert.deepEqual(evictedOf(decision), [{ key: key("sig-old"), slot: 49, cause: "capacity" }]);
    assert.equal(statusOf(window.observe(ev("sig-old", 49))), "unknown");
  });

  test("a rollback clears keys above its slot, so re-delivered events pass", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    window.observe(ev("sig-a", 100));
    window.observe(ev("sig-c", 102));
    window.observe(ev("sig-b", 101));
    const result = window.rollback({ slot: 100 });
    assert.deepEqual(result.cleared, [
      { key: key("sig-b"), slot: 101, cause: "rollback" },
      { key: key("sig-c"), slot: 102, cause: "rollback" },
    ]);
    assert.equal(window.highestSlot(), 100);
    assert.equal(statusOf(window.observe(ev("sig-a", 100))), "duplicate", "the rollback slot itself stays");
    assert.equal(statusOf(window.observe(ev("sig-b", 101))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-c", 103))), "admitted", "the replacement fork may move the slot");
    assert.equal(window.counts().clearedByRollback, 2);
    assert.deepEqual(window.rollback({ slot: 103 }).cleared, [], "a notice at or above the tip clears nothing");
  });

  test("the same notice applied twice clears nothing the second time", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    for (const slot of [10, 11, 12, 13]) window.observe(ev("sig-" + slot, slot));
    assert.equal(window.rollback({ slot: 11 }).cleared.length, 2);
    const again = window.rollback({ slot: 11 });
    assert.deepEqual(again, { cleared: [], floorSlot: 0 });
    assert.deepEqual(window.remembered().map((e) => e.slot), [10, 11]);
  });

  test("a rollback below the floor lowers it, since slots above the notice now hold nothing valid", () => {
    const window = createDedupeWindow({ horizonSlots: 5, maxEntries: 100 });
    window.observe(ev("sig-a", 100));
    window.observe(ev("sig-b", 120));
    assert.equal(window.floorSlot(), 115);
    assert.equal(statusOf(window.observe(ev("sig-a", 100))), "unknown");
    const result = window.rollback({ slot: 99 });
    assert.deepEqual(result.cleared.map((e) => e.key), [key("sig-b")]);
    assert.equal(result.floorSlot, 100);
    assert.equal(window.highestSlot(), 99);
    assert.equal(statusOf(window.observe(ev("sig-a", 100))), "admitted");
    assert.equal(statusOf(window.observe(ev("sig-x", 99))), "unknown", "memory below the notice stays given up");
  });

  test("a rollback also lowers the capacity floor above its slot", () => {
    const window = createDedupeWindow({ horizonSlots: 1_000, maxEntries: 1 });
    window.observe(ev("sig-a", 30));
    window.observe(ev("sig-b", 31));
    assert.equal(window.floorSlot(), 31);
    window.rollback({ slot: 29 });
    assert.equal(window.floorSlot(), 30);
    assert.equal(statusOf(window.observe(ev("sig-a", 30))), "admitted");
  });

  test("a rollback matches applyRollback on which observations are above the notice", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    const delivered: CommittedEvent[] = [];
    for (const [signature, slot] of [["sig-a", 200], ["sig-b", 203], ["sig-c", 201], ["sig-d", 204]] as const) {
      const event = ev(signature, slot);
      window.observe(event);
      delivered.push({ event, commitment: "processed" });
    }
    const removed = applyRollback(delivered, { slot: 201 }).removed.map((o) => o.event.id);
    assert.deepEqual(window.rollback({ slot: 201 }).cleared.map((e) => e.key), removed);
  });

  test("malformed events are refused, counted and never remembered", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    const bad: EventEnvelope[] = [
      ev("", 5),
      { ...ev("sig-a", -1) },
      { ...ev("sig-a", 1.5) },
      { ...ev("sig-a", 5), index: -1 },
      { ...ev("sig-a", 5), kind: "mystery" as EventKind },
      { ...ev("sig-a", 5), source: "elsewhere" as EventSource },
      { ...ev("sig-a", 5), id: "sig-b:pumpfun:trade:0" },
      { ...ev("sig-a", 5), blockTime: Number.NaN },
      { ...ev("sig-a", 5), signature: undefined as unknown as string },
      null as unknown as EventEnvelope,
    ];
    for (const event of bad) {
      const decision = window.observe(event);
      assert.equal(decision.status, "refused");
      assert.ok(decision.status === "refused" && decision.errors.length > 0);
    }
    const counts = window.counts();
    assert.equal(counts.refused, bad.length);
    assert.equal(counts.observed, bad.length);
    assert.equal(counts.held, 0);
    assert.equal(window.highestSlot(), undefined);
    assert.equal(statusOf(window.observe(ev("sig-a", 5))), "admitted");
  });

  test("prototype-shaped signatures are ordinary keys", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    for (const signature of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      assert.equal(statusOf(window.observe(ev(signature, 1))), "admitted", signature);
      assert.equal(statusOf(window.observe(ev(signature, 1))), "duplicate", signature);
    }
    assert.equal(window.remembered().length, 4);
    assert.equal(window.counts().duplicates, 4);
  });

  test("an invalid policy or rollback notice throws rather than picking some default value", () => {
    const policies: unknown[] = [
      { horizonSlots: -1, maxEntries: 1 },
      { horizonSlots: 1.5, maxEntries: 1 },
      { horizonSlots: Number.NaN, maxEntries: 1 },
      { maxEntries: 1 },
      { horizonSlots: 1, maxEntries: 0 },
      { horizonSlots: 1, maxEntries: Number.POSITIVE_INFINITY },
      { horizonSlots: 1 },
    ];
    for (const policy of policies) {
      assert.throws(() => createDedupeWindow(policy as DedupeWindowPolicy), RangeError, JSON.stringify(policy));
    }
    const window = createDedupeWindow({ horizonSlots: 1, maxEntries: 1 });
    for (const slot of [-1, 2.5, Number.NaN, undefined]) {
      assert.throws(() => window.rollback({ slot: slot as number }), RangeError);
    }
  });

  test("returned snapshots are copies and observed envelopes stay unmodified", () => {
    const window = createDedupeWindow({ horizonSlots: 100, maxEntries: 100 });
    const event = ev("sig-a", 3);
    const before = JSON.stringify(event);
    window.observe(event);
    assert.equal(JSON.stringify(event), before);
    window.remembered().pop();
    const counts = window.counts();
    counts.unknownByReason["older-than-horizon"] = 99;
    assert.equal(window.remembered().length, 1);
    assert.equal(window.counts().unknownByReason["older-than-horizon"], 0);
  });
});

/** Deterministic 32-bit LCG (Numerical Recipes constants), so every run sees the same stream. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state;
  };
}

/**
 * Reference model of the same contract on a plain array with linear scans: no heap, no lookup record.
 * Used only to cross-check the window's decisions and eviction order on random traffic.
 */
function referenceWindow(policy: DedupeWindowPolicy) {
  let held: Array<{ key: string; slot: number; seq: number }> = [];
  let seq = 0;
  let highest: number | undefined;
  let horizonFloor = 0;
  let capacityFloor = 0;
  const lowest = () => held.reduce((best, item) =>
    item.slot < best.slot || (item.slot === best.slot && item.seq < best.seq) ? item : best);
  const take = (item: { key: string; slot: number }) => {
    held = held.filter((h) => h !== item);
  };
  return {
    observe(event: EventEnvelope): string {
      const k = eventId(event.signature, event.index, event.source, event.kind);
      const found = held.find((h) => h.key === k);
      if (found !== undefined) return found.slot === event.slot ? "duplicate" : "slot-conflict";
      if (event.slot < Math.max(horizonFloor, capacityFloor)) return "unknown";
      const evicted: string[] = [];
      if (highest === undefined || event.slot > highest) {
        highest = event.slot;
        horizonFloor = Math.max(horizonFloor, event.slot - policy.horizonSlots);
        while (held.length > 0 && lowest().slot < horizonFloor) {
          const item = lowest();
          take(item);
          evicted.push("h:" + item.key);
        }
      }
      held.push({ key: k, slot: event.slot, seq });
      seq += 1;
      while (held.length > policy.maxEntries) {
        const item = lowest();
        take(item);
        capacityFloor = Math.max(capacityFloor, item.slot + 1);
        evicted.push("c:" + item.key);
      }
      return "admitted " + evicted.join(",");
    },
    rollback(slot: number): string {
      const gone = held.filter((h) => h.slot > slot)
        .sort((a, b) => a.slot - b.slot || a.seq - b.seq).map((h) => h.key);
      held = held.filter((h) => h.slot <= slot);
      if (highest !== undefined && slot < highest) highest = slot;
      horizonFloor = Math.min(horizonFloor, slot + 1);
      capacityFloor = Math.min(capacityFloor, slot + 1);
      return gone.join(",");
    },
  };
}

describe("createDedupeWindow on synthetic traffic", () => {
  test("decisions and eviction order match a plain-array reference model", () => {
    const hits = {
      admitted: 0, duplicates: 0, slotConflicts: 0, unknown: 0, evictedByCapacity: 0, evictedByHorizon: 0, clearedByRollback: 0,
    };
    for (const [seed, policy] of [
      [1, { horizonSlots: 8, maxEntries: 16 }],
      [2, { horizonSlots: 40, maxEntries: 5 }],
      [3, { horizonSlots: 0, maxEntries: 3 }],
      [4, { horizonSlots: 1_000, maxEntries: 64 }],
    ] as const) {
      const next = lcg(seed);
      const window = createDedupeWindow(policy);
      const model = referenceWindow(policy);
      let tip = 1_000;
      for (let step = 0; step < 4_000; step += 1) {
        const roll = next() % 100;
        if (roll < 3) {
          const slot = Math.max(0, tip - (next() % 20));
          const got = window.rollback({ slot }).cleared.map((e) => e.key).join(",");
          assert.equal(got, model.rollback(slot), "seed " + seed + " step " + step + " rollback");
          tip = slot;
          continue;
        }
        if (roll < 60) tip += next() % 3;
        const slot = Math.max(0, tip - (next() % 50));
        const event = ev("sig-" + (next() % 300), slot, next() % 2);
        const decision = window.observe(event);
        const got = decision.status === "admitted"
          ? "admitted " + decision.evicted.map((e) => (e.cause === "horizon" ? "h:" : "c:") + e.key).join(",")
          : decision.status;
        assert.equal(got, model.observe(event), "seed " + seed + " step " + step);
        assert.ok(window.counts().held <= policy.maxEntries);
      }
      const counts = window.counts();
      for (const name of ["admitted", "duplicates", "slotConflicts", "unknown", "evictedByCapacity", "clearedByRollback"] as const) {
        hits[name] += counts[name];
      }
      hits.evictedByHorizon += counts.evictedByHorizon;
    }
    // The random walk must reach every decision and every eviction cause, or the comparison proves little.
    for (const [name, total] of Object.entries(hits)) assert.ok(total > 0, name + " never happened");
  });

  test("100k events with replays stay bounded, and every single event is accounted for", () => {
    const policy = { horizonSlots: 150, maxEntries: 2_048 };
    const window = createDedupeWindow(policy);
    const next = lcg(20_261_217);
    // Eight fresh events per slot; a replay re-sends one of the last 64 fresh events at its original slot.
    const slotOf = (id: number): number => 300_000_000 + Math.floor(id / 8);
    let maxHeld = 0;
    let fresh = 0;
    let replays = 0;
    let admittedSeen = 0;
    for (let n = 0; n < 100_000; n += 1) {
      // One in four deliveries is a replay, as a reconnect or an overlapping backfill would produce.
      const replay = fresh > 0 && next() % 4 === 0;
      const id = replay ? fresh - 1 - (next() % Math.min(fresh, 64)) : fresh;
      if (replay) replays += 1;
      else fresh += 1;
      const decision = window.observe(ev("sig-" + id.toString(36), slotOf(id)));
      assert.equal(decision.status, replay ? "duplicate" : "admitted", "delivery " + n);
      if (decision.status === "admitted") admittedSeen += 1;
      maxHeld = Math.max(maxHeld, window.counts().held);
    }
    const counts = window.counts();
    assert.equal(counts.observed, 100_000);
    assert.equal(counts.admitted, admittedSeen);
    assert.equal(counts.admitted, fresh);
    assert.equal(counts.duplicates, replays);
    assert.ok(replays > 20_000, "replays " + replays);
    assert.equal(counts.slotConflicts + counts.unknown + counts.refused + counts.evictedByCapacity, 0);
    // Here the horizon alone bounds memory: 151 slots, 8 events in each slot.
    assert.ok(maxHeld <= 151 * 8, "held " + maxHeld);
    assert.equal(counts.held, window.remembered().length);
    assert.equal(counts.evictedByHorizon, counts.admitted - counts.held);
  });

  test("a cap far below the traffic holds exactly the cap and reports lost replays as unknown", () => {
    const window = createDedupeWindow({ horizonSlots: 1_000_000, maxEntries: 100 });
    for (let n = 0; n < 100_000; n += 1) window.observe(ev("sig-" + n, n));
    const counts = window.counts();
    assert.equal(counts.held, 100);
    assert.equal(counts.evictedByCapacity, 99_900);
    assert.deepEqual(window.remembered().map((e) => e.slot), Array.from({ length: 100 }, (_, i) => 99_900 + i));
    assert.equal(statusOf(window.observe(ev("sig-0", 0))), "unknown");
    assert.equal(statusOf(window.observe(ev("sig-99999", 99_999))), "duplicate");
  });
});
