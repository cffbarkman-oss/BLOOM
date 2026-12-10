import assert from "node:assert/strict";
import { test } from "node:test";
import { LiquidityWatch } from "../src/liquidity-watch.js";

test("the first observation seeds the baseline and never alerts", () => {
  const watch = new LiquidityWatch();
  assert.equal(watch.observe("MintA", 100_000, 1), null);
  assert.equal(watch.entry("MintA")?.usd, 100_000);
  assert.equal(watch.size, 1);
});

test("a drop against the seeded baseline alerts with the right basis points", () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100_000, 1);
  const alert = watch.observe("MintA", 40_000, 2);
  assert.equal(alert?.dropBps, 6000);
  assert.equal(watch.entry("MintA")?.usd, 40_000);
});

test("a null reading is not a zero and does not reset the baseline", () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100_000, 1);
  assert.equal(watch.observe("MintA", null, 2), null);
  assert.equal(watch.entry("MintA")?.usd, 100_000);
});

test("poll is sequential, counts observations, and preserves baselines on failure", async () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100_000, 1);
  const calls: string[] = [];
  const provider = async (mint: string): Promise<number | null> => {
    calls.push(mint);
    if (mint === "MintB") throw new Error("boom");
    if (mint === "MintC") return null;
    return 30_000;
  };
  const result = await watch.poll(["MintA", "MintB", "MintC"], provider, 2);
  assert.deepEqual(calls, ["MintA", "MintB", "MintC"]);
  assert.equal(result.observed, 1);
  assert.deepEqual(result.readings, [{ mint: "MintA", usd: 30_000, observedAt: 2 }]);
  assert.deepEqual(result.failed, ["MintB"]);
  assert.equal(result.alerts.length, 1);
  assert.equal(watch.entry("MintB"), undefined);
});

test("a collapsed pool stays observable through repeated zeros and recovery", async () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100, 1);
  assert.equal(watch.observe("MintA", 0, 2)?.dropBps, 10_000);

  const repeated = await watch.poll(["MintA"], async () => 0, 3);
  assert.deepEqual(repeated, { alerts: [], observed: 1, readings: [{ mint: "MintA", usd: 0, observedAt: 3 }], failed: [] });
  assert.deepEqual(watch.entry("MintA"), { usd: 0, observedAt: 3, peakUsd: 100 });

  const sustained = await watch.poll(["MintA"], async () => 0, 902);
  assert.equal(sustained.observed, 1);
  assert.deepEqual(sustained.failed, []);
  assert.equal(sustained.alerts.length, 1);
  assert.equal(sustained.alerts[0]?.dropBps, 10_000);
  assert.equal(sustained.alerts[0]?.previousUsd, 100);

  const recovery = await watch.poll(["MintA"], async () => 90, 903);
  assert.deepEqual(recovery, { alerts: [], observed: 1, readings: [{ mint: "MintA", usd: 90, observedAt: 903 }], failed: [] });
  assert.deepEqual(watch.entry("MintA"), { usd: 90, observedAt: 903, peakUsd: 100 });
});

test("an initial zero baseline can persist and then recover without a false drop", () => {
  const watch = new LiquidityWatch();
  assert.equal(watch.observe("MintA", 0, 1), null);
  const restored = LiquidityWatch.fromJSON(watch.toJSON()).watch;
  assert.equal(restored.observe("MintA", 0, 2), null);
  assert.deepEqual(restored.entry("MintA"), { usd: 0, observedAt: 2, peakUsd: 0 });
  assert.equal(restored.observe("MintA", 100, 3), null);
  assert.deepEqual(restored.entry("MintA"), { usd: 100, observedAt: 3, peakUsd: 100 });
  assert.equal(restored.observe("MintA", 50, 4)?.dropBps, 5000);
});

test("invalid liquidity is rejected without replacing or seeding baselines", async () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100, 1);
  const baseline = { usd: 100, observedAt: 1, peakUsd: 100 };

  for (const invalid of [-1, NaN, Infinity, -Infinity]) {
    assert.throws(() => watch.observe("MintA", invalid, 2), /zero or more/);
    assert.deepEqual(watch.entry("MintA"), baseline);
    const result = await watch.poll(["MintA", "MintB"], async () => invalid, 2);
    assert.deepEqual(result, { alerts: [], observed: 0, readings: [], failed: ["MintA", "MintB"] });
    assert.deepEqual(watch.entry("MintA"), baseline);
    assert.equal(watch.entry("MintB"), undefined);
  }

  const recovery = await watch.poll(["MintA", "MintB"], async () => 50, 3);
  assert.equal(recovery.observed, 2);
  assert.deepEqual(recovery.failed, []);
  assert.equal(recovery.alerts.length, 1);
  assert.equal(recovery.alerts[0]?.mint, "MintA");
  assert.equal(recovery.alerts[0]?.dropBps, 5000);
  assert.deepEqual(watch.entry("MintA"), { usd: 50, observedAt: 3, peakUsd: 100 });
  assert.deepEqual(watch.entry("MintB"), { usd: 50, observedAt: 3, peakUsd: 50 });
});

