import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalEventId, mergeReplayOccurrence, validateEvent } from "@bark/stream";
import {
  expectedSoakCounts, SOAK_BATCH_SIZE, SOAK_FULL_EVENTS, SOAK_PROJECTS, SOAK_SEED, SOAK_SMOKE_EVENTS,
  SOAK_VENUES, syntheticBatch, syntheticBatches, type SyntheticSoakEvent,
} from "./ingest-soak-generator.synthetic.js";

test("synthetic soak offsets reproduce the same deliveries at any batch boundary", () => {
  const start = SOAK_FULL_EVENTS - 37;
  const expected = syntheticBatch(SOAK_SEED, start, 37);
  assert.deepEqual(expected, syntheticBatch(SOAK_SEED, start, 37));
  assert.deepEqual([...syntheticBatches(SOAK_SEED, SOAK_FULL_EVENTS, 11, start)].flat(), expected);
  assert.notDeepEqual(syntheticBatch(SOAK_SEED + 1, start, 37), expected);
  assert.deepEqual(syntheticBatch(SOAK_SEED, SOAK_FULL_EVENTS, 0), []);
  assert.throws(() => syntheticBatch(-1, 0, 1), RangeError);
  assert.throws(() => syntheticBatch(SOAK_SEED, -1, 1), RangeError);
  assert.throws(() => syntheticBatch(SOAK_SEED, SOAK_FULL_EVENTS, 1), RangeError);
  assert.throws(() => [...syntheticBatches(SOAK_SEED, 1, 0)], RangeError);
  assert.throws(() => [...syntheticBatches(SOAK_SEED, 1, 1, 2)], RangeError);
});

test("synthetic soak delivers valid distinct venues, projects, slots and replay cases", () => {
  const seen = new Map<string, SyntheticSoakEvent>();
  const mints = new Set<string>(), venues = new Set<string>(), slots = new Set<number>(), prices = new Set<number>();
  let deliveries = 0, duplicates = 0, enrichments = 0, conflicts = 0, orderReversals = 0;
  let lastSlot = -1;
  for (const batch of syntheticBatches(SOAK_SEED, SOAK_SMOKE_EVENTS, SOAK_BATCH_SIZE)) {
    assert.ok(batch.length <= SOAK_BATCH_SIZE);
    for (const event of batch) {
      assert.equal(event.synthetic, true);
      assert.equal(event.payload.synthetic, true);
      assert.equal(event.kind, "trade");
      assert.deepEqual(validateEvent(event), []);
      assert.match(event.signature, /^synthetic-/);
      assert.match(event.mint!, /^synthetic-/);
      assert.match(event.pool!, /^synthetic-/);
      assert.match(event.payload.quoteMint!, /^synthetic-/);
      assert.ok(event.payload.baseSize > BigInt(Number.MAX_SAFE_INTEGER));
      if (event.slot < lastSlot) orderReversals++;
      lastSlot = event.slot;
      deliveries++;
      mints.add(event.mint!); venues.add(event.source); slots.add(event.slot); prices.add(event.payload.price);
      const id = canonicalEventId(event);
      const previous = seen.get(id);
      if (previous === undefined) {
        seen.set(id, event);
        continue;
      }
      duplicates++;
      const merged = mergeReplayOccurrence(previous, event);
      if (merged.conflictFields.length) {
        conflicts++;
        assert.notEqual(event.slot, previous.slot);
        assert.deepEqual(merged.event, previous);
      } else if (event.transactionIndex !== undefined && previous.transactionIndex === undefined) {
        enrichments++;
        assert.equal(merged.event.payload.trader, event.payload.trader);
        seen.set(id, merged.event);
      } else {
        assert.deepEqual(merged.event, previous);
      }
    }
  }
  assert.deepEqual({ events: deliveries, accepted: seen.size, duplicates, enrichments, conflicts }, expectedSoakCounts(SOAK_SMOKE_EVENTS));
  assert.equal(mints.size, SOAK_PROJECTS);
  assert.deepEqual([...venues].sort(), [...SOAK_VENUES].sort());
  assert.ok(slots.size > 100);
  assert.ok(prices.size > 1);
  assert.ok(orderReversals > 0);
});

test("synthetic soak has exact scale counts and restart-compatible prefixes", () => {
  assert.deepEqual(expectedSoakCounts(SOAK_FULL_EVENTS), {
    events: 1_000_000, accepted: 700_000, duplicates: 300_000, enrichments: 100_000, conflicts: 100_000,
  });
  const expectedGroup = syntheticBatch(SOAK_SEED, 0, 10);
  const first = expectedGroup[1]!, enriched = expectedGroup[8]!;
  const replacement = expectedGroup[9]!;
  assert.equal(first.transactionIndex, undefined);
  assert.notEqual(enriched.transactionIndex, undefined);
  assert.deepEqual(mergeReplayOccurrence(enriched, first).event, enriched, "retry after persisted enrichment");
  assert.deepEqual(mergeReplayOccurrence(expectedGroup[2]!, replacement).event, expectedGroup[2]!);
  for (let count = 0; count <= 10; count++) {
    const group = syntheticBatch(SOAK_SEED, 0, count);
    assert.equal(expectedSoakCounts(count).accepted, new Set(group.map(canonicalEventId)).size);
    assert.equal(expectedSoakCounts(count).duplicates, count - new Set(group.map(canonicalEventId)).size);
    assert.equal(expectedSoakCounts(count).enrichments, count >= 9 ? 1 : 0);
    assert.equal(expectedSoakCounts(count).conflicts, count >= 10 ? 1 : 0);
  }
});
