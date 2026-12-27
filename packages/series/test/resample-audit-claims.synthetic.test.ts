/**
 * How summarizeOhlcvResampleAudit reports source bars that several buckets count.
 *
 * A bucket claims each source bar whose start lies inside its `[startMs, endMs)`. The rule under
 * test: each source bar gives at most one finding, and a bar claimed k times says `actual: k`.
 * Without it, the findings of a hostile result grow as buckets times bars.
 *
 * Expected counts are slot arithmetic or brute force, never taken from the audit. Every bar is
 * synthetic. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { summarizeOhlcvResampleAudit, type OhlcvResampleAudit, type ResampleAuditFinding } from "../src/resample-audit.js";
import { resampleOhlcv, type OhlcvBar, type ResampleOptions, type ResampleResult, type ResampledBar, type ResampledBucket } from "../src/resample.js";

type Resampled = Extract<ResampleResult, { status: "resampled" }>;

const MINUTE = 60_000;
const FIVE = 5 * MINUTE;
const DAY = 1_440 * MINUTE;
const T0 = Date.UTC(2026, 11, 24);
const OPTIONS: ResampleOptions = { baseIntervalMs: MINUTE, targetIntervalMs: FIVE };

/** A bar at `minute` after T0. Its range is wide, so a few one-unit tampers keep low below high. */
function bar(minute: number): OhlcvBar {
  const base = 1_000n + BigInt((minute * 7) % 40);
  return { startMs: T0 + minute * MINUTE, open: base, high: base + 9n, low: base - 9n, close: base + 1n, volume: 2n ** 60n + BigInt(minute) };
}

function bars(count: number): OhlcvBar[] {
  return Array.from({ length: count }, (_, minute) => bar(minute));
}

function roll(source: readonly OhlcvBar[], options: ResampleOptions = OPTIONS): Resampled {
  const result = resampleOhlcv(source, options);
  assert.equal(result.status, "resampled");
  return structuredClone(result as Resampled);
}

function gap(fromMinute: number, toMinute: number): ResampledBucket {
  return { kind: "gap", startMs: T0 + fromMinute * MINUTE, endMs: T0 + toMinute * MINUTE, partial: false };
}

function counted(position: number, actual: number): ResampleAuditFinding {
  return { code: "source-double-counted", subject: "source", position, expected: 1, actual };
}

function sourceFindings(audit: OhlcvResampleAudit): ResampleAuditFinding[] {
  return audit.findings.filter((finding) => finding.subject === "source");
}

/** Brute force: how many buckets hold the bar's start. */
function claimCount(source: OhlcvBar, buckets: readonly ResampledBucket[]): number {
  return buckets.filter((bucket) => bucket.startMs <= source.startMs && source.startMs < bucket.endMs).length;
}

/** The source findings a result must give: in source time, one per bar not claimed exactly once. */
function expectedSourceFindings(source: readonly OhlcvBar[], buckets: readonly ResampledBucket[]): ResampleAuditFinding[] {
  return source
    .map((item, position) => ({ item, position, claims: claimCount(item, buckets) }))
    .sort((a, b) => a.item.startMs - b.item.startMs)
    .filter(({ claims }) => claims !== 1)
    .map(({ item, position, claims }) => (claims === 0
      ? { code: "source-unbucketed", subject: "source", position, expected: item.startMs, actual: null }
      : counted(position, claims)));
}

function lcg(seed: number): (below: number) => number {
  let x = seed >>> 0;
  return (below) => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((x / 2 ** 32) * below);
  };
}

