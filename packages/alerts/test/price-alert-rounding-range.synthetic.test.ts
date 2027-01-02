import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  createLiveMarketAlerts, createPriceCrossAlerts, livePriceUnit,
  type LiveAlertInput, type LiveAlertMemory, type LiveAlertStep, type LiveMarketAlerts, type PriceCrossDirection, type PriceCrossRule,
  type PriceRatio, type PriceReading, type PriceReadingRange,
} from "../src/index.js";

// Synthetic fixtures only: made-up trades, no network and no keys.
const SOL = "So11111111111111111111111111111111111111112";
/** A made-up token address. */
const MINT = SOL.slice(0, -1) + "3";
const MILLION = 1_000_000n, NOW = 1_800_000_000;
const UNIT = livePriceUnit(SOL, MILLION);
const TOO_SMALL = "the trade is too small to tell on which side of the band the price is";
const digits = "123456789A";
const signature = (n: number): string => "5".repeat(80) + [...String(n).padStart(8, "0")].map(digit => digits[Number(digit)]!).join("");

const rule = (over: Partial<PriceCrossRule> = {}): PriceCrossRule => ({
  id: "rule", source: { kind: "token", mint: MINT }, channels: ["app"], threshold: 1000n, direction: "above", bandBps: 100, unit: UNIT, ...over,
});
const live = (rules: PriceCrossRule[], memory?: LiveAlertMemory): LiveMarketAlerts =>
  createLiveMarketAlerts({ network: "devnet", priceRules: rules, ...(memory === undefined ? {} : { memory }) });

type Sizes = readonly [quoteSize: bigint, baseSize: bigint];
/** One finalized trade in slot n. */
function trade(n: number, [quoteSize, baseSize]: Sizes, over: { at?: number; quoteMint?: string; commitment?: "confirmed" } = {}): LiveAlertInput {
  const { at = NOW + n, quoteMint = SOL, commitment = "finalized" } = over;
  return { network: "devnet", kind: "event", commitment, event: {
    id: signature(n) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot: n, index: 0, blockTime: at, signature: signature(n), mint: MINT,
    payload: { price: Number(quoteSize) / Number(baseSize), baseSize, quoteSize, quoteMint },
  } };
}
/** A trade large enough for any band, at a whole price in UNIT. */
const normal = (price: bigint): Sizes => [price * MILLION, MILLION * MILLION];
const send = (alerts: LiveMarketAlerts, n: number, sizes: Sizes): LiveAlertStep => alerts.apply(trade(n, sizes), NOW + n);
const statuses = (step: LiveAlertStep): string[] => step.results.map(result => result.status);
const stored = (alerts: LiveMarketAlerts): LiveAlertMemory => JSON.parse(JSON.stringify(alerts.memory())) as LiveAlertMemory;
/** What a rule knows, without its place in the chain. */
function known(alerts: LiveMarketAlerts): unknown[] {
  return stored(alerts).price.map(({ lastAt: _at, lastPosition: _position, ...rest }) => rest);
}

/** Each small trade can stand for prices on both sides of the band: 0 upwards, or 0 to about 1,334. */
const ONE_FOR_ONE: Sizes = [1n, 1n]; // Reads as 1,000,000.
const ONE_FOR_MANY: Sizes = [1n, 1_500n]; // Reads as about 666.
const sides = [
  { direction: "above", near: 900n, past: 1100n, dustPast: ONE_FOR_ONE, dustBeyond: ONE_FOR_MANY },
  { direction: "below", near: 1100n, past: 900n, dustPast: ONE_FOR_MANY, dustBeyond: ONE_FOR_ONE },
] as const;

/** The same trade without its range: what every price alert did before ranges existed. */
function unranged(n: number, [quoteSize, baseSize]: Sizes): PriceReading {
  return { mint: MINT, at: NOW + n, state: "valid", price: quoteSize * MILLION, priceDenominator: baseSize, unit: UNIT,
    source: "pumpfun on devnet, finalized in slot " + String(n), position: { slot: n, signature: signature(n), source: "pumpfun", index: 0 } };
}

