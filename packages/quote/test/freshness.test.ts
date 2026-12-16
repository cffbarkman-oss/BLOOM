import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { checkQuoteFreshness } from "../src/index.js";
import type { QuoteAgeNow, QuoteAgeStamp, QuoteFreshnessLimits, QuoteFreshnessVerdict } from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

const U64_MAX = 0xffff_ffff_ffff_ffffn;
// Synthetic observations: slot 1_000 at Unix second 5_000, limits of 150 slots and 60 seconds.
const stamp: QuoteAgeStamp = { quotedSlot: 1_000n, quotedAt: 5_000 };
const limits: QuoteFreshnessLimits = { maxAgeSlots: 150n, maxAgeSeconds: 60 };
const at = (slot: QuoteAgeNow["slot"], now: QuoteAgeNow["now"]): QuoteAgeNow => ({ slot, now });

function refused(verdict: QuoteFreshnessVerdict): Exclude<QuoteFreshnessVerdict, { state: "fresh" }> {
  if (verdict.state === "fresh") assert.fail("expected a refusal, got a fresh verdict");
  return verdict;
}

describe("quote freshness guard", () => {
  test("a quote inside both limits is fresh and reports both ages", () => {
    assert.deepEqual(checkQuoteFreshness(stamp, at(1_010n, 5_004), limits), {
      state: "fresh",
      slots: { state: "fresh", ageSlots: 10n, maxAgeSlots: 150n },
      time: { state: "fresh", ageSeconds: 4, maxAgeSeconds: 60 },
    });
  });

  test("limits are inclusive: an age equal to each limit passes", () => {
    const verdict = checkQuoteFreshness(stamp, at(1_150n, 5_060), limits);
    assert.equal(verdict.state, "fresh");
    assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: 150n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.time, { state: "fresh", ageSeconds: 60, maxAgeSeconds: 60 });
  });

  test("one slot past the slot limit is stale even while wall time is fresh", () => {
    const verdict = refused(checkQuoteFreshness(stamp, at(1_151n, 5_000), limits));
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["slot-age-over-limit"]);
    assert.deepEqual(verdict.slots,
      { state: "stale", reason: "slot-age-over-limit", ageSlots: 151n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.time, { state: "fresh", ageSeconds: 0, maxAgeSeconds: 60 });
  });

  test("one second past the time limit is stale even while slots are fresh", () => {
    const verdict = refused(checkQuoteFreshness(stamp, at(1_000n, 5_061), limits));
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["time-age-over-limit"]);
    assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: 0n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.time,
      { state: "stale", reason: "time-age-over-limit", ageSeconds: 61, maxAgeSeconds: 60 });
  });

  test("both limits exceeded lists both reasons, slots first", () => {
    const verdict = refused(checkQuoteFreshness(stamp, at(9_000n, 9_000), limits));
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["slot-age-over-limit", "time-age-over-limit"]);
  });

  test("zero limits accept only the quoted slot and second", () => {
    const zero: QuoteFreshnessLimits = { maxAgeSlots: 0n, maxAgeSeconds: 0 };
    assert.equal(checkQuoteFreshness(stamp, at(1_000n, 5_000), zero).state, "fresh");
    assert.deepEqual(refused(checkQuoteFreshness(stamp, at(1_001n, 5_000), zero)).reasons, ["slot-age-over-limit"]);
    assert.deepEqual(refused(checkQuoteFreshness(stamp, at(1_000n, 5_001), zero)).reasons, ["time-age-over-limit"]);
  });

  test("each unknown observation gives an unknown verdict with its own reason", () => {
    const cases: [QuoteAgeStamp, QuoteAgeNow, string][] = [
      [{ ...stamp, quotedSlot: "unknown" }, at(1_010n, 5_004), "quote-slot-unknown"],
      [stamp, at("unknown", 5_004), "current-slot-unknown"],
      [{ ...stamp, quotedAt: "unknown" }, at(1_010n, 5_004), "quote-time-unknown"],
      [stamp, at(1_010n, "unknown"), "current-time-unknown"],
    ];
    for (const [quoted, current, reason] of cases) {
      const verdict = refused(checkQuoteFreshness(quoted, current, limits));
      assert.equal(verdict.state, "unknown", reason);
      assert.deepEqual(verdict.reasons, [reason]);
    }
    const blind = refused(checkQuoteFreshness(
      { quotedSlot: "unknown", quotedAt: "unknown" }, at("unknown", "unknown"), limits));
    assert.equal(blind.state, "unknown");
    assert.deepEqual(blind.reasons, ["quote-slot-unknown", "quote-time-unknown"]);
    assert.deepEqual(blind.slots, { state: "unknown", reason: "quote-slot-unknown", maxAgeSlots: 150n });
    assert.deepEqual(blind.time, { state: "unknown", reason: "quote-time-unknown", maxAgeSeconds: 60 });
  });

  test("a quote stamped after the current observation is unknown, never zero age", () => {
    const slotAhead = refused(checkQuoteFreshness(stamp, at(999n, 5_004), limits));
    assert.equal(slotAhead.state, "unknown");
    assert.deepEqual(slotAhead.reasons, ["quote-slot-after-current"]);
    const timeAhead = refused(checkQuoteFreshness(stamp, at(1_010n, 4_999), limits));
    assert.equal(timeAhead.state, "unknown");
    assert.deepEqual(timeAhead.reasons, ["quote-time-after-current"]);
  });

  test("stale wins over unknown and both reasons are kept", () => {
    const verdict = refused(checkQuoteFreshness(stamp, at(2_000n, "unknown"), limits));
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["slot-age-over-limit", "current-time-unknown"]);
  });

  test("malformed slot and time values are unknown, never fresh", () => {
    const badSlots: unknown[] = [-1n, U64_MAX + 1n, 1_000, "1000", null, undefined];
    for (const bad of badSlots) {
      const quoted = { ...stamp, quotedSlot: bad } as unknown as QuoteAgeStamp;
      assert.deepEqual(refused(checkQuoteFreshness(quoted, at(1_010n, 5_004), limits)).reasons,
        ["quote-slot-unknown"], String(bad));
      const current = at(bad as bigint, 5_004);
      assert.deepEqual(refused(checkQuoteFreshness(stamp, current, limits)).reasons,
        ["current-slot-unknown"], String(bad));
    }
    const badTimes: unknown[] = [-1, 5_000.5, Number.NaN, Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1, 5_000n, "5000", null, undefined];
    for (const bad of badTimes) {
      const quoted = { ...stamp, quotedAt: bad } as unknown as QuoteAgeStamp;
      assert.deepEqual(refused(checkQuoteFreshness(quoted, at(1_010n, 5_004), limits)).reasons,
        ["quote-time-unknown"], String(bad));
      const current = at(1_010n, bad as number);
      assert.deepEqual(refused(checkQuoteFreshness(stamp, current, limits)).reasons,
        ["current-time-unknown"], String(bad));
    }
  });

  test("slots span the whole u64 range", () => {
    const wide: QuoteFreshnessLimits = { maxAgeSlots: U64_MAX, maxAgeSeconds: 60 };
    const verdict = checkQuoteFreshness({ ...stamp, quotedSlot: 0n }, at(U64_MAX, 5_004), wide);
    assert.equal(verdict.state, "fresh");
    assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: U64_MAX, maxAgeSlots: U64_MAX });
    assert.equal(checkQuoteFreshness({ ...stamp, quotedSlot: U64_MAX }, at(U64_MAX, 5_004), limits).state, "fresh");
  });

  test("invalid limits throw a RangeError instead of picking a default", () => {
    const badLimits: unknown[] = [
      { maxAgeSlots: -1n, maxAgeSeconds: 60 },
      { maxAgeSlots: U64_MAX + 1n, maxAgeSeconds: 60 },
      { maxAgeSlots: 150, maxAgeSeconds: 60 },
      { maxAgeSeconds: 60 },
      { maxAgeSlots: 150n, maxAgeSeconds: -1 },
      { maxAgeSlots: 150n, maxAgeSeconds: 1.5 },
      { maxAgeSlots: 150n, maxAgeSeconds: Number.NaN },
      { maxAgeSlots: 150n, maxAgeSeconds: 60n },
      { maxAgeSlots: 150n },
    ];
    for (const bad of badLimits) {
      assert.throws(() => checkQuoteFreshness(stamp, at(1_010n, 5_004), bad as QuoteFreshnessLimits),
        RangeError);
    }
  });

  test("the verdict is frozen and the inputs are left unchanged", () => {
    const quoted = { ...stamp };
    const current = at(1_151n, 5_004);
    const bounds = { ...limits };
    const verdict = refused(checkQuoteFreshness(quoted, current, bounds));
    assert.ok(Object.isFrozen(verdict));
    assert.ok(Object.isFrozen(verdict.reasons));
    assert.ok(Object.isFrozen(verdict.slots));
    assert.ok(Object.isFrozen(verdict.time));
    assert.deepEqual([quoted, current, bounds], [stamp, at(1_151n, 5_004), limits]);
    assert.ok(Object.isFrozen(checkQuoteFreshness(stamp, at(1_010n, 5_004), limits)));
  });

  test("each input value is read once", () => {
    let reads = 0;
    const slots = [1_000n, 2_000n];
    const quoted = {
      get quotedSlot() { return slots[reads++] ?? "unknown"; },
      quotedAt: 5_000,
    } as QuoteAgeStamp;
    const verdict = checkQuoteFreshness(quoted, at(1_010n, 5_004), limits);
    assert.equal(reads, 1);
    assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: 10n, maxAgeSlots: 150n });
  });

  test("a synthetic quote's received time is the wall-time stamp", () => {
    const { freshness } = syntheticQuote().expiry;
    if (freshness === "unknown") assert.fail("expected a synthetic received time");
    const quoted: QuoteAgeStamp = { quotedSlot: 1_000n, quotedAt: freshness.quotedAt };
    assert.equal(checkQuoteFreshness(quoted, at(1_010n, freshness.quotedAt + 60), limits).state, "fresh");
    assert.deepEqual(refused(checkQuoteFreshness(quoted, at(1_010n, freshness.quotedAt + 61), limits)).reasons,
      ["time-age-over-limit"]);
  });
});
