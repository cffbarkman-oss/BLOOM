/**
 * Threshold validation for the sentiment and liquidity-drop alerts.
 *
 * Synthetic data only, with no clock and no network. NaN compares false with everything, so an unchecked
 * threshold either opens a gate or silences an alert. These tests prove that a bad threshold is refused,
 * that a drop is compared before it is rounded, and that the message text stays the same.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deepestLiquidityUsd, liquidityDrop, liquidityDropAlert } from "../src/liquidity-drop.js";
import { LiquidityWatch } from "../src/liquidity-watch.js";
import { sentimentAlert, type SentimentAlertOptions, type SentimentSummaryLike } from "../src/sentiment-alert.js";

const MINT = "synthetic-mint-a";

const summary = (over: Partial<SentimentSummaryLike> = {}): SentimentSummaryLike =>
  ({ score: -0.7, posts: 8, authors: 5, confidence: 0.8, bullish: 1, bearish: 6, ...over });

/** Values that no numeric option may take. The strings stand for untyped callers. */
const NEVER_VALID: unknown[] = [Number.NaN, Infinity, -Infinity, -1, -Number.MIN_VALUE, "0.5", "", true, {}, 1n];

const refusal = (name: string, rule: string) => ({ name: "RangeError", message: name + " must be " + rule });

// Sentiment.

test("sentiment: each option refuses NaN, infinities, negatives and out-of-range values", () => {
  const cases: Array<[keyof SentimentAlertOptions, string, unknown[]]> = [
    ["minScoreDrop", "a finite number within 0..1", [...NEVER_VALID, 1 + Number.EPSILON, 50]],
    ["minConfidence", "a finite number within 0..1", [...NEVER_VALID, 1 + Number.EPSILON, 50]],
    ["minPosts", "a nonnegative integer", [...NEVER_VALID, 4.5, Number.MAX_SAFE_INTEGER + 1]],
  ];
  // A bad option is refused whether the summary would alert or stay quiet.
  const readings = [summary(), summary({ score: 0.4, posts: 0, confidence: 0 })];
  for (const [option, rule, values] of cases) {
    for (const value of values) {
      for (const reading of readings) {
        assert.throws(
          () => sentimentAlert(MINT, reading, { [option]: value } as SentimentAlertOptions),
          refusal(option, rule),
          option + " " + String(value),
        );
      }
    }
  }
});

test("sentiment: the post count refuses NaN, infinities, negatives and fractions", () => {
  for (const posts of [...NEVER_VALID, undefined, null, 7.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const score of [-0.7, 0.4]) {
      assert.throws(
        () => sentimentAlert(MINT, summary({ score, posts: posts as number })),
        refusal("posts", "a nonnegative integer"),
        String(posts),
      );
    }
  }
});

test("sentiment: each valid limit is accepted and inclusive", () => {
  const full = summary({ score: -1, confidence: 1, posts: 1 });
  const fires = (reading: SentimentSummaryLike, options: SentimentAlertOptions): boolean =>
    sentimentAlert(MINT, reading, options) !== null;
  assert.equal(fires(full, { minScoreDrop: 1, minConfidence: 1, minPosts: 1 }), true);
  assert.equal(fires({ ...full, score: -0.99 }, { minScoreDrop: 1, minConfidence: 1, minPosts: 1 }), false);
  assert.equal(fires({ ...full, confidence: 0.99 }, { minScoreDrop: 1, minConfidence: 1, minPosts: 1 }), false);
  assert.equal(fires({ ...full, posts: 0 }, { minScoreDrop: 1, minConfidence: 1, minPosts: 1 }), false);
  // Zero is in range and opens its own gate only.
  assert.equal(fires(summary({ score: -0.01 }), { minScoreDrop: 0 }), true);
  assert.equal(fires(summary({ confidence: 0 }), { minConfidence: 0 }), true);
  assert.equal(fires(summary({ posts: 0 }), { minPosts: 0 }), true);
  assert.equal(fires(summary({ posts: 0 }), { minScoreDrop: 0, minConfidence: 0 }), false);
  // The defaults, also when an option is explicitly undefined.
  const atDefaults = summary({ score: -0.5, confidence: 0.5, posts: 5 });
  assert.equal(fires(atDefaults, {}), true);
  assert.equal(fires({ ...atDefaults, posts: 4 }, { minPosts: undefined } as unknown as SentimentAlertOptions), false);
});