describe("live price alerts: a trade too small to show a price", () => {
  for (const { direction, near, past, dustPast, dustBeyond } of sides) {
    test(direction + ": small trades fire nothing, and the real crossing fires once", () => {
      const alerts = live([rule({ direction })]);
      assert.deepEqual(statuses(send(alerts, 1, normal(near))), ["seeded"]);
      const seeded = known(alerts);
      const dust = send(alerts, 2, dustPast);
      assert.deepEqual([dust.status, dust.deliveries], ["evaluated", []]);
      assert.deepEqual(dust.results, [{ ruleId: "rule", eventId: signature(2) + ":pumpfun:trade:0", status: "waiting", reason: TOO_SMALL }]);
      assert.deepEqual([known(alerts), alerts.memory().price[0]!.phase], [seeded, "armed"]);

      // The rule took its place in the chain, so older trades are still refused.
      assert.deepEqual(alerts.memory().price[0]!.lastPosition?.slot, 2);
      assert.deepEqual(statuses(send(alerts, 3, normal(near))), ["waiting"]);
      assert.deepEqual(send(alerts, 4, dustPast).deliveries, []);

      const real = send(alerts, 5, normal(past));
      assert.deepEqual(statuses(real), ["fired"]);
      const [alert] = real.deliveries;
      assert.ok(alert?.kind === "price-cross" && real.deliveries.length === 1);
      // The evidence names normal trades only.
      assert.deepEqual([alert.evidence.price, alert.evidence.previous, alert.evidence.armedBy],
        [String(past), { price: String(near), observedAt: NOW + 3 }, { price: String(near), observedAt: NOW + 1 }]);

      // Without ranges the same trades give two false alerts and miss the real crossing.
      const before = createPriceCrossAlerts({ rules: [rule({ direction })] });
      const fired = ([normal(near), dustPast, normal(near), dustPast, normal(past)] as const)
        .map((sizes, i) => before.observe(unranged(i + 1, sizes), "k").deliveries.length);
      assert.deepEqual(fired, [0, 1, 0, 1, 0]);
    });

    test(direction + ": a small trade does not re-arm a fired rule", () => {
      const alerts = live([rule({ direction })]);
      send(alerts, 1, normal(near));
      assert.deepEqual(statuses(send(alerts, 2, normal(past))), ["fired"]);
      const fired = known(alerts);
      const dust = send(alerts, 3, dustBeyond);
      assert.deepEqual(dust.results.map(({ status, reason }) => [status, reason]), [["waiting", TOO_SMALL]]);
      assert.deepEqual([known(alerts), alerts.memory().price[0]!.phase], [fired, "disarmed"]);
      assert.deepEqual(statuses(send(alerts, 4, normal(past))), ["waiting"]);
      // A normal trade beyond the band does re-arm it.
      assert.deepEqual([5, 6].map(n => statuses(send(alerts, n, normal(n === 5 ? near : past)))), [["rearmed"], ["fired"]]);
    });

    test(direction + ": a small first trade does not seed the rule, a normal one does", () => {
      for (const [dust, price, phase] of [[dustPast, near, "armed"], [dustBeyond, past, "disarmed"]] as const) {
        const alerts = live([rule({ direction })]);
        assert.deepEqual(send(alerts, 1, dust).results.map(({ status, reason }) => [status, reason]), [["waiting", TOO_SMALL]]);
        const [entry] = alerts.memory().price;
        assert.deepEqual([entry!.phase, entry!.armedBy, entry!.lastValid, entry!.turnedAt], ["unseeded", null, null, null]);
        // The same holds after a restart between the two trades.
        for (const run of [live([rule({ direction })], stored(alerts)), alerts]) {
          assert.deepEqual(statuses(send(run, 1, dust)), ["out-of-order"]);
          assert.deepEqual([statuses(send(run, 2, normal(price))), run.memory().price[0]!.phase], [["seeded"], phase]);
        }
      }
    });

    test(direction + ": a small trade spends neither throttle nor first touch", () => {
      const alerts = live([rule({ direction, id: "throttled", throttleSeconds: 60 }), rule({ direction, id: "once", firstTouchOnly: true })]);
      send(alerts, 1, normal(near));
      assert.deepEqual(send(alerts, 2, dustPast).deliveries, []);
      assert.deepEqual(stored(alerts).price.map(({ lastFiredAt, touched }) => [lastFiredAt, touched]), [[null, false], [null, false]]);
      assert.deepEqual(send(alerts, 3, normal(past)).deliveries.map(({ ruleId }) => ruleId), ["throttled", "once"]);
      send(alerts, 4, normal(near));
      // A held crossing says "held". This trade shows no crossing.
      assert.deepEqual(statuses(send(alerts, 5, dustPast)), ["waiting", "waiting"]);
      assert.deepEqual(stored(alerts).price.map(({ lastFiredAt }) => lastFiredAt), [NOW + 3, NOW + 3]);
      assert.deepEqual(statuses(send(alerts, 63, normal(past))), ["fired", "held"]);
    });
  }

  test("a token with a low price: one unit for a million does not re-arm", () => {
    // Prices count lamports for 10^9 base units, so this trade reads as 1,000 and can stand for 0 to about 2,000.
    const unit = livePriceUnit(SOL, 1_000n * MILLION), million: Sizes = [1n, MILLION];
    const at = (price: bigint): Sizes => [price * MILLION, 1_000n * MILLION * MILLION];
    const alerts = live([rule({ threshold: 1500n, unit }), rule({ id: "low", threshold: 2100n, unit })]);
    assert.deepEqual(statuses(send(alerts, 1, at(1200n))), ["seeded", "seeded"]);
    assert.deepEqual(statuses(send(alerts, 2, at(2200n))), ["fired", "fired"]);
    // The second line is out of reach of the rounding, so there the same trade counts.
    assert.deepEqual(send(alerts, 3, million).results.map(({ status }) => status), ["waiting", "rearmed"]);
    assert.deepEqual(statuses(send(alerts, 4, at(2200n))), ["waiting", "fired"]);
  });

  test("a base size of one has no upper end, but a proven side counts", () => {
    // Three units for one: at least 2 for 2, so 1,000,000 in this unit.
    const three: Sizes = [3n, 1n];
    const alerts = live([
      rule({ id: "far-past" }), rule({ id: "lowest-at-line", threshold: MILLION }), rule({ id: "no-upper-end", threshold: 10n ** 40n }),
      rule({ id: "just-over", threshold: 1_020_000n }), rule({ id: "below", direction: "below" }),
    ]);
    send(alerts, 1, normal(1n));
    const step = send(alerts, 2, three);
    assert.deepEqual(step.results.map(({ ruleId, status }) => [ruleId, status]), [
      ["far-past", "fired"], ["lowest-at-line", "fired"], ["no-upper-end", "waiting"], ["just-over", "waiting"], ["below", "rearmed"],
    ]);
    assert.deepEqual(step.results.filter(({ reason }) => reason === TOO_SMALL).map(({ ruleId }) => ruleId), ["no-upper-end", "just-over"]);
    // With two base units there is an upper end: 4 for 1, so 4,000,000.
    const two = live([rule({ id: "reached", threshold: 4n * MILLION }), rule({ id: "out-of-reach", threshold: 4n * MILLION + 1n })]);
    assert.deepEqual(send(two, 1, [3n, 2n]).results.map(({ status }) => status), ["waiting", "seeded"]);
  });

  test("each rule judges the same trade by its own band and reports it", () => {
    // 100 for 100,000 reads as 1,000 and can stand for about 989.99 to 1,010.01.
    const bands = [0, 1, 100, 101, 102, 5_000, 9_999];
    // No band reaches the first price, 0.05 or 5,000, so every rule starts armed.
    const SEED: Record<PriceCrossDirection, Sizes> = { above: [50_000n, MILLION * MILLION], below: normal(5_000n) };
    for (const direction of ["above", "below"] as const) {
      const alerts = live([...bands.map(bandBps => rule({ id: String(bandBps), direction, bandBps })), rule({ id: "mute", channels: [] })]);
      send(alerts, 1, SEED[direction]);
      const step = send(alerts, 2, [100n, 100_000n]);
      assert.deepEqual(statuses(step), ["fired", "waiting", "waiting", "fired", "fired", "fired", "fired", "not-applicable"], direction);
      assert.deepEqual(step.results.filter(({ reason }) => reason === TOO_SMALL).map(({ ruleId }) => ruleId), ["1", "100"]);
    }
  });

  test("a band of zero takes every trade at its exact ratio", () => {
    const alerts = live([rule({ id: "up", bandBps: 0 }), rule({ id: "down", direction: "below", bandBps: 0 })]);
    assert.deepEqual([ONE_FOR_MANY, ONE_FOR_ONE, ONE_FOR_MANY].map((sizes, i) => statuses(send(alerts, i + 1, sizes))),
      [["seeded", "seeded"], ["fired", "rearmed"], ["rearmed", "fired"]]);
  });

  test("a small trade that is stale, undated, late or in another unit is reported as that", () => {
    const alerts = live([rule()]);
    send(alerts, 10, normal(900n));
    const before = known(alerts);
    const report = (input: LiveAlertInput, now: number): string => statuses(alerts.apply(input, now)).join();
    assert.equal(report(trade(9, ONE_FOR_ONE), NOW + 10), "out-of-order");
    assert.equal(report(trade(11, ONE_FOR_ONE), NOW + 11 + 121), "stale");
    assert.equal(report(trade(12, ONE_FOR_ONE, { at: NOW + 1_000 }), NOW + 12), "unavailable");
    assert.equal(report(trade(13, ONE_FOR_ONE, { quoteMint: MINT }), NOW + 13), "unit-mismatch");
    // A trade that waited for its finality gets the same judgement.
    alerts.apply(trade(14, ONE_FOR_ONE, { commitment: "confirmed" }), NOW + 14);
    const final = alerts.apply({ network: "devnet", kind: "status", signature: signature(14), level: "finalized", slot: 14, observedSlot: 50 }, NOW + 14);
    assert.deepEqual(final.results.map(({ status, reason }) => [status, reason]), [["waiting", TOO_SMALL]]);
    assert.deepEqual(known(alerts), before);
  });
});