test("a bar claimed by k buckets gives exactly one finding with actual k", () => {
  // Minutes 0..14 in descending input order, so input positions run against the source time.
  const source = bars(15).reverse();
  for (const k of [2, 3, 50]) {
    for (let target = 0; target < 3; target += 1) {
      const result = roll(source);
      const repeated = result.buckets[target]!;
      for (let extra = 1; extra < k; extra += 1) result.buckets.push(structuredClone(repeated));
      const audit = summarizeOhlcvResampleAudit(source, result);
      const label = "k " + k + " bucket " + target;
      // The bucket's five minutes in source time, as positions in the reversed input.
      const minutes = [0, 1, 2, 3, 4].map((offset) => target * 5 + offset);
      assert.deepEqual(audit.findings, [
        { code: "bucket-count-mismatch", subject: "result", position: null, expected: 3, actual: 2 + k },
        ...minutes.map((minute) => counted(14 - minute, k)),
      ], label);
      assert.equal(audit.volumeConserved, false, label);
      assert.equal(audit.envelopeConserved, true, label);
      assert.equal(audit.exact, false, label);
    }
  }
});

test("claims are counted per bar when bucket shapes differ", () => {
  const source = bars(5);
  for (const k of [2, 3, 50]) {
    const result = roll(source);
    // Every extra gap covers minute 2. Even ones also take minute 1; every third one takes minute 3 too.
    let one = 1;
    let three = 1;
    for (let extra = 1; extra < k; extra += 1) {
      const takesOne = extra % 2 === 0;
      const takesThree = extra % 3 === 0;
      one += Number(takesOne);
      three += Number(takesThree);
      result.buckets.push(gap(takesOne ? 1 : 2, takesThree ? 4 : 3));
    }
    const expected = [[1, one], [2, k], [3, three]].filter(([, claims]) => claims! > 1).map(([minute, claims]) => counted(minute!, claims!));
    assert.deepEqual(sourceFindings(summarizeOhlcvResampleAudit(source, result)), expected, "k " + k);
  }
});

test("unclaimed and over-claimed bars share one list in source time", () => {
  // Input order 3, 0, 2, 1, 4 separates input positions from source time.
  const source = [3, 0, 2, 1, 4].map(bar);
  const result = roll(source);
  // Claims per minute 0..4: none, three, one, two, none.
  result.buckets = [gap(1, 2), gap(1, 4), gap(3, 4), gap(1, 2)];
  const audit = summarizeOhlcvResampleAudit(source, result);
  assert.deepEqual(sourceFindings(audit), [
    { code: "source-unbucketed", subject: "source", position: 1, expected: T0, actual: null },
    counted(3, 3),
    counted(0, 2),
    { code: "source-unbucketed", subject: "source", position: 4, expected: T0 + 4 * MINUTE, actual: null },
  ]);
  // Source findings close the list, after every result and bucket finding.
  const order = audit.findings.map((finding) => ["result", "bucket", "source"].indexOf(finding.subject));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.includes(1), "the overlap must also give bucket findings");
});

test("empty, inverted and distant buckets claim nothing", () => {
  const source = bars(5);
  const result = roll(source);
  result.buckets.push(gap(2, 2), gap(4, 1), gap(5, 10), gap(-5, 0));
  assert.deepEqual(summarizeOhlcvResampleAudit(source, result).findings, [
    { code: "bucket-count-mismatch", subject: "result", position: null, expected: 1, actual: 5 },
  ]);
});

/** Damage `result` in place with one random edit. Every edit keeps the shape the audit accepts. */
function damage(result: Resampled, below: (limit: number) => number): void {
  const { buckets } = result;
  const position = below(buckets.length);
  const bucket = buckets[position];
  if (bucket === undefined) return;
  const unit = below(2) === 0 ? 1n : -1n;
  const edit = below(9);
  if (edit === 0) buckets.splice(below(buckets.length + 1), 0, structuredClone(bucket));
  else if (edit === 1) buckets.splice(position, 1);
  else if (edit === 2) bucket.endMs += (below(9) - 4) * MINUTE;
  else if (edit === 3) bucket.startMs += (below(9) - 4) * MINUTE;
  else if (edit === 4) buckets[position] = { kind: "gap", startMs: bucket.startMs, endMs: bucket.endMs, partial: bucket.partial };
  else if (edit === 5) bucket.partial = !bucket.partial;
  else if (bucket.kind === "bar") {
    if (edit === 6) bucket.volume += unit;
    else if (edit === 7) bucket.high += unit;
    else bucket.low += unit;
  }
}

