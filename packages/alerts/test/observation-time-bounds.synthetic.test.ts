/**
 * Observation-time bounds for the concentration, dev-sell and price-cross alerters (synthetic, offline).
 *
 * Every rule, wallet, mint and price below is a synthetic fixture; no network, file or clock is touched.
 * The failure covered is a feed that sends milliseconds or microseconds, not Unix seconds. Such a
 * row must throw before anything is remembered: its dedup key stays free for the corrected row, and no
 * high-water mark, window, phase, throttle or first-touch marker moves.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createConcentrationAlerts, type ConcentrationObservation, type ConcentrationRule } from "../src/concentration-alert.js";
import { createDevSellAlerts, type DevSellRule, type DevSellTrade } from "../src/dev-sell-alert.js";
import { createPriceCrossAlerts, type PriceCrossRule, type PriceReading } from "../src/price-cross-alert.js";
import { BoundedSeenSet, type SeenStats } from "../src/seen-set.js";

// Base58 of 32 repeated bytes, not real wallets or mints.
const MINT = "F83muwL8bL5M9vH5ASB2oxJS2By4mHVNnHJ9BSND9dQk";
const CREATOR = "FBy54Eo9BdNaJ1XabjVx6q5CGMBGSMBCLgxoEpQotxjT";
const NOW = 1_800_000_000;
/** The last second with a four-digit year, taken from the calendar and not from the source. */
const LAST = Date.parse("9999-12-31T23:59:59Z") / 1_000;

const concentrationRule = (over: Partial<ConcentrationRule> = {}): ConcentrationRule => ({
  id: "top10", source: { kind: "token", mint: MINT }, channels: ["app"], topN: 10, thresholdBps: 2_000, ...over,
});
const devSellRule = (over: Partial<DevSellRule> = {}): DevSellRule => ({
  id: "dev-sell", source: { kind: "token", mint: MINT }, channels: ["app"], minSoldBps: 5_000, windowSeconds: 600,
  devWallets: [{ address: CREATOR, role: "creator", attribution: "synthetic create event" }], ...over,
});
const priceRule = (over: Partial<PriceCrossRule> = {}): PriceCrossRule => ({
  id: "above-1000", source: { kind: "token", mint: MINT }, channels: ["app"], threshold: 1_000n, direction: "above",
  bandBps: 100, unit: "quote-atomic-per-token", ...over,
});

const share = (at: number, topAmount: bigint | null): ConcentrationObservation => ({
  mint: MINT, at, topN: 10, topAmount, supply: 1_000_000n, source: "synthetic-fixture", identity: "owner",
});
const sell = (at: number, amount: bigint | null, balanceAfter: bigint | null): DevSellTrade => ({
  mint: MINT, wallet: CREATOR, side: "sell", amount, balanceAfter, at, source: "synthetic-fixture",
});
const price = (at: number, value: bigint | null): PriceReading => ({
  mint: MINT, at, state: value === null ? "unavailable" : "valid", price: value, unit: "quote-atomic-per-token", source: "synthetic-fixture",
});

/** What the three alerters share, so one scenario can drive each of them. */
interface Driver {
  observe(at: number, step: number, key: string): { duplicate: boolean; deliveries: Array<{ ruleId: string; at: number; message: string }> };
  seen(): SeenStats;
}

interface Module {
  name: string;
  /** The refusal of a time past the upper bound. */
  past: RegExp;
  /** The older refusal of a time that is negative or not a number the module takes. */
  malformed: RegExp;
  /** Three rules by default (plain, throttled, first touch), or none. */
  create(seen?: BoundedSeenSet, bare?: "no rules"): Driver;
  /** Seconds after NOW of each step. Step 0 then step 1 make every rule fire at step 1. */
  offsets: readonly number[];
  /** The rules that fire at each step. */
  fires: readonly string[][];
}

/** Two shares, prices or sells per rule are enough to fire; the later steps meet the throttle and first touch. */
const SHARES = [150_000n, 250_000n, 100_000n, null, 300_000n];
const SELLS: ReadonlyArray<readonly [bigint | null, bigint | null]> = [[400n, 1_600n], [600n, 1_000n], [100n, 900n], [500n, 400n], [null, 400n]];
const PRICES = [950n, 1_003n, 900n, null, 1_000n];