describe("price-cross alerts: readings with a range", () => {
  const whole = (price: bigint): PriceRatio => ({ price, denominator: 1n });
  const thousandths = (price: bigint): PriceRatio => ({ price, denominator: 1_000n });
  const reading = (n: number, price: bigint, range?: PriceReadingRange): PriceReading =>
    ({ mint: MINT, at: n, state: "valid", price, unit: UNIT, source: "fixture", ...(range === undefined ? {} : { range }) });

  test("the edges are exact: both ends count, and the re-arm level itself is inside the band", () => {
    const cases: [PriceCrossDirection, string, bigint, PriceRatio, PriceRatio | null, "fired" | "rearmed" | null][] = [
      // The re-arm level is 990. Only a price under it is beyond the band.
      ["above", "ends at the line", 995n, thousandths(989_999n), whole(1000n), null],
      ["above", "ends just under the line", 989n, whole(0n), thousandths(999_999n), "rearmed"],
      ["above", "starts at the re-arm level", 1000n, whole(990n), null, "fired"],
      ["above", "starts just under the re-arm level", 1000n, thousandths(989_999n), null, null],
      ["above", "touches the line from the far side", 1000n, whole(1000n), null, "fired"],
      // The re-arm level is 1,010. Only a price over it is beyond the band.
      ["below", "starts at the line", 1005n, whole(1000n), thousandths(1_010_001n), null],
      ["below", "starts just over the line", 1011n, thousandths(1_000_001n), null, "rearmed"],
      ["below", "ends at the re-arm level", 1000n, whole(0n), whole(1010n), "fired"],
      ["below", "ends just over the re-arm level", 1000n, whole(0n), thousandths(1_010_001n), null],
      ["below", "touches the line from the far side", 1000n, whole(0n), whole(1000n), "fired"],
      ["below", "has no upper end", 1000n, whole(1000n), null, null],
    ];
    for (const [direction, name, price, lowest, highest, today] of cases) {
      const armedAt = direction === "above" ? 900n : 1100n, past = direction === "above" ? 1100n : 900n;
      // A rule that can re-arm has fired before. One that can fire is armed.
      const history = today === "rearmed" ? [armedAt, past] : [armedAt];
      const run = (range?: PriceReadingRange) => {
        const alerts = createPriceCrossAlerts({ rules: [rule({ direction })] });
        history.forEach((value, i) => alerts.observe(reading(i + 1, value), "h" + String(i)));
        return [alerts.observe(reading(9, price, range), "k"), alerts.memory()] as const;
      };
      const [outcome, memory] = run({ lowest, highest }), label = direction + " " + name;
      if (today === null) {
        assert.deepEqual([outcome.deliveries, outcome.results], [[], [{ ruleId: "rule", status: "waiting", phase: "armed", reason: TOO_SMALL }]], label);
        assert.deepEqual(outcome.suppressed, [{ ruleId: "rule", reason: TOO_SMALL }], label);
      } else {
        assert.equal(outcome.results[0]!.status, today, label);
        assert.deepEqual([outcome, memory], run(), label);
      }
    }
  });

  test("a malformed range throws before any rule changes", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule(), rule({ id: "exact", bandBps: 0 })] });
    alerts.observe(reading(1, 900n), "seed");
    const before = [alerts.memory(), alerts.seen()];
    const ok = { lowest: whole(0n), highest: whole(2_000n) };
    const bad: [unknown, RegExp][] = [
      ...[null, 5, "0-9", true, 7n].map((range): [unknown, RegExp] => [range, /must be an object beside a price/u]),
      ...[{}, { lowest: ok.lowest }, { highest: ok.highest }, { ...ok, highest: undefined }, { ...ok, lowest: null }, { ...ok, lowest: 0n },
        { ...ok, lowest: { price: 0n } }, { ...ok, lowest: whole(-1n) }, { ...ok, lowest: { price: 0, denominator: 1n } },
        { ...ok, lowest: { price: 0n, denominator: 0n } }, { ...ok, highest: { price: 2_000n, denominator: -1n } },
        { ...ok, highest: { price: 2_000n, denominator: 1 } }, { ...ok, highest: { price: "2000", denominator: 1n } },
      ].map((range): [unknown, RegExp] => [range, /nonnegative bigint over a positive bigint/u]),
      ...[{ ...ok, lowest: thousandths(1_100_001n) }, { lowest: whole(1_101n), highest: null }, { ...ok, highest: thousandths(1_099_999n) },
        { lowest: ok.highest, highest: ok.lowest },
      ].map((range): [unknown, RegExp] => [range, /must contain its price/u]),
    ];
    for (const [range, error] of bad) assert.throws(() => alerts.observe({ ...reading(2, 1100n), range: range as PriceReadingRange }, "bad"), error);
    for (const state of ["unavailable", "stale"] as const) {
      assert.throws(() => alerts.observe({ ...reading(2, 1n, ok), state, price: null }, "bad"), /must be an object beside a price/u);
    }
    assert.deepEqual([alerts.memory(), alerts.seen()], before);
    // The same key and time still work, and a range that ends at its own price is well formed.
    const exact = { lowest: whole(1100n), highest: { price: 2_200n, denominator: 2n } };
    assert.deepEqual(alerts.observe(reading(2, 1100n, exact), "bad").results.map(({ status }) => status), ["fired", "fired"]);
  });

  test("the range is compared with a price that is a ratio", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    const third = (lowest: bigint, highest: bigint): PriceReading => ({ ...reading(1, 2_000n), priceDenominator: 3n,
      range: { lowest: { price: lowest, denominator: 6n }, highest: { price: highest, denominator: 6n } } });
    assert.throws(() => alerts.observe(third(4_001n, 5_000n), "k"), /must contain its price/u);
    assert.throws(() => alerts.observe(third(3_000n, 3_999n), "k"), /must contain its price/u);
    assert.equal(alerts.observe(third(4_000n, 4_000n), "k").results[0]!.status, "seeded");
  });

  test("each field is read once, so a changing getter cannot pass the checks", () => {
    const reads: Record<string, number> = Object.create(null);
    const counted = <T extends object>(target: T, name: string): T => new Proxy(target, { get(from, key) {
      reads[name + String(key)] = (reads[name + String(key)] ?? 0) + 1;
      return Reflect.get(from, key) as unknown;
    } });
    const alerts = createPriceCrossAlerts({ rules: [rule(), rule({ id: "second", bandBps: 500 })] });
    const range = counted({ lowest: counted(whole(0n), "lowest."), highest: counted(whole(2_000n), "highest.") }, "range.");
    alerts.observe(counted({ ...reading(1, 1_500n, range), priceDenominator: 1n }, "reading."), "k");
    assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
    for (const name of ["reading.price", "reading.range", "range.lowest", "range.highest", "lowest.price", "highest.denominator"]) {
      assert.equal(reads[name], 1, name);
    }
  });
});

