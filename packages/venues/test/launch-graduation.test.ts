import assert from "node:assert/strict";
import { test } from "node:test";
import { graduationPercent, graduationSignal, graduationState, launchProgress } from "../src/launch-graduation.js";

test("progress is measured against the fund-raising target, not a price", () => {
  const progress = launchProgress({ realQuote: 1_968_421n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(progress.progressBps, 0);
  assert.equal(progress.progressPpm, 23);
  assert.equal(progress.eligible, false);
  assert.equal(graduationState(progress), "open");
});

test("the imminent band and eligibility are distinct states", () => {
  const near = launchProgress({ realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(near.eligible, false);
  assert.equal(graduationState(near), "imminent");
  const over = launchProgress({ realQuote: 90_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(over.eligible, true);
  assert.equal(over.progressBps, 10_000);
  assert.equal(graduationState(over), "eligible");
});

test("a zero target is refused rather than dividing by zero", () => {
  assert.throws(() => launchProgress({ realQuote: 1n, totalQuoteFundRaising: 0n }), /target is zero/);
});

test("alerts fire on transitions, not on every poll", () => {
  const near = launchProgress({ realQuote: 84_500_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const first = graduationSignal(null, "imminent", near);
  assert.equal(first.fire, true);
  assert.equal(first.text, "funding 99.411% (994117 ppm) - 84500000000 of 85000000000 lamports");
  assert.equal(graduationSignal("imminent", "imminent", near).fire, false);
  const done = launchProgress({ realQuote: 85_000_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  const escalated = graduationSignal("imminent", "eligible", done);
  assert.equal(escalated.fire, true);
  assert.equal(escalated.reason.includes("eligible for migration, not migrated"), true);
  assert.equal(graduationSignal("eligible", "eligible", done).fire, false);
  assert.equal(graduationSignal("eligible", "imminent", near).fire, false);
});

test("an open pool fires nothing, first sight or not", () => {
  const open = launchProgress({ realQuote: 1_000_000n, totalQuoteFundRaising: 85_000_000_000n });
  assert.equal(graduationSignal(null, "open", open).fire, false);
  assert.equal(graduationSignal("open", "open", open).fire, false);
});

test("graduation observation text localizes exact raw lamports and distinguishes eligibility", () => {
  const progress = launchProgress({ realQuote: 9007199254740993123456789n, totalQuoteFundRaising: 9007199254740993123456789n });
  const english = graduationSignal("imminent", "eligible", progress);
  const swedish = graduationSignal("imminent", "eligible", progress, "sv");
  assert.equal(english.text, "funding 100.000% (1000000 ppm) - 9007199254740993123456789 of 9007199254740993123456789 lamports");
  assert.equal(swedish.text, "finansiering 100,000 % (1000000 ppm) - 9007199254740993123456789 av 9007199254740993123456789 lamports");
  assert.equal(swedish.reason, "finansieringsmålet uppnått; berättigad till migrering, inte migrerad");
  assert.deepEqual({ ...swedish, text: english.text, reason: english.reason }, english);
  assert.equal(graduationSignal("eligible", "eligible", progress, "sv").fire, false);
});

test("one unit below the target reads 99.999% in English and Swedish, never 100.000%", () => {
  for (const target of [1_000_000n, 85_000_000_000n, 9007199254740993123456789n]) {
    const progress = launchProgress({ realQuote: target - 1n, totalQuoteFundRaising: target });
    assert.deepEqual([progress.progressPpm, progress.progressBps, progress.eligible], [999_999, 9_999, false]);
    const state = graduationState(progress);
    assert.equal(state, "imminent");
    assert.equal(graduationSignal(null, state, progress).text, `funding 99.999% (999999 ppm) - ${target - 1n} of ${target} lamports`);
    assert.equal(graduationSignal(null, state, progress, "sv").text, `finansiering 99,999 % (999999 ppm) - ${target - 1n} av ${target} lamports`);
  }
});

test("the exact target and an overshoot read 100.000% and are eligible", () => {
  const target = 85_000_000_000n;
  for (const realQuote of [target, target + 1n, target * 3n]) {
    const progress = launchProgress({ realQuote, totalQuoteFundRaising: target });
    assert.deepEqual([progress.progressPpm, progress.progressBps, progress.eligible], [1_000_000, 10_000, true]);
    const state = graduationState(progress);
    assert.equal(state, "eligible");
    assert.equal(graduationSignal("imminent", state, progress).text, `funding 100.000% (1000000 ppm) - ${realQuote} of ${target} lamports`);
    assert.equal(graduationSignal("imminent", state, progress, "sv").text, `finansiering 100,000 % (1000000 ppm) - ${realQuote} av ${target} lamports`);
  }
});

test("the percentage is cut to three decimals for every ppm value", () => {
  assert.equal(graduationPercent(994_117), "99.411");
  assert.equal(graduationPercent(994_117, "sv"), "99,411");
  // The expected text comes from the digits of the whole number, with no division: 994117 is 99, 411 and a cut 7.
  const cut = (ppm: number, separator: string) => {
    const digits = String(ppm).padStart(5, "0");
    return digits.slice(0, -4) + separator + digits.slice(-4, -1);
  };
  const wrong: number[] = [];
  for (let ppm = 0; ppm <= 1_000_000; ppm += 1) {
    if (graduationPercent(ppm) !== cut(ppm, ".")) wrong.push(ppm);
    // Each Swedish call builds a formatter, so Swedish covers both ends and a sample in between.
    if ((ppm < 100 || ppm % 997 === 0 || ppm > 999_900) && graduationPercent(ppm, "sv") !== cut(ppm, ",")) wrong.push(ppm);
  }
  assert.deepEqual(wrong, []);
});

test("a ppm value that launchProgress cannot produce is refused, not printed", () => {
  for (const ppm of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5, 999_999.9, 1_000_001]) {
    assert.throws(() => graduationPercent(ppm), RangeError, String(ppm));
    assert.throws(() => graduationPercent(ppm, "sv"), RangeError, String(ppm));
  }
});