test("sentiment: score and confidence keep their own refusals", () => {
  assert.throws(() => sentimentAlert(MINT, summary({ score: Number.NaN })), { message: "sentiment score must be within -1..1" });
  assert.throws(() => sentimentAlert(MINT, summary({ confidence: Number.NaN })), { message: "confidence must be within 0..1" });
});

// Liquidity drops.

test("liquidity: minDropBps refuses NaN, infinities, negatives and 10001", () => {
  const observations = [
    { previousUsd: 10_000, currentUsd: 0 },
    { previousUsd: 10_000, currentUsd: 10_000 },
    { previousUsd: 10_000, currentUsd: 12_000 },
  ];
  for (const value of [...NEVER_VALID, 10_001, 10_000.000001]) {
    const minDropBps = value as number;
    for (const observation of observations) {
      const expected = refusal("minDropBps", "a finite number within 0..10000");
      assert.throws(() => liquidityDrop(observation, { minDropBps }), expected, String(value));
      assert.throws(() => liquidityDropAlert(MINT, observation, { minDropBps }), expected, String(value));
    }
  }
});

test("liquidity: 10000 is accepted and only a full drain reaches it", () => {
  const full = { minDropBps: 10_000 };
  assert.deepEqual(liquidityDrop({ previousUsd: 10_000, currentUsd: 0 }, full),
    { dropBps: 10_000, triggered: true, previousUsd: 10_000, currentUsd: 0 });
  // One cent is left: the figure rounds to 10000, but the pool is not empty.
  const almost = liquidityDrop({ previousUsd: 10_000, currentUsd: 0.01 }, full);
  assert.deepEqual([almost.dropBps, almost.triggered], [10_000, false]);
});

test("liquidity: a drop of 2999.6 bps shows as 3000 but does not fire a 3000 bps rule", () => {
  const observation = { previousUsd: 10_000, currentUsd: 7_000.4 };
  for (const options of [{}, { minDropBps: 3000 }, { minDropBps: 2999.7 }]) {
    const drop = liquidityDrop(observation, options);
    assert.deepEqual([drop.dropBps, drop.triggered], [3000, false]);
    assert.equal(liquidityDropAlert(MINT, observation, options), null);
  }
  // A fractional threshold is compared as given, and it is inclusive.
  assert.equal(liquidityDrop(observation, { minDropBps: 2999.6 }).triggered, true);
  // Rounding down must not hide a drop either: 3000.4 bps passes a 3000.3 bps rule.
  const past = liquidityDrop({ previousUsd: 10_000, currentUsd: 6_999.6 }, { minDropBps: 3000.3 });
  assert.deepEqual([past.dropBps, past.triggered], [3000, true]);
});

test("liquidity: a drop of exactly the threshold in cents always fires, and one cent less never does", () => {
  // Floating point puts this exact 30% drop just under the rule, with either way to order the arithmetic.
  const exact = { previousUsd: 1000.1, currentUsd: 700.07 };
  assert.ok((exact.previousUsd - exact.currentUsd) * 10_000 < 3000 * exact.previousUsd);
  assert.deepEqual(liquidityDrop(exact), { dropBps: 3000, triggered: true, ...exact });

  // One basis point of each baseline is `unit` cents, so every threshold falls on a whole cent.
  // The largest baseline is a billion USD, where the rounding allowance must still not reach one cent.
  const wrong: string[] = [];
  let checked = 0;
  for (const unit of [1, 3, 7, 11, 101, 997, 1_009, 12_347, 1_234_567, 10_000_019]) {
    for (let minDropBps = 1; minDropBps <= 10_000; minDropBps += 7) {
      const previousCents = unit * 10_000;
      const currentCents = unit * (10_000 - minDropBps);
      const previousUsd = previousCents / 100;
      const at = liquidityDrop({ previousUsd, currentUsd: currentCents / 100 }, { minDropBps });
      const under = liquidityDrop({ previousUsd, currentUsd: (currentCents + 1) / 100 }, { minDropBps });
      if ((!at.triggered || at.dropBps !== minDropBps || under.triggered) && wrong.length < 5) {
        wrong.push(String(previousUsd) + " at " + String(minDropBps));
      }
      checked += 1;
    }
  }
  assert.deepEqual(wrong, []);
  assert.equal(checked, 14_290);
});