describe("live price alerts: random trades", () => {
  test("trades of at least a million units behave as without ranges", () => {
    const LINE = 1000n, bands = [0, 1, 2, 100, 500, 9_999];
    const rules = (["above", "below"] as const).flatMap(direction => bands.map(bandBps => rule({ id: direction + String(bandBps), direction, bandBps })));
    // Prices at the line and at the re-arm levels, give or take a few units, and some in between.
    const levels = [10_000n, ...bands.flatMap(band => [10_000n - BigInt(band), 10_000n + BigInt(band)]), 9_000n, 11_000n];
    const step = fc.record({
      base: fc.oneof(fc.bigInt({ min: 2_000n * MILLION, max: 2_010n * MILLION }), fc.bigInt({ min: 10n ** 10n, max: 10n ** 15n })),
      level: fc.constantFrom(...levels), nudge: fc.bigInt({ min: -2n, max: 2n }),
    });
    const seen = { fired: 0, rearmed: 0, smallest: 10n ** 30n };
    fc.assert(fc.property(fc.array(step, { minLength: 2, maxLength: 30 }), steps => {
      const alerts = live(rules), reference = createPriceCrossAlerts({ rules });
      steps.forEach(({ base, level, nudge }, i) => {
        const quote = base * LINE * level / (MILLION * 10_000n) + nudge, sizes: Sizes = [quote < MILLION ? MILLION : quote, base];
        if (sizes[0] < seen.smallest) seen.smallest = sizes[0];
        const got = send(alerts, i + 1, sizes), expected = reference.observe(unranged(i + 1, sizes), "k");
        assert.deepEqual(got.results.map(({ ruleId, status, reason }) => [ruleId, status, reason]), expected.results.map(({ ruleId, status, reason }) => [ruleId, status, reason]));
        assert.deepEqual(got.deliveries.map(({ alertId: _id, origin: _origin, ...alert }) => alert), expected.deliveries);
        for (const status of statuses(got)) if (status === "fired" || status === "rearmed") seen[status] += 1;
      });
      assert.deepEqual(alerts.memory().price, reference.memory());
    }), { numRuns: 200, seed: 20270102 });
    assert.ok(seen.fired > 1_000 && seen.rearmed > 1_000 && seen.smallest === MILLION, "fired " + String(seen.fired) + ", re-armed " + String(seen.rearmed));
  });

  test("small trades follow a reference that tries every rounding", () => {
    const scenario = fc.record({
      direction: fc.constantFrom<PriceCrossDirection>("above", "below"), bandBps: fc.constantFrom(0, 1, 100, 1_000, 5_000, 9_999),
      // At the line, each quote unit buys 1,000 base units. The other trades are anywhere, down to one base unit.
      trades: fc.array(fc.oneof(
        fc.tuple(fc.bigInt({ min: 1n, max: 60n }), fc.oneof(fc.bigInt({ min: 960n, max: 1_040n }), fc.bigInt({ min: 400n, max: 2_500n }))).map(([quote, each]): Sizes => [quote, quote * each]),
        fc.tuple(fc.bigInt({ min: 1n, max: 60n }), fc.oneof(fc.bigInt({ min: 1n, max: 4n }), fc.bigInt({ min: 1n, max: 90_000n }))),
      ), { minLength: 5, maxLength: 25 }),
    });
    const seen: Record<string, number> = { small: 0, seeded: 0, fired: 0, rearmed: 0, waiting: 0 };
    fc.assert(fc.property(scenario, ({ direction, bandBps, trades }) => {
      const alerts = live([rule({ direction, bandBps })]), up = direction === "above", band = BigInt(bandBps);
      // Cross-multiplied, so a base size of zero means a price without any limit.
      const isPast = ([quote, base]: Sizes): boolean => up ? quote * MILLION >= 1000n * base : quote * MILLION <= 1000n * base;
      const isBeyond = ([quote, base]: Sizes): boolean => up
        ? quote * MILLION * 10_000n < 1000n * (10_000n - band) * base : quote * MILLION * 10_000n > 1000n * (10_000n + band) * base;
      let phase = "unseeded";
      trades.forEach((sizes, i) => {
        const near = [-1n, 0n, 1n].flatMap(q => [-1n, 0n, 1n].map((b): Sizes => [sizes[0] + q, sizes[1] + b])).filter(([quote, base]) => quote > 0n || base > 0n);
        const small = bandBps > 0 && near.some(isPast) && near.some(isBeyond);
        let status = "waiting";
        if (small) seen.small! += 1;
        else if (phase === "unseeded") [status, phase] = ["seeded", isPast(sizes) ? "disarmed" : "armed"];
        else if (phase === "armed" && isPast(sizes)) [status, phase] = ["fired", "disarmed"];
        else if (phase === "disarmed" && isBeyond(sizes)) [status, phase] = ["rearmed", "armed"];
        const step = send(alerts, i + 1, sizes), [result] = step.results, label = direction + " " + String(bandBps) + " " + sizes.join("/");
        assert.deepEqual([result!.status, alerts.memory().price[0]!.phase, step.deliveries.length], [status, phase, status === "fired" ? 1 : 0], label);
        assert.equal(result!.reason === TOO_SMALL, small, label);
        if (!small) seen[status]! += 1;
      });
    }), { numRuns: 600, seed: 20270103 });
    assert.ok(Object.values(seen).every(count => count > 100), JSON.stringify(seen));
  });
});
