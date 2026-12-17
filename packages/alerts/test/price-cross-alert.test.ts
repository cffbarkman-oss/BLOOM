import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  createPriceCrossAlerts, priceCrossRearmLevel,
  type PriceCrossDirection, type PriceCrossRule, type PriceReading, type PriceReadingKind,
} from "../src/price-cross-alert.js";
import { BoundedSeenSet } from "../src/seen-set.js";

// Synthetic fixtures only: no network, no real prices.
const MINT = "MintPriceCrossSynthetic11111111111111111111";
const OTHER = "MintOtherSynthetic2222222222222222222222222";
const UNIT = "quote-atomic-per-token";

const rule = (over: Partial<PriceCrossRule> = {}): PriceCrossRule => ({
  id: "above-1000",
  source: { kind: "token", mint: MINT },
  channels: ["app"],
  threshold: 1000n,
  direction: "above",
  bandBps: 100,
  unit: UNIT,
  ...over,
});

const read = (at: number, price: bigint | null, over: Partial<PriceReading> = {}): PriceReading => ({
  mint: MINT,
  at,
  state: "valid",
  price,
  unit: UNIT,
  source: "synthetic-fixture",
  ...over,
});

/** Feed valid readings at times 1, 2, 3... and return the status for the first rule each time. */
function walk(alerts: ReturnType<typeof createPriceCrossAlerts>, prices: bigint[], start = 1): string[] {
  return prices.map((price, i) => alerts.observe(read(start + i, price), "w" + String(start + i)).results[0]!.status);
}