test("liquidity: the comparison agrees with integer arithmetic on scattered cent amounts", () => {
  // A fixed linear congruential sequence, so the run is the same every time.
  let state = 20_261_227n;
  const next = (below: number): number => {
    state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n;
    return Number((state >> 32n) % BigInt(below));
  };
  const wrong: string[] = [];
  let fired = 0;
  for (let i = 0; i < 20_000; i += 1) {
    const previousCents = 1 + next(4_000_000_000);
    const thresholdTenths = next(100_001);
    // Within three cents of the threshold, where rounding errors show.
    const edge = previousCents - Math.floor((previousCents * thresholdTenths) / 100_000);
    const currentCents = Math.max(0, edge + next(7) - 3);
    const lost = BigInt(Math.max(0, previousCents - currentCents));
    const expected = lost * 100_000n >= BigInt(thresholdTenths) * BigInt(previousCents);
    const observation = { previousUsd: previousCents / 100, currentUsd: currentCents / 100 };
    const { triggered } = liquidityDrop(observation, { minDropBps: thresholdTenths / 10 });
    if (triggered) fired += 1;
    if (triggered !== expected && wrong.length < 5) wrong.push([previousCents, currentCents, thresholdTenths].join(" "));
  }
  assert.deepEqual(wrong, []);
  // Both answers occur often, so a constant answer could not pass.
  assert.ok(fired > 5_000 && fired < 15_000, String(fired));
});

test("liquidity: huge and tiny figures neither overflow nor vanish", () => {
  const huge = Number.MAX_VALUE;
  const tiny = Number.MIN_VALUE;
  assert.equal(liquidityDrop({ previousUsd: huge, currentUsd: huge * 0.99 }).triggered, false);
  assert.equal(liquidityDrop({ previousUsd: huge, currentUsd: huge * 0.5 }).triggered, true);
  assert.equal(liquidityDrop({ previousUsd: tiny, currentUsd: 0 }, { minDropBps: 10_000 }).triggered, true);
});

test("liquidity: the watchlist reports a bad threshold as a failed read", async () => {
  const watch = new LiquidityWatch({ minDropBps: Number.NaN });
  await watch.poll([MINT], async () => 10_000, 1);
  const drained = await watch.poll([MINT], async () => 0, 2);
  assert.deepEqual(drained, { alerts: [], observed: 0, readings: [], failed: [MINT] });
  // The baseline survives, so a corrected threshold still sees the drain.
  assert.deepEqual(watch.entry(MINT), { usd: 10_000, observedAt: 1, peakUsd: 10_000 });
  const corrected = LiquidityWatch.fromJSON(watch.toJSON(), { minDropBps: 3000 }).watch;
  assert.equal(corrected.observe(MINT, 0, 3)?.dropBps, 10_000);
});

test("liquidity: pairs with negative liquidity are ignored in any position", () => {
  const pair = (usd: number) => ({ liquidity: { usd } });
  assert.equal(deepestLiquidityUsd([pair(-1), pair(5), pair(-9)]), 5);
  assert.equal(deepestLiquidityUsd([pair(5), pair(-1)]), 5);
  // A measured zero is a depth. A negative figure is not, so it leaves the depth unknown.
  assert.equal(deepestLiquidityUsd([pair(-1), pair(0)]), 0);
  assert.equal(deepestLiquidityUsd([pair(-1), pair(-Number.MIN_VALUE), pair(-Infinity)]), null);
});

// Message text.

test("messages: the English and Swedish texts are unchanged", () => {
  const english = "synthetic-mint-a sentiment -0.70 across 8 posts by 5 authors (confidence 0.80)";
  assert.equal(sentimentAlert(MINT, summary())?.message, english);
  assert.equal(sentimentAlert(MINT, summary(), { locale: "en" })?.message, english);
  assert.equal(sentimentAlert(MINT, summary(), { locale: "sv" })?.message,
    "synthetic-mint-a sentiment −0,70 över 8 inlägg av 5 författare (tillförlitlighet 0,80)");

  const observation = { previousUsd: 12_345.6, currentUsd: 7_890.4 };
  assert.equal(liquidityDropAlert(MINT, observation)?.message,
    "synthetic-mint-a liquidity fell 36.1% (from 12346 to 7890 USD)");
  assert.equal(liquidityDropAlert(MINT, observation, { locale: "sv" })?.message,
    "synthetic-mint-a likviditet föll 36,1 % (från 12346 till 7890 USD)");
});