test("reset forgets a baseline so the next reading only seeds", () => {
  const watch = new LiquidityWatch();
  watch.observe("MintA", 100_000, 1);
  watch.reset("MintA");
  assert.equal(watch.observe("MintA", 1_000, 2), null);
});
test("toJSON and fromJSON round-trip the baselines", () => {
  const watch = new LiquidityWatch({ minDropBps: 2500 });
  watch.observe("MintA", 100_000, 10);
  watch.observe("MintB", 5, 11);
  const restored = LiquidityWatch.fromJSON(watch.toJSON(), { minDropBps: 2500 });
  assert.equal(restored.skipped, 0);
  assert.deepEqual(restored.watch.entry("MintA"), { usd: 100_000, observedAt: 10, peakUsd: 100_000 });
  assert.equal(restored.watch.toJSON().MintB?.usd, 5);
});

test("a corrupt state file loses entries rather than crashing or inventing baselines", () => {
  const restored = LiquidityWatch.fromJSON({ good: { usd: 10, observedAt: 1 }, bad: { usd: "x" }, worse: null });
  assert.equal(restored.skipped, 2);
  assert.equal(restored.watch.size, 1);
  assert.equal(LiquidityWatch.fromJSON("nonsense").skipped, 0);
});

test("AUD-174: restore distinguishes a valid map, malformed root and partial entries", () => {
  assert.equal(LiquidityWatch.fromJSON({}).status, "valid");
  for (const value of [null, [], "nonsense", 10]) {
    assert.equal(LiquidityWatch.fromJSON(value).status, "unreadable");
  }
  const restored = LiquidityWatch.fromJSON({
    "synthetic-good": { synthetic: true, usd: 100, observedAt: 1, peakUsd: 150 },
    "synthetic-inconsistent": { synthetic: true, usd: 100, observedAt: 1, peakUsd: 50 },
    "synthetic-malformed": { synthetic: true, usd: 100, observedAt: 1, peakUsd: "unavailable" },
    "synthetic-legacy": { synthetic: true, usd: 100, observedAt: 1 },
  });
  assert.equal(restored.status, "partial");
  assert.equal(restored.skipped, 2);
  assert.deepEqual(restored.watch.toJSON(), {
    "synthetic-good": { usd: 100, observedAt: 1, peakUsd: 150 },
    "synthetic-legacy": { usd: 100, observedAt: 1, peakUsd: 100 },
  });
});
test("a slow bleed alerts against the peak even when no single round crosses the threshold", () => {
  const watch = new LiquidityWatch({ minDropBps: 3000 });
  watch.observe("Bleed", 6_091, 1);
  assert.equal(watch.observe("Bleed", 4_797, 2), null);
  assert.equal(watch.observe("Bleed", 4_494, 3), null);
  const alert = watch.observe("Bleed", 3_537, 4);
  assert.notEqual(alert, null);
  assert.equal(alert?.dropBps, 4193);
  assert.equal(alert?.previousUsd, 6_091);
});

test("a legacy state entry without a peak is restored with the observed value as its peak", () => {
  const restored = LiquidityWatch.fromJSON({ old: { usd: 50, observedAt: 1 } });
  assert.equal(restored.watch.entry("old")?.peakUsd, 50);
});
test("a sustained bleed alerts once per cooldown, not once per round", () => {
  const watch = new LiquidityWatch({ minDropBps: 3000, minAlertIntervalSeconds: 900 });
  watch.observe("Bleed", 10_000, 1);
  assert.notEqual(watch.observe("Bleed", 5_000, 10), null);
  assert.equal(watch.observe("Bleed", 4_000, 70), null);
  assert.equal(watch.observe("Bleed", 3_000, 130), null);
  assert.notEqual(watch.observe("Bleed", 2_000, 920), null);
});