const modules: readonly Module[] = [
  {
    name: "concentration",
    past: /^observation time is past the year 9999; expected Unix seconds$/,
    malformed: /^observation time must be finite and nonnegative$/,
    create(seen, bare) {
      const rules = [concentrationRule({ id: "plain" }), concentrationRule({ id: "slow", throttleSeconds: 300 }), concentrationRule({ id: "once", firstTouchOnly: true })];
      const alerts = createConcentrationAlerts({ rules: bare ? [] : rules }, seen);
      return { seen: alerts.seen, observe: (at, step, key) => alerts.observe(share(at, SHARES[step]!), key) };
    },
    offsets: [0, 60, 120, 180, 420],
    fires: [[], ["plain", "slow", "once"], ["plain"], [], ["plain"]],
  },
  {
    name: "dev-sell",
    past: /^trade time is past the year 9999; expected Unix seconds$/,
    malformed: /^trade time must be a nonnegative integer$/,
    create(seen, bare) {
      const rules = [devSellRule({ id: "plain" }), devSellRule({ id: "slow", throttleSeconds: 300 }), devSellRule({ id: "once", firstTouchOnly: true })];
      const alerts = createDevSellAlerts({ rules: bare ? [] : rules }, seen);
      return { seen: alerts.seen, observe: (at, step, key) => alerts.observe(sell(at, ...SELLS[step]!), key) };
    },
    offsets: [0, 60, 120, 420, 480],
    fires: [[], ["plain", "slow", "once"], ["plain"], ["plain", "slow"], []],
  },
  {
    name: "price-cross",
    past: /^reading time is past the year 9999; expected Unix seconds$/,
    malformed: /^reading time must be a nonnegative integer$/,
    create(seen, bare) {
      const rules = [priceRule({ id: "plain" }), priceRule({ id: "slow", throttleSeconds: 600 }), priceRule({ id: "once", firstTouchOnly: true })];
      const alerts = createPriceCrossAlerts({ rules: bare ? [] : rules }, seen);
      return { seen: alerts.seen, observe: (at, step, key) => alerts.observe(price(at, PRICES[step]!), key) };
    },
    offsets: [0, 60, 120, 180, 420],
    fires: [[], ["plain", "slow", "once"], [], [], ["plain"]],
  },
];

/** One instant in two wrong units, then the first refused second. */
const wrongUnits = (at: number): number[] => [at * 1_000, at * 1_000_000, LAST + 1];

const refusal = (message: RegExp) => ({ name: "RangeError", message });