/** The three verdicts from their definitions, by brute force over buckets and bars. */
function expectedVerdicts(source: readonly OhlcvBar[], result: Resampled, honest: Resampled): [volume: boolean, envelope: boolean, exact: boolean] {
  const claims = source.map((item) => claimCount(item, result.buckets));
  let volume = claims.every((count) => count === 1);
  let envelope = claims.every((count) => count >= 1);
  for (const bucket of result.buckets) {
    const held = source.filter((item) => claimCount(item, [bucket]) === 1);
    if (bucket.kind === "gap") {
      if (held.length > 0) volume = envelope = false;
      continue;
    }
    if (bucket.volume !== held.reduce((sum, item) => sum + item.volume, 0n)) volume = false;
    if (held.length === 0 || held.some((item) => item.high > bucket.high || item.low < bucket.low)) envelope = false;
  }
  return [volume, envelope, isDeepStrictEqual(result, honest)];
}

test("seeded damage keeps the three verdicts and repeats no source bar", () => {
  const below = lcg(5_304);
  const kept = { volume: 0, envelope: 0, exact: 0 };
  let deepest = 0;
  for (let round = 0; round < 2_000; round += 1) {
    // Twenty minutes, about a quarter of them quiet, in a rotated input order.
    const present = bars(20).filter(() => below(4) > 0);
    const turn = below(present.length + 1);
    const source = [...present.slice(turn), ...present.slice(0, turn)];
    const honest = roll(source, { ...OPTIONS, window: { startMs: T0, endMs: T0 + 20 * MINUTE } });
    const result = structuredClone(honest);
    for (let edits = below(5); edits > 0; edits -= 1) damage(result, below);

    const audit = summarizeOhlcvResampleAudit(source, result);
    const label = "round " + round;
    const verdicts = [audit.volumeConserved, audit.envelopeConserved, audit.exact];
    assert.deepEqual(verdicts, expectedVerdicts(source, result, honest), label);
    assert.deepEqual(sourceFindings(audit), expectedSourceFindings(source, result.buckets), label);
    kept.volume += Number(audit.volumeConserved);
    kept.envelope += Number(audit.envelopeConserved);
    kept.exact += Number(audit.exact);
    deepest = Math.max(deepest, ...source.map((item) => claimCount(item, result.buckets)));
  }
  // Pinned from the audit before this rule, when it still reported every extra claim on its own.
  assert.deepEqual(kept, { volume: 624, envelope: 809, exact: 397 });
  assert.ok(deepest >= 3, "the seeds must reach bars claimed more than twice");
});

test("500 overlapping day buckets over 1440 bars give one finding for each bar", () => {
  const source = bars(1_440);
  const honest = roll(source, { baseIntervalMs: MINUTE, targetIntervalMs: DAY });
  assert.equal(honest.buckets.length, 1);
  const whole = honest.buckets[0] as ResampledBar;

  const same = summarizeOhlcvResampleAudit(source, { ...honest, buckets: Array.from({ length: 500 }, () => ({ ...whole })) });
  // One bucket-count finding, then each bar once. Lengths first: a diff of a flood is unreadable.
  assert.equal(same.findings.length, 1 + 1_440);
  assert.deepEqual(same.findings.slice(1), source.map((_, minute) => counted(minute, 500)));
  assert.equal(same.volumeDelta, 499n * same.sourceVolume);

  // A staircase: bucket i starts at minute i, so minute m lies in min(m + 1, 500) buckets.
  const stairs = Array.from({ length: 500 }, (_, step) => ({ ...whole, startMs: T0 + step * MINUTE }));
  const stepped = sourceFindings(summarizeOhlcvResampleAudit(source, { ...honest, buckets: stairs }));
  assert.equal(stepped.length, 1_439);
  assert.deepEqual(stepped, source.slice(1).map((_, at) => counted(at + 1, Math.min(at + 2, 500))));
});