test("the cooldown is per mint, and reset clears it", () => {
  const watch = new LiquidityWatch({ minDropBps: 3000, minAlertIntervalSeconds: 900 });
  watch.observe("A", 10_000, 1);
  watch.observe("B", 10_000, 1);
  assert.notEqual(watch.observe("A", 5_000, 10), null);
  assert.notEqual(watch.observe("B", 5_000, 10), null);
  watch.reset("A");
  watch.observe("A", 10_000, 20);
  assert.notEqual(watch.observe("A", 5_000, 30), null);
});

test("AUD-108: a JSON round trip retains cooldown through its configured interval", () => {
  const options = { minAlertIntervalSeconds: 30 };
  const watch = new LiquidityWatch(options);
  watch.observe("sample", 100, 10);
  assert.notEqual(watch.observe("sample", 50, 20), null);
  watch.observe("sample", 40, 25);
  const saved: unknown = JSON.parse(JSON.stringify(watch));
  const restored = LiquidityWatch.fromJSON(saved, options);
  assert.equal(restored.skipped, 0);
  assert.equal(restored.watch.toJSON().sample?.lastAlertAt, 20);
  assert.equal(restored.watch.observe("sample", 40, 49), null);
  assert.notEqual(restored.watch.observe("sample", 40, 50), null);
  restored.watch.reset("sample");
  restored.watch.observe("sample", 100, 51);
  assert.notEqual(restored.watch.observe("sample", 40, 52), null);
});

test("AUD-108: legacy entries restore and malformed cooldown timestamps are counted", () => {
  const restored = LiquidityWatch.fromJSON({
    legacy: { usd: 100, observedAt: 10 },
    measured: { usd: 50, observedAt: 20, peakUsd: 100, lastAlertAt: 15 },
    invalid: { usd: 50, observedAt: 20, peakUsd: 100, lastAlertAt: "unknown" },
    inconsistent: { usd: 50, observedAt: 20, peakUsd: 100, lastAlertAt: 21 },
  });
  assert.equal(restored.skipped, 2);
  assert.deepEqual(restored.watch.toJSON(), {
    legacy: { usd: 100, observedAt: 10, peakUsd: 100 },
    measured: { usd: 50, observedAt: 20, peakUsd: 100, lastAlertAt: 15 },
  });
});

test("AUD-161: queued rounds use one provider at a time and publish in timestamp order", async () => {
  const watch = new LiquidityWatch();
  const order: number[] = [];
  let active = 0;
  let maxActive = 0;
  let start!: () => void;
  let release!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const earlier = watch.poll(["sample"], async () => {
    maxActive = Math.max(maxActive, ++active);
    start();
    await gate;
    active -= 1;
    return 100;
  }, 10).then(result => { order.push(result.readings[0]!.observedAt); return result; });
  await started;
  const later = watch.poll(["sample"], async () => {
    maxActive = Math.max(maxActive, ++active);
    active -= 1;
    return 90;
  }, 20).then(result => { order.push(result.readings[0]!.observedAt); return result; });
  release();
  await Promise.all([earlier, later]);
  assert.equal(maxActive, 1);
  assert.deepEqual(order, [10, 20]);
  assert.deepEqual(watch.entry("sample"), { usd: 90, observedAt: 20, peakUsd: 100 });
  assert.notEqual(watch.observe("sample", 50, 30), null);
});

test("AUD-163: accepted readings distinguish measured zero, unavailable pair and failed read", async () => {
  const watch = new LiquidityWatch();
  watch.observe("unavailable", 100, 1);
  watch.observe("failed", 200, 1);
  const result = await watch.poll(["zero", "unavailable", "failed"], async mint => {
    if (mint === "failed") throw new Error("provider unavailable");
    return mint === "zero" ? 0 : null;
  }, 2);
  assert.equal(result.observed, 1);
  assert.deepEqual(result.readings, [{ mint: "zero", usd: 0, observedAt: 2 }]);
  assert.deepEqual(result.failed, ["failed"]);
  assert.equal(watch.entry("unavailable")?.observedAt, 1);
  assert.equal(watch.entry("failed")?.observedAt, 1);
});

test("AUD-161: an observation with an older round timestamp cannot replace the last-good baseline", async () => {
  const watch = new LiquidityWatch();
  await watch.poll(["sample"], async () => 100, 20);
  const earlier = await watch.poll(["sample"], async () => 90, 19);
  assert.equal(earlier.observed, 0);
  assert.deepEqual(earlier.failed, ["sample"]);
  assert.deepEqual(watch.entry("sample"), { usd: 100, observedAt: 20, peakUsd: 100 });
  const next = await watch.poll(["sample"], async () => 95, 21);
  assert.deepEqual(next.readings, [{ mint: "sample", usd: 95, observedAt: 21 }]);
  assert.deepEqual(next.failed, []);
});