for (const { name, past, malformed, create, offsets, fires } of modules) {
  test(name + ": milliseconds and microseconds throw and leave the dedup key free", () => {
    const alerts = create();
    alerts.observe(NOW, 0, "k0");
    for (const at of wrongUnits(NOW + 60)) {
      assert.throws(() => alerts.observe(at, 1, "k1"), refusal(past), String(at));
      assert.deepEqual(alerts.seen(), { size: 1, capacity: 100_000, evictions: 0 }, String(at));
    }
    // The feed corrects the unit and sends the row again under the same key.
    const corrected = alerts.observe(NOW + 60, 1, "k1");
    assert.equal(corrected.duplicate, false);
    assert.deepEqual(corrected.deliveries.map(delivery => [delivery.ruleId, delivery.at]), [["plain", NOW + 60], ["slow", NOW + 60], ["once", NOW + 60]]);
    assert.equal(alerts.observe(NOW + 60, 1, "k1").duplicate, true, "an accepted key is still remembered");
  });

  test(name + ": valid rows around a refused one give the outcomes of a feed that never had it", () => {
    const clean = create();
    const dirty = create();
    offsets.forEach((offset, step) => {
      const key = "k" + String(step);
      for (const at of wrongUnits(NOW + offset)) {
        // The refused row carries this step's data, then another step's, under this step's key.
        assert.throws(() => dirty.observe(at, step, key), refusal(past));
        assert.throws(() => dirty.observe(at, (step + 1) % offsets.length, key), refusal(past));
      }
      const expected = clean.observe(NOW + offset, step, key);
      assert.deepEqual(expected.deliveries.map(delivery => delivery.ruleId), fires[step], "the scenario itself, step " + String(step));
      assert.deepEqual(dirty.observe(NOW + offset, step, key), expected, "step " + String(step));
      assert.deepEqual(dirty.seen(), clean.seen());
    });
  });

  test(name + ": a refused row neither evicts a remembered key nor refreshes it", () => {
    const alerts = create(new BoundedSeenSet(2));
    alerts.observe(NOW, 0, "k0");
    alerts.observe(NOW + 1, 0, "k1");
    assert.throws(() => alerts.observe(NOW * 1_000, 0, "new"), refusal(past));
    assert.throws(() => alerts.observe(NOW * 1_000, 0, "k0"), refusal(past), "a remembered key does not hide a malformed row");
    assert.deepEqual(alerts.seen(), { size: 2, capacity: 2, evictions: 0 });
    // k0 is still the oldest key, so the next one pushes it out and k1 stays.
    alerts.observe(NOW + 2, 0, "k2");
    assert.equal(alerts.observe(NOW + 1, 0, "k1").duplicate, true);
    assert.equal(alerts.observe(NOW + 3, 0, "k0").duplicate, false);
  });

  test(name + ": the last second of year 9999 is accepted and rendered, the next one is refused", () => {
    const alerts = create();
    alerts.observe(LAST - 1, 0, "k0");
    assert.throws(() => alerts.observe(LAST + 1, 1, "k1"), refusal(past));
    const { deliveries } = alerts.observe(LAST, 1, "k1");
    assert.deepEqual(deliveries.map(delivery => delivery.ruleId), ["plain", "slow", "once"]);
    for (const delivery of deliveries) {
      assert.equal(delivery.at, 253_402_300_799);
      assert.ok(delivery.message.includes("9999-12-31T23:59:59.000Z"), delivery.message);
    }
    assert.equal(create().observe(0, 0, "k0").duplicate, false, "the lower end is accepted too");
  });

  test(name + ": negative and non-finite times keep their own refusal and leave the key free", () => {
    const alerts = create();
    for (const at of [-1, -NOW, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(() => alerts.observe(at, 0, "k0"), refusal(malformed), String(at));
    }
    assert.equal(alerts.seen().size, 0);
    assert.equal(alerts.observe(NOW, 0, "k0").duplicate, false);
  });

  test(name + ": the bound belongs to the row, so it holds even when no rule would read it", () => {
    const alerts = create(undefined, "no rules");
    for (const at of wrongUnits(NOW)) assert.throws(() => alerts.observe(at, 0, "k0"), refusal(past), String(at));
    assert.equal(alerts.seen().size, 0);
    assert.equal(alerts.observe(NOW, 0, "k0").duplicate, false);
  });

  test(name + ": at any magnitude a time is accepted exactly when it is within the bounds", () => {
    let accepted = 0;
    let refused = 0;
    for (let exponent = 0; exponent <= 21; exponent += 1) {
      for (let digit = 1; digit <= 9; digit += 1) {
        const at = digit * 10 ** exponent;
        const alerts = create();
        if (at <= LAST) {
          assert.equal(alerts.observe(at, 0, "k").duplicate, false, String(at));
          accepted += 1;
        } else {
          assert.throws(() => alerts.observe(at, 0, "k"), RangeError, String(at));
          refused += 1;
        }
        assert.equal(alerts.seen().size, at <= LAST ? 1 : 0, String(at));
      }
    }
    // Eleven whole decades from 1 up, then 1e11 and 2e11; the other inputs are refused.
    assert.deepEqual([accepted, refused], [101, 97]);
  });
}

test("concentration: half a second past the bound is refused, half a second inside is accepted", () => {
  const alerts = createConcentrationAlerts({ rules: [concentrationRule()] });
  assert.throws(() => alerts.observe(share(LAST + 0.5, 150_000n), "k0"), /past the year 9999/);
  assert.throws(() => alerts.observe(share(Number.MAX_VALUE, 150_000n), "k0"), /past the year 9999/);
  assert.deepEqual(alerts.observe(share(LAST - 0.5, 150_000n), "k0").suppressed, [{ ruleId: "top10", reason: "baseline seeded below the threshold" }]);
});

test("concentration: a refused row does not become the time that later rows are stale against", () => {
  const alerts = createConcentrationAlerts({ rules: [concentrationRule()] });
  alerts.observe(share(NOW, 150_000n), "k0");
  assert.throws(() => alerts.observe(share((NOW + 60) * 1_000, 250_000n), "k1"), /past the year 9999/);
  const [rise] = alerts.observe(share(NOW + 60, 250_000n), "k1").deliveries;
  assert.equal(rise?.evidence.direction, "above");
  assert.deepEqual(rise?.evidence.previous, { shareBps: 1_500, observedAt: NOW });
  // The real high-water mark still works: an older row is stale.
  assert.deepEqual(alerts.observe(share(NOW + 59, 100_000n), "k2").suppressed, [{ ruleId: "top10", reason: "stale observation: older than the last accepted one" }]);
});

test("dev-sell: a sell split over several trades is still found after a refused trade", () => {
  // Three retained trades at most, so a stored bad row would also push a real one out of history.
  const alerts = createDevSellAlerts({ rules: [devSellRule()], maxTradesPerWallet: 3 });
  assert.deepEqual(alerts.observe(sell(NOW, 300n, 1_700n), "t1").deliveries, []);
  for (const at of wrongUnits(NOW + 30)) assert.throws(() => alerts.observe(sell(at, 300n, 1_400n), "t2"), /past the year 9999/);
  assert.deepEqual(alerts.observe(sell(NOW + 30, 300n, 1_400n), "t2").suppressed, [{ ruleId: "dev-sell", reason: "below the sell threshold" }]);
  assert.throws(() => alerts.observe(sell((NOW + 60) * 1_000, 400n, 1_000n), "t3"), /past the year 9999/);

  const [fired] = alerts.observe(sell(NOW + 60, 400n, 1_000n), "t3").deliveries;
  assert.deepEqual(fired?.evidence.trades.map(trade => [trade.key, trade.at, trade.amount]), [["t1", NOW, "300"], ["t2", NOW + 30, "300"], ["t3", NOW + 60, "400"]]);
  assert.deepEqual(
    [fired?.evidence.startHolding, fired?.evidence.sold, fired?.evidence.soldBps, fired?.evidence.windowStart, fired?.evidence.windowEnd],
    ["2000", "1000", 5_000, NOW - 540, NOW + 60],
  );
});

test("price-cross: a refused reading moves neither the clock nor the phase", () => {
  const alerts = createPriceCrossAlerts({ rules: [priceRule()] });
  const id = "above-1000";
  assert.throws(() => alerts.observe(price(NOW * 1_000, 1_100n), "p0"), /past the year 9999/);
  assert.equal(alerts.phase(id), "unseeded", "a refused first reading seeds nothing");
  assert.equal(alerts.observe(price(NOW, 950n), "p0").results[0]?.status, "seeded");
  assert.equal(alerts.phase(id), "armed");

  assert.throws(() => alerts.observe(price((NOW + 60) * 1_000, 1_003n), "p1"), /past the year 9999/);
  assert.equal(alerts.phase(id), "armed", "a refused crossing does not disarm");
  assert.throws(() => alerts.observe(price((NOW + 60) * 1_000, null), "p1"), /past the year 9999/, "an unavailable reading is bounded too");
  const crossed = alerts.observe(price(NOW + 60, 1_003n), "p1");
  assert.deepEqual(crossed.results.map(result => [result.status, result.phase]), [["fired", "disarmed"]]);
  assert.deepEqual(crossed.deliveries[0]?.evidence.previous, { price: "950", observedAt: NOW });

  assert.throws(() => alerts.observe(price((NOW + 120) * 1_000, 900n), "p2"), /past the year 9999/);
  assert.equal(alerts.phase(id), "disarmed", "a refused drop does not re-arm");
  // The real clock still works: a reading at the accepted time is out of order.
  assert.equal(alerts.observe(price(NOW + 60, 900n), "p3").results[0]?.status, "out-of-order");
  assert.equal(alerts.observe(price(NOW + 120, 900n), "p2").results[0]?.status, "rearmed");
});
