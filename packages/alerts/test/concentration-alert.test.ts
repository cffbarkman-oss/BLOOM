import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createConcentrationAlerts, type ConcentrationObservation, type ConcentrationRule } from "../src/concentration-alert.js";
import { BoundedSeenSet } from "../src/seen-set.js";

// Synthetic fixtures only: no network, no real holder data.
const MINT = "MintConcentrationSynthetic1111111111111111";
const OTHER = "MintOtherSynthetic2222222222222222222222222";
const SUPPLY = 1_000_000n;

const rule = (over: Partial<ConcentrationRule> = {}): ConcentrationRule => ({
  id: "top10-20pct",
  source: { kind: "token", mint: MINT },
  channels: ["app"],
  topN: 10,
  thresholdBps: 2000,
  ...over,
});

const obs = (at: number, topAmount: bigint | null, over: Partial<ConcentrationObservation> = {}): ConcentrationObservation => ({
  mint: MINT,
  at,
  topN: 10,
  topAmount,
  supply: SUPPLY,
  source: "synthetic-fixture",
  identity: "owner",
  ...over,
});

describe("holder concentration alerts", () => {
  test("first known observation seeds the baseline; crossings fire in both directions with evidence", () => {
    const alerts = createConcentrationAlerts({ rules: [rule()] });
    const seeded = alerts.observe(obs(100, 150_000n), "k1");
    assert.deepEqual(seeded.deliveries, []);
    assert.deepEqual(seeded.suppressed, [{ ruleId: "top10-20pct", reason: "baseline seeded below the threshold" }]);

    assert.deepEqual(alerts.observe(obs(200, 180_000n), "k2").suppressed, [{ ruleId: "top10-20pct", reason: "no crossing" }]);

    const up = alerts.observe(obs(300, 254_321n), "k3");
    assert.equal(up.deliveries.length, 1);
    const [rise] = up.deliveries;
    assert.equal(rise!.kind, "holder-concentration");
    assert.equal(rise!.ruleId, "top10-20pct");
    assert.equal(rise!.mint, MINT);
    assert.deepEqual(rise!.channels, ["app"]);
    assert.equal(rise!.at, 300);
    assert.deepEqual(rise!.evidence, {
      state: "observed", source: "synthetic-fixture", observedAt: 300, topN: 10,
      topAmount: "254321", supply: "1000000", shareBps: 2543, thresholdBps: 2000, direction: "above",
      previous: { shareBps: 1500, observedAt: 100 }, identity: "owner",
    });
    assert.equal(rise!.message, MINT + " top 10 holders hold 25.43% of supply, now above the 20.00% threshold"
      + " (was 15.00%; synthetic-fixture, observed 1970-01-01T00:05:00.000Z).");
    // Delivery records only, and they survive JSON (amounts are decimal strings).
    assert.deepEqual(JSON.parse(JSON.stringify(rise)), rise);

    const down = alerts.observe(obs(400, 100_000n), "k4").deliveries;
    assert.equal(down.length, 1);
    assert.equal(down[0]!.evidence.direction, "below");
    assert.deepEqual(down[0]!.evidence.previous, { shareBps: 2543, observedAt: 300 });
    assert.match(down[0]!.message, /now below the 20\.00% threshold \(was 25\.43%;/);
    assert.match(down[0]!.message, /not a sign of safety\.$/);
    assert.doesNotMatch(down[0]!.message, /\bsafe\b/);
  });

  test("a baseline above the threshold does not fire, and the threshold is inclusive", () => {
    const alerts = createConcentrationAlerts({ rules: [rule()] });
    assert.equal(alerts.observe(obs(10, 300_000n), "a").deliveries.length, 0);
    // One base unit under 20% floors to 1999 bps: below.
    const under = alerts.observe(obs(20, 199_999n), "b").deliveries;
    assert.equal(under.length, 1);
    assert.equal(under[0]!.evidence.shareBps, 1999);
    assert.equal(under[0]!.evidence.direction, "below");
    // Exactly 20% is at the threshold: above.
    const at = alerts.observe(obs(30, 200_000n), "c").deliveries;
    assert.equal(at.length, 1);
    assert.equal(at[0]!.evidence.shareBps, 2000);
    assert.equal(at[0]!.evidence.direction, "above");
  });

  test("bounds: 10000 bps threshold needs the whole supply, 1 bps needs any holding, exact bigint maths", () => {
    const whole = createConcentrationAlerts({ rules: [rule({ thresholdBps: 10_000 })] });
    whole.observe(obs(1, SUPPLY - 1n), "w1");
    assert.equal(whole.observe(obs(2, SUPPLY - 1n), "w2").deliveries.length, 0);
    assert.equal(whole.observe(obs(3, SUPPLY), "w3").deliveries[0]?.evidence.shareBps, 10_000);

    const any = createConcentrationAlerts({ rules: [rule({ thresholdBps: 1 })] });
    any.observe(obs(1, 0n), "a1");
    assert.equal(any.observe(obs(2, 99n), "a2").deliveries.length, 0); // 0.99 bps floors to 0
    assert.equal(any.observe(obs(3, 100n), "a3").deliveries.length, 1);

    // Supplies past 2^53 stay exact.
    const big = 10n ** 27n;
    const huge = createConcentrationAlerts({ rules: [rule()] });
    huge.observe(obs(1, big / 5n - 1n, { supply: big }), "h1");
    const crossed = huge.observe(obs(2, big / 5n, { supply: big }), "h2").deliveries;
    assert.equal(crossed[0]?.evidence.topAmount, (big / 5n).toString());
    assert.equal(crossed[0]?.evidence.shareBps, 2000);
  });

  test("throttling: a crossing inside the window waits, fires later if it still holds, and a flap stays quiet", () => {
    const alerts = createConcentrationAlerts({ rules: [rule({ throttleSeconds: 600 })] });
    alerts.observe(obs(0, 100_000n), "t0");
    assert.equal(alerts.observe(obs(100, 250_000n), "t1").deliveries.length, 1);

    // Back below within 600 s: throttled, not lost.
    assert.deepEqual(alerts.observe(obs(200, 150_000n), "t2").suppressed, [{ ruleId: "top10-20pct", reason: "throttled" }]);
    assert.deepEqual(alerts.observe(obs(699, 150_000n), "t3").suppressed, [{ ruleId: "top10-20pct", reason: "throttled" }]);
    // At exactly 600 s after the last fire the throttle allows it.
    const late = alerts.observe(obs(700, 140_000n), "t4").deliveries;
    assert.equal(late.length, 1);
    assert.equal(late[0]!.evidence.direction, "below");
    assert.deepEqual(late[0]!.evidence.previous, { shareBps: 2500, observedAt: 100 });

    // Up inside the window, then back down before it ends: the user was told "below", so nothing is owed.
    assert.deepEqual(alerts.observe(obs(800, 260_000n), "t5").suppressed, [{ ruleId: "top10-20pct", reason: "throttled" }]);
    assert.deepEqual(alerts.observe(obs(900, 120_000n), "t6").suppressed, [{ ruleId: "top10-20pct", reason: "no crossing" }]);
    assert.deepEqual(alerts.observe(obs(2000, 120_000n), "t7").suppressed, [{ ruleId: "top10-20pct", reason: "no crossing" }]);
  });

  test("unknown and unavailable data never fire, never count as below, and leave the baseline untouched", () => {
    const alerts = createConcentrationAlerts({ rules: [rule()] });
    assert.deepEqual(alerts.observe(obs(1, null), "u0").suppressed,
      [{ ruleId: "top10-20pct", reason: "concentration unknown: top holder amount not observed" }]);
    // Still no baseline: this known observation seeds it.
    assert.deepEqual(alerts.observe(obs(2, 300_000n), "u1").suppressed,
      [{ ruleId: "top10-20pct", reason: "baseline seeded above the threshold" }]);

    assert.deepEqual(alerts.observe(obs(3, null, { missing: "unavailable" }), "u2").suppressed,
      [{ ruleId: "top10-20pct", reason: "concentration unavailable: top holder amount not observed" }]);
    assert.deepEqual(alerts.observe(obs(4, 100_000n, { supply: null }), "u3").suppressed,
      [{ ruleId: "top10-20pct", reason: "concentration unknown: supply not observed" }]);
    assert.deepEqual(alerts.observe(obs(5, 0n, { supply: 0n }), "u4").suppressed,
      [{ ruleId: "top10-20pct", reason: "concentration unavailable: supply is zero" }]);
    // None of those moved the told side: the next known "above" is no crossing.
    assert.deepEqual(alerts.observe(obs(6, 290_000n), "u5").suppressed, [{ ruleId: "top10-20pct", reason: "no crossing" }]);
  });

  test("a different top-N, another token, no channel or a stale observation is suppressed with its reason", () => {
    const alerts = createConcentrationAlerts({ rules: [rule(), rule({ id: "quiet", channels: [] })] });
    const outcome = alerts.observe(obs(10, 100_000n, { topN: 5 }), "m1");
    assert.deepEqual(outcome.suppressed, [
      { ruleId: "top10-20pct", reason: "observation measures top 5, rule watches top 10" },
      { ruleId: "quiet", reason: "no delivery channel configured" },
    ]);
    assert.deepEqual(alerts.observe(obs(11, 100_000n, { mint: OTHER }), "m2").suppressed[0],
      { ruleId: "top10-20pct", reason: "event is for another token" });
    alerts.observe(obs(20, 100_000n), "m3");
    assert.deepEqual(alerts.observe(obs(19, 300_000n), "m4").suppressed[0],
      { ruleId: "top10-20pct", reason: "stale observation: older than the last accepted one" });
    // The stale reading did not move anything: a later crossing still fires against the 10% baseline.
    assert.equal(alerts.observe(obs(21, 300_000n), "m5").deliveries[0]?.evidence.previous.shareBps, 1000);
  });

  test("repeated observation keys are evaluated once, using the bounded seen-set", () => {
    const seen = new BoundedSeenSet(2);
    const alerts = createConcentrationAlerts({ rules: [rule()] }, seen);
    alerts.observe(obs(1, 100_000n), "d1");
    assert.equal(alerts.observe(obs(2, 300_000n), "d2").deliveries.length, 1);
    const again = alerts.observe(obs(2, 300_000n), "d2");
    assert.deepEqual(again, { key: "d2", duplicate: true, deliveries: [], suppressed: [] });
    alerts.observe(obs(3, 300_000n), "d3");
    assert.deepEqual(alerts.seen(), { size: 2, capacity: 2, evictions: 1 });
  });

  test("rules keep separate state; firstTouchOnly fires once per rule", () => {
    const alerts = createConcentrationAlerts({ rules: [
      rule({ id: "once", firstTouchOnly: true }),
      rule({ id: "top10-30pct", thresholdBps: 3000 }),
    ] });
    alerts.observe(obs(1, 100_000n), "f1");
    assert.deepEqual(alerts.observe(obs(2, 250_000n), "f2").deliveries.map(d => d.ruleId), ["once"]);
    assert.deepEqual(alerts.observe(obs(3, 350_000n), "f3").deliveries.map(d => d.ruleId), ["top10-30pct"]);
    const back = alerts.observe(obs(4, 100_000n), "f4");
    assert.deepEqual(back.deliveries.map(d => d.ruleId), ["top10-30pct"]);
    assert.deepEqual(back.suppressed, [{ ruleId: "once", reason: "already alerted on this token" }]);
  });

  test("non-wallet holder identity is stated in the message", () => {
    const alerts = createConcentrationAlerts({ rules: [rule()] });
    alerts.observe(obs(1, 100_000n, { identity: "token-account" }), "i1");
    const [delivery] = alerts.observe(obs(2, 300_000n, { identity: "token-account" }), "i2").deliveries;
    assert.equal(delivery!.evidence.identity, "token-account");
    assert.match(delivery!.message, /Holders measured as token-account, not wallets\.$/);
    const unlabelled = createConcentrationAlerts({ rules: [rule()] });
    unlabelled.observe(obs(1, 100_000n, { identity: undefined }), "i3");
    assert.equal(unlabelled.observe(obs(2, 300_000n, { identity: undefined }), "i4").deliveries[0]?.evidence.identity, "unknown");
  });

  test("malformed rules and observations are refused before any state or key is consumed", () => {
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ topN: 0 })] }), /topN must be a positive integer/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ thresholdBps: 0 })] }), /1\.\.10000/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ thresholdBps: 10_001 })] }), /1\.\.10000/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ thresholdBps: 20.5 })] }), /1\.\.10000/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ minQuote: 1n })] }), /no quote threshold/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ throttleSeconds: -1 })] }), /throttleSeconds/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule({ id: " " })] }), /nonempty/);
    assert.throws(() => createConcentrationAlerts({ rules: [rule(), rule()] }), /duplicate alert rule id/);

    const alerts = createConcentrationAlerts({ rules: [rule()] });
    assert.throws(() => alerts.observe(obs(1, SUPPLY + 1n), "x"), /exceeds supply/);
    assert.throws(() => alerts.observe(obs(1, -1n), "x"), /nonnegative bigint/);
    assert.throws(() => alerts.observe(obs(1, 5 as unknown as bigint), "x"), /nonnegative bigint/);
    assert.throws(() => alerts.observe(obs(Number.NaN, 1n), "x"), /observation time/);
    assert.throws(() => alerts.observe(obs(1, 1n, { source: "" }), "x"), /source must be nonempty/);
    assert.throws(() => alerts.observe(obs(1, 1n, { identity: "wallet" as never }), "x"), /holder identity/);
    assert.throws(() => alerts.observe(obs(1, 1n, { missing: "none" as never }), "x"), /unknown or unavailable/);
    assert.throws(() => alerts.observe(obs(1, 1n), ""), /key must be nonempty/);
    assert.deepEqual(alerts.seen(), { size: 0, capacity: 100_000, evictions: 0 });
    // The refused key "x" is still free, and the rule still has no baseline.
    assert.deepEqual(alerts.observe(obs(1, 300_000n), "x").suppressed,
      [{ ruleId: "top10-20pct", reason: "baseline seeded above the threshold" }]);
  });
});