describe("price-cross alerts with hysteresis", () => {
  test("a clean upward crossing fires once with exact evidence and a plain message", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    const seeded = alerts.observe(read(100, 950n), "k1");
    assert.deepEqual(seeded.deliveries, []);
    assert.deepEqual(seeded.results, [{
      ruleId: "above-1000", status: "seeded", phase: "armed", reason: "baseline seeded on the near side of the line; armed",
    }]);
    assert.equal(alerts.phase("above-1000"), "armed");
    assert.equal(alerts.observe(read(200, 999n), "k2").results[0]!.status, "waiting");

    const up = alerts.observe(read(300, 1003n), "k3");
    assert.equal(up.deliveries.length, 1);
    assert.deepEqual(up.suppressed, []);
    assert.deepEqual(up.results, [{
      ruleId: "above-1000", status: "fired", phase: "disarmed",
      reason: "crossed above the line; disarmed until the price leaves the band",
    }]);
    const [fire] = up.deliveries;
    assert.equal(fire!.kind, "price-cross");
    assert.equal(fire!.ruleId, "above-1000");
    assert.equal(fire!.mint, MINT);
    assert.deepEqual(fire!.channels, ["app"]);
    assert.equal(fire!.at, 300);
    assert.deepEqual(fire!.evidence, {
      state: "observed", source: "synthetic-fixture", observedAt: 300, unit: UNIT,
      price: "1003", threshold: "1000", direction: "above", bandBps: 100, rearmLevel: "990",
      armedBy: { price: "950", observedAt: 100 }, previous: { price: "999", observedAt: 200 },
    });
    assert.equal(fire!.message, MINT + " price 1003 " + UNIT + " is now at or above the 1000 line"
      + " (synthetic-fixture, observed 1970-01-01T00:05:00.000Z; previous valid reading 999 at 1970-01-01T00:03:20.000Z)."
      + " This alert re-arms after the price goes under 990."
      + " A price alert is an observation, not a trade signal or protection against loss.");
    // Delivery records only, and they survive JSON (prices are decimal strings).
    assert.deepEqual(JSON.parse(JSON.stringify(fire)), fire);
    // The caller's copy of the delivery cannot reach back into the rule.
    fire!.channels.push("telegram");
    alerts.observe(read(400, 980n), "k4");
    assert.deepEqual(alerts.observe(read(500, 1000n), "k5").deliveries[0]!.channels, ["app"]);
  });

  test("hovering inside the band or at the line never fires again", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    // Re-arm level is 990: only a price under 990 re-arms.
    const statuses = walk(alerts, [900n, 1000n, 999n, 1000n, 995n, 1050n, 990n, 1000n, 991n, 1001n, 1000n]);
    assert.deepEqual(statuses, [
      "seeded", "fired", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting",
    ]);
    assert.equal(alerts.phase("above-1000"), "disarmed");
  });

  test("leaving the band re-arms, and the next crossing fires again", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    const statuses = walk(alerts, [900n, 1000n, 989n, 995n, 1000n, 1200n, 990n, 989n, 1000n]);
    assert.deepEqual(statuses, ["seeded", "fired", "rearmed", "waiting", "fired", "waiting", "waiting", "rearmed", "fired"]);
    const rearm = alerts.observe(read(20, 10n), "r20").results[0]!;
    assert.deepEqual(rearm, { ruleId: "above-1000", status: "rearmed", phase: "armed", reason: "price left the band beyond 990; armed" });
    const again = alerts.observe(read(21, 5000n), "r21");
    assert.deepEqual(again.deliveries[0]!.evidence.armedBy, { price: "10", observedAt: 20 });
  });

  test("a below rule mirrors the above rule, with the band over the line", () => {
    const below = rule({ id: "below-1000", direction: "below", bandBps: 250 });
    const alerts = createPriceCrossAlerts({ rules: [below] });
    // Re-arm level is 1000 * 10250 / 10000 = 1025: only a price over 1025 re-arms.
    const statuses = walk(alerts, [1100n, 1001n, 1000n, 1020n, 1025n, 999n, 1026n, 1010n, 0n, 1000n]);
    assert.deepEqual(statuses, ["seeded", "waiting", "fired", "waiting", "waiting", "waiting", "rearmed", "waiting", "fired", "waiting"]);
    const fires = createPriceCrossAlerts({ rules: [below] });
    fires.observe(read(1, 1500n), "b1");
    const fire = fires.observe(read(2, 600n), "b2").deliveries[0]!;
    assert.equal(fire.evidence.direction, "below");
    assert.equal(fire.evidence.rearmLevel, "1025");
    assert.match(fire.message, /is now at or below the 1000 line .*re-arms after the price goes over 1025\./u);
  });

  test("band 0 is allowed and exact in both directions", () => {
    const up = createPriceCrossAlerts({ rules: [rule({ bandBps: 0 })] });
    assert.deepEqual(walk(up, [999n, 1000n, 1000n, 1001n, 999n, 1000n, 998n, 999n, 1000n]),
      ["seeded", "fired", "waiting", "waiting", "rearmed", "fired", "rearmed", "waiting", "fired"]);
    assert.equal(priceCrossRearmLevel(rule({ bandBps: 0 })), "1000");

    const down = createPriceCrossAlerts({ rules: [rule({ direction: "below", bandBps: 0 })] });
    assert.deepEqual(walk(down, [1001n, 1000n, 1000n, 999n, 1001n, 1000n]),
      ["seeded", "fired", "waiting", "waiting", "rearmed", "fired"]);
  });

  test("a fractional re-arm level is compared exactly, without rounding either way", () => {
    // 1001 * 9975 / 10000 = 998.4975 and 1001 * 10025 / 10000 = 1003.5025.
    const above = rule({ threshold: 1001n, bandBps: 25 });
    const below = rule({ threshold: 1001n, bandBps: 25, direction: "below" });
    assert.equal(priceCrossRearmLevel(above), "998.4975");
    assert.equal(priceCrossRearmLevel(below), "1003.5025");
    assert.equal(priceCrossRearmLevel(rule({ threshold: 7n, bandBps: 5000 })), "3.5");
    assert.equal(priceCrossRearmLevel(rule({ threshold: 1n, bandBps: 9999 })), "0.0001");

    const up = createPriceCrossAlerts({ rules: [above] });
    assert.deepEqual(walk(up, [900n, 1001n, 999n, 998n]), ["seeded", "fired", "waiting", "rearmed"]);
    const down = createPriceCrossAlerts({ rules: [below] });
    assert.deepEqual(walk(down, [1100n, 1001n, 1003n, 1004n]), ["seeded", "fired", "waiting", "rearmed"]);
  });

  test("prices beyond floating-point range stay exact to the last unit", () => {
    const line = 10n ** 30n + 7n;
    const alerts = createPriceCrossAlerts({ rules: [rule({ threshold: line, bandBps: 1 })] });
    // Re-arm level is line * 9999 / 10000 = 999900000000000000000000000006.9993.
    assert.equal(priceCrossRearmLevel(rule({ threshold: line, bandBps: 1 })), "999900000000000000000000000006.9993");
    // Number() would collapse line - 1 and line into the same double; bigint does not.
    assert.equal(Number(line - 1n), Number(line));
    assert.deepEqual(walk(alerts, [line - 1n, line, 999_900_000_000_000_000_000_000_000_006n, 999_900_000_000_000_000_000_000_000_005n, line]),
      ["seeded", "fired", "rearmed", "waiting", "fired"]);
    // One unit over the re-arm level does not re-arm.
    const edge = createPriceCrossAlerts({ rules: [rule({ threshold: line, bandBps: 1 })] });
    assert.deepEqual(walk(edge, [line - 1n, line, 999_900_000_000_000_000_000_000_000_007n, line]),
      ["seeded", "fired", "waiting", "waiting"]);
  });

  test("a first reading already past the line seeds disarmed and does not fire", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    const seeded = alerts.observe(read(1, 1500n), "s1");
    assert.deepEqual(seeded.deliveries, []);
    assert.deepEqual(seeded.results[0], {
      ruleId: "above-1000", status: "seeded", phase: "disarmed",
      reason: "baseline seeded at or past the line; waits for the price to leave the band before it can fire",
    });
    assert.deepEqual(seeded.suppressed, [{ ruleId: "above-1000", reason: seeded.results[0]!.reason }]);
    assert.deepEqual(walk(alerts, [1200n, 995n, 1000n, 980n, 1000n], 2), ["waiting", "waiting", "waiting", "rearmed", "fired"]);
    // A first reading exactly at the line counts as past it.
    const atLine = createPriceCrossAlerts({ rules: [rule()] });
    assert.equal(atLine.observe(read(1, 1000n), "a1").results[0]!.phase, "disarmed");
  });

  test("stale and unavailable readings never trigger, are reported, and keep the current phase", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    const early = alerts.observe(read(1, null, { state: "unavailable", source: "synthetic-outage" }), "u1");
    assert.deepEqual(early.results, [{
      ruleId: "above-1000", status: "unavailable", phase: "unseeded",
      reason: "price unavailable from synthetic-outage; never triggers or re-arms",
    }]);
    assert.equal(alerts.phase("above-1000"), "unseeded");
    alerts.observe(read(2, 900n), "v2");

    const stale = alerts.observe(read(3, 5000n, { state: "stale" }), "s3");
    assert.deepEqual(stale.deliveries, []);
    assert.deepEqual(stale.results, [{
      ruleId: "above-1000", status: "stale", phase: "armed",
      reason: "price stale from synthetic-fixture (carried price 5000 ignored); never triggers or re-arms",
    }]);
    assert.deepEqual(stale.suppressed, [{ ruleId: "above-1000", reason: stale.results[0]!.reason }]);
    const staleNull = alerts.observe(read(4, null, { state: "stale" }), "s4");
    assert.equal(staleNull.results[0]!.reason, "price stale from synthetic-fixture; never triggers or re-arms");
    assert.equal(alerts.observe(read(5, null, { state: "unavailable" }), "u5").results[0]!.phase, "armed");

    // The crossing happened during the gap; the next valid reading reports it, and the evidence shows the gap.
    const late = alerts.observe(read(6, 1100n), "v6");
    assert.equal(late.deliveries.length, 1);
    assert.deepEqual(late.deliveries[0]!.evidence.previous, { price: "900", observedAt: 2 });
  });

  test("stale and unavailable readings never re-arm a disarmed rule", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    walk(alerts, [900n, 1000n]);
    for (const [i, state] of (["stale", "unavailable", "stale"] as const).entries()) {
      const price = state === "unavailable" ? null : 1n;
      const outcome = alerts.observe(read(10 + i, price, { state }), "g" + String(i));
      assert.equal(outcome.results[0]!.status, state);
      assert.equal(outcome.results[0]!.phase, "disarmed");
    }
    // Back inside the band: still disarmed, so the line does not fire.
    assert.deepEqual(walk(alerts, [995n, 1000n], 20), ["waiting", "waiting"]);
  });

  test("older and same-time readings are rejected and change nothing", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    alerts.observe(read(100, 900n), "o1");
    const older = alerts.observe(read(99, 5000n), "o2");
    assert.deepEqual(older.deliveries, []);
    assert.deepEqual(older.results, [{
      ruleId: "above-1000", status: "out-of-order", phase: "armed",
      reason: "reading at 99 is not newer than the last accepted one at 100",
    }]);
    assert.equal(alerts.observe(read(100, 5000n), "o3").results[0]!.status, "out-of-order");
    // A stale reading still moves the clock: a valid reading older than it is out of order.
    alerts.observe(read(200, null, { state: "unavailable" }), "o4");
    assert.equal(alerts.observe(read(150, 5000n), "o5").results[0]!.status, "out-of-order");
    // The rejected readings left the rule armed with its seed, so the next real crossing fires from it.
    const fire = alerts.observe(read(201, 1000n), "o6").deliveries[0]!;
    assert.deepEqual(fire.evidence.previous, { price: "900", observedAt: 100 });
    // Each rule keeps its own clock: a reading for another token does not move this rule's clock.
    const two = createPriceCrossAlerts({ rules: [rule(), rule({ id: "other", source: { kind: "token", mint: OTHER } })] });
    two.observe(read(50, 900n, { mint: OTHER }), "t1");
    assert.equal(two.observe(read(10, 900n), "t2").results[0]!.status, "seeded");
  });

  test("a reading in another unit is rejected rather than compared", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    alerts.observe(read(1, 900n), "m1");
    const other = alerts.observe(read(2, 5000n, { unit: "usd-micro" }), "m2");
    assert.deepEqual(other.deliveries, []);
    assert.deepEqual(other.results[0], {
      ruleId: "above-1000", status: "unit-mismatch", phase: "armed",
      reason: "price unit usd-micro does not match the rule's " + UNIT + "; not compared",
    });
    // It did not move the clock either.
    assert.equal(alerts.observe(read(2, 1000n), "m3").results[0]!.status, "fired");
  });

  test("rules stay independent; other tokens and channel-less rules are not applicable", () => {
    const alerts = createPriceCrossAlerts({
      rules: [
        rule(),
        rule({ id: "below-900", direction: "below", threshold: 900n, bandBps: 0 }),
        rule({ id: "other-token", source: { kind: "token", mint: OTHER } }),
        rule({ id: "no-channel", channels: [] }),
      ],
    });
    const first = alerts.observe(read(1, 950n), "i1");
    assert.deepEqual(first.results.map(r => [r.ruleId, r.status, r.phase]), [
      ["above-1000", "seeded", "armed"], ["below-900", "seeded", "armed"],
      ["other-token", "not-applicable", "unseeded"], ["no-channel", "not-applicable", "unseeded"],
    ]);
    assert.equal(first.results[2]!.reason, "event is for another token");
    assert.equal(first.results[3]!.reason, "no delivery channel configured");
    const up = alerts.observe(read(2, 1000n), "i2");
    assert.deepEqual(up.deliveries.map(d => d.ruleId), ["above-1000"]);
    const down = alerts.observe(read(3, 900n), "i3");
    assert.deepEqual(down.deliveries.map(d => d.ruleId), ["below-900"]);
    // The drop to 900 re-armed the above rule (under its 990 re-arm level) and disarmed the below rule.
    assert.equal(down.results[0]!.status, "rearmed");
    assert.equal(alerts.phase("above-1000"), "armed");
    assert.equal(alerts.phase("below-900"), "disarmed");
    assert.throws(() => alerts.phase("missing"), /unknown alert rule id/u);
  });

  test("a throttled crossing stays armed and fires once the throttle allows if still past the line", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule({ throttleSeconds: 60 })] });
    alerts.observe(read(0, 900n), "h0");
    assert.equal(alerts.observe(read(10, 1000n), "h1").deliveries.length, 1);
    assert.equal(alerts.observe(read(20, 900n), "h2").results[0]!.status, "rearmed");
    const held = alerts.observe(read(30, 1010n), "h3");
    assert.deepEqual(held.results[0], { ruleId: "above-1000", status: "held", phase: "armed", reason: "throttled; still armed" });
    // Falls back inside the band: armed but quiet.
    assert.equal(alerts.observe(read(50, 995n), "h4").results[0]!.status, "waiting");
    // Past the line again once the throttle allows: exactly one fire for the crossing.
    assert.equal(alerts.observe(read(70, 1001n), "h5").deliveries.length, 1);
    assert.equal(alerts.observe(read(80, 1001n), "h6").results[0]!.status, "waiting");
  });

  test("a first-touch rule fires on its first crossing only", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule({ firstTouchOnly: true })] });
    assert.deepEqual(walk(alerts, [900n, 1000n, 900n, 1000n]), ["seeded", "fired", "rearmed", "held"]);
    assert.equal(alerts.observe(read(9, 1000n), "f9").results[0]!.reason, "already alerted on this token; still armed");
  });

  test("a repeated reading key is evaluated zero times via the seen-set", () => {
    const seen = new BoundedSeenSet(2);
    const alerts = createPriceCrossAlerts({ rules: [rule()] }, seen);
    alerts.observe(read(1, 900n), "d1");
    assert.equal(alerts.observe(read(2, 1000n), "d2").deliveries.length, 1);
    assert.deepEqual(alerts.observe(read(2, 1000n), "d2"), { key: "d2", duplicate: true, deliveries: [], results: [], suppressed: [] });
    alerts.observe(read(3, 950n), "d3");
    assert.deepEqual(alerts.seen(), { size: 2, capacity: 2, evictions: 1 });
  });

  test("malformed readings throw before any rule changes", () => {
    const alerts = createPriceCrossAlerts({ rules: [rule()] });
    alerts.observe(read(1, 900n), "x0");
    const bad: Array<[PriceReading, string, RegExp]> = [
      [read(2, null), "x1", /a valid reading needs a price/u],
      [read(2, 5n, { state: "unavailable" }), "x2", /an unavailable reading carries no price/u],
      [read(2, -1n), "x3", /nonnegative bigint/u],
      [read(2, 1000 as unknown as bigint), "x4", /nonnegative bigint/u],
      [read(2.5, 1000n), "x5", /nonnegative integer/u],
      [read(-1, 1000n), "x6", /nonnegative integer/u],
      [read(Number.NaN, 1000n), "x7", /nonnegative integer/u],
      [read(2, 1000n, { state: "fresh" as PriceReadingKind }), "x8", /valid, stale or unavailable/u],
      [read(2, 1000n, { unit: " " }), "x9", /unit must be nonempty/u],
      [read(2, 1000n, { source: "" }), "x10", /source must be nonempty/u],
      [read(2, 1000n, { mint: "" }), "x11", /mint must be nonempty/u],
      [read(2, 1000n), "", /key must be nonempty/u],
    ];
    for (const [reading, key, error] of bad) assert.throws(() => alerts.observe(reading, key), error);
    // None of them was recorded as seen or moved the clock; the rule is still armed from its seed.
    assert.equal(alerts.seen().size, 1);
    assert.equal(alerts.observe(read(2, 1000n), "x1").results[0]!.status, "fired");
  });

  test("invalid rules are refused when the alerter is created", () => {
    const refuse = (over: Partial<PriceCrossRule>, error: RegExp): void => {
      assert.throws(() => createPriceCrossAlerts({ rules: [rule(over)] }), error);
    };
    refuse({ threshold: 0n }, /positive bigint/u);
    refuse({ threshold: -5n }, /positive bigint/u);
    refuse({ threshold: 1000 as unknown as bigint }, /positive bigint/u);
    refuse({ bandBps: -1 }, /0\.\.9999/u);
    refuse({ bandBps: 10_000 }, /0\.\.9999/u);
    refuse({ bandBps: 1.5 }, /0\.\.9999/u);
    refuse({ direction: "sideways" as PriceCrossDirection }, /above or below/u);
    refuse({ unit: "" }, /unit must be nonempty/u);
    refuse({ id: " " }, /id must be nonempty/u);
    refuse({ source: { kind: "wallet", address: MINT } }, /watch one token/u);
    refuse({ minQuote: 1n }, /no quote threshold/u);
    refuse({ throttleSeconds: -1 }, /throttleSeconds/u);
    assert.throws(() => createPriceCrossAlerts({ rules: [rule(), rule()] }), /duplicate alert rule id/u);
    // The upper band edge is allowed and can still re-arm, at price 0 for a threshold of 1.
    const widest = createPriceCrossAlerts({ rules: [rule({ threshold: 1n, bandBps: 9_999 })] });
    assert.deepEqual(walk(widest, [0n, 1n, 0n, 1n]), ["seeded", "fired", "rearmed", "fired"]);
  });

  test("random walks match an independent reference: one fire per real crossing", () => {
    // Reference: reading i fires when it is valid and at or past the line, an earlier valid reading
    // exists, and the nearest earlier valid reading that was past the line or beyond the band was beyond
    // the band (or there was none). Throttle and first-touch are off here.
    const walkArb = fc.record({
      direction: fc.constantFrom<PriceCrossDirection>("above", "below"),
      threshold: fc.bigInt({ min: 1n, max: 2_000n }),
      bandBps: fc.integer({ min: 0, max: 9_999 }),
      steps: fc.array(fc.record({
        kind: fc.constantFrom<PriceReadingKind>("valid", "valid", "valid", "stale", "unavailable"),
        price: fc.bigInt({ min: 0n, max: 4_000n }),
        gap: fc.integer({ min: 1, max: 5 }),
      }), { minLength: 1, maxLength: 60 }),
    });
    fc.assert(fc.property(walkArb, ({ direction, threshold, bandBps, steps }) => {
      const subject = rule({ direction, threshold, bandBps });
      const alerts = createPriceCrossAlerts({ rules: [subject] });
      const past = (p: bigint): boolean => direction === "above" ? p >= threshold : p <= threshold;
      const beyond = (p: bigint): boolean => direction === "above"
        ? p * 10_000n < threshold * BigInt(10_000 - bandBps)
        : p * 10_000n > threshold * BigInt(10_000 + bandBps);
      const valid: bigint[] = [];
      let at = 0;
      steps.forEach((step, i) => {
        at += step.gap;
        const price = step.kind === "unavailable" ? null : step.price;
        const outcome = alerts.observe(read(at, price, { state: step.kind }), "p" + String(i));
        let expected = false;
        if (step.kind === "valid") {
          const anchor = [...valid].reverse().find(p => past(p) || beyond(p));
          expected = past(step.price) && valid.length > 0 && (anchor === undefined || beyond(anchor));
          valid.push(step.price);
        }
        assert.equal(outcome.deliveries.length, expected ? 1 : 0, "step " + String(i));
        assert.equal(outcome.results.length, 1);
        if (step.kind !== "valid") assert.equal(outcome.results[0]!.status, step.kind);
      });
    }), { numRuns: 400, seed: 20261216 });
  });
});
