import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAlert, emptyAlertState, evaluateAlert, firstTouchKey, type AlertState } from "../src/alerts.js";
import { createConcentrationAlerts, type ConcentrationObservation, type ConcentrationRule } from "../src/concentration-alert.js";
import {
  summarizeConcentrationDigest,
  type ConcentrationDigestInput,
  type ConcentrationDigestReading,
  type ConcentrationDigestSummary,
} from "../src/concentration-digest.js";
import { BoundedSeenSet } from "../src/seen-set.js";

// Synthetic fixtures only: made-up mints, no network, no files, no clock.
const A = "MintAlphaSynthetic111111111111111111111111";
const B = "MintBravoSynthetic222222222222222222222222";
const C = "MintCharlieSynthetic3333333333333333333333";
const SUPPLY = 1_000_000n;

const rule = (id: string, mint: string, over: Partial<ConcentrationRule> = {}): ConcentrationRule => ({
  id, source: { kind: "token", mint }, channels: ["app"], topN: 10, thresholdBps: 2_000, ...over,
});

const obs = (mint: string, at: number, topAmount: bigint | null, over: Partial<ConcentrationObservation> = {}): ConcentrationObservation => ({
  mint, at, topN: 10, topAmount, supply: SUPPLY, source: "synthetic-fixture", identity: "owner", ...over,
});

/** Run the real alerter over the observations; the default key is unique per mint and time. */
function run(rules: ConcentrationRule[], observations: ConcentrationObservation[], keys?: string[]): ConcentrationDigestReading[] {
  const alerts = createConcentrationAlerts({ rules });
  return observations.map((observation, i) => ({
    observation, outcome: alerts.observe(observation, keys?.[i] ?? observation.mint + "@" + String(observation.at)),
  }));
}

function digest(rules: ConcentrationRule[], readings: ConcentrationDigestReading[], state: AlertState = emptyAlertState()): ConcentrationDigestSummary {
  return summarizeConcentrationDigest({ rules, readings, state });
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Every interleaving of two streams that keeps each stream's own order. */
function interleavings<T>(left: T[], right: T[]): T[][] {
  if (left.length === 0 || right.length === 0) return [[...left, ...right]];
  return [
    ...interleavings(left.slice(1), right).map(rest => [left[0]!, ...rest]),
    ...interleavings(left, right.slice(1)).map(rest => [right[0]!, ...rest]),
  ];
}

const abRules = [rule("a", A), rule("b", B)];
const abReadings = (): ConcentrationDigestReading[] => run(abRules, [
  obs(B, 100, 100_000n), obs(A, 101, 199_999n), obs(B, 200, 654_321n), obs(A, 201, 200_000n),
]);

test("a multi-mint window becomes one exact summary sorted by mint", () => {
  assert.deepEqual(digest(abRules, abReadings()), {
    evaluatedMints: 2, unevaluatedMints: 0, newlyTriggered: 2, deduplicated: 0, fellBelow: 0,
    duplicateObservations: 0, unknownObservations: 0,
    highest: { mint: B, shareBps: 6_543, topN: 10, observedAt: 200, source: "synthetic-fixture" },
    entries: [
      {
        mint: A, evaluated: true, newlyTriggered: 1, deduplicated: 0, fellBelow: 0, unknownObservations: 0,
        highest: { mint: A, shareBps: 2_000, topN: 10, observedAt: 201, source: "synthetic-fixture" },
        latest: { mint: A, shareBps: 2_000, topN: 10, observedAt: 201, source: "synthetic-fixture" },
        alerts: [{ ruleId: "a", status: "new", at: 201, topN: 10, shareBps: 2_000, thresholdBps: 2_000 }],
      },
      {
        mint: B, evaluated: true, newlyTriggered: 1, deduplicated: 0, fellBelow: 0, unknownObservations: 0,
        highest: { mint: B, shareBps: 6_543, topN: 10, observedAt: 200, source: "synthetic-fixture" },
        latest: { mint: B, shareBps: 6_543, topN: 10, observedAt: 200, source: "synthetic-fixture" },
        alerts: [{ ruleId: "b", status: "new", at: 200, topN: 10, shareBps: 6_543, thresholdBps: 2_000 }],
      },
    ],
    state: { seen: { ["a:" + A]: true, ["b:" + B]: true }, lastFiredAt: { a: 201, b: 200 } },
    evictedMarkers: 0,
  });
});

test("the returned state deduplicates a later digest and survives JSON", () => {
  const rules = [rule("a", A), rule("b", B)];
  const alerts = createConcentrationAlerts({ rules });
  const read = (observation: ConcentrationObservation): ConcentrationDigestReading =>
    ({ observation, outcome: alerts.observe(observation, observation.mint + String(observation.at)) });
  const first = digest(rules, [read(obs(A, 1, 0n)), read(obs(B, 2, 0n)), read(obs(A, 3, 300_000n))]);
  assert.deepEqual([first.newlyTriggered, first.deduplicated], [1, 0]);

  const later = [read(obs(A, 4, 100_000n)), read(obs(A, 5, 400_000n)), read(obs(B, 6, 250_000n))];
  const second = digest(rules, later, JSON.parse(JSON.stringify(first.state)) as AlertState);
  assert.deepEqual([second.newlyTriggered, second.deduplicated, second.fellBelow], [1, 1, 1]);
  assert.deepEqual(second.entries.map(entry => entry.alerts.map(alert => alert.status)), [["fell-below", "deduplicated"], ["new"]]);
  // A repeat does not move the time the reader was last told something new.
  assert.deepEqual(second.state.lastFiredAt, { a: 3, b: 6 });
  // The same window against an empty state proves the state made the difference.
  assert.deepEqual([digest(rules, later).newlyTriggered, digest(rules, later).deduplicated], [2, 0]);
});

test("markers are the engine's own first-touch keys", () => {
  const watched = rule("a", A, { firstTouchOnly: true });
  const event = { mint: A, quoteSize: 0n, at: 50 };
  const fromEngine = evaluateAlert(watched, event, emptyAlertState()).state;
  const readings = run([watched], [obs(A, 100, 0n), obs(A, 200, 500_000n)]);
  const repeat = digest([watched], readings, fromEngine);
  assert.deepEqual([repeat.newlyTriggered, repeat.deduplicated], [0, 1]);

  const { seen } = digest([watched], readings).state;
  assert.deepEqual(Object.keys(seen), [firstTouchKey(watched, event)]);
  assert.equal(checkAlert(watched, event, undefined, key => seen[key] === true).reason, "already alerted on this token");
});

test("within one window only the first rise is new, for rules without firstTouchOnly too", () => {
  const rules = [rule("a", A)];
  const summary = digest(rules, run(rules, [obs(A, 1, 0n), obs(A, 2, 300_000n), obs(A, 3, 0n), obs(A, 4, 250_000n)]));
  assert.deepEqual(summary.entries[0]!.alerts.map(({ status, at, shareBps }) => [status, at, shareBps]),
    [["new", 2, 3_000], ["fell-below", 3, 0], ["deduplicated", 4, 2_500]]);
  assert.deepEqual([summary.newlyTriggered, summary.deduplicated, summary.fellBelow], [1, 1, 1]);
  assert.equal(summary.highest?.shareBps, 3_000);
  assert.equal(summary.entries[0]!.latest?.shareBps, 2_500);
});

test("a fall never uses up the marker, so the first rise after it is still new", () => {
  const rules = [rule("a", A)];
  const readings = run(rules, [obs(A, 1, 900_000n), obs(A, 2, 100_000n), obs(A, 3, 800_000n)]);
  const fallOnly = digest(rules, readings.slice(0, 2));
  assert.deepEqual([fallOnly.fellBelow, fallOnly.newlyTriggered], [1, 0]);
  assert.deepEqual(fallOnly.state, emptyAlertState());
  const rise = digest(rules, readings.slice(2), fallOnly.state);
  assert.deepEqual([rise.newlyTriggered, rise.deduplicated], [1, 0]);
});

test("one rule cannot silence another on the same mint", () => {
  const rules = [rule("low", A, { thresholdBps: 1_000 }), rule("high", A, { thresholdBps: 5_000 })];
  const readings = run(rules, [obs(A, 1, 0n), obs(A, 2, 600_000n)]);
  const summary = digest(rules, readings, { seen: { ["low:" + A]: true }, lastFiredAt: { low: 0 } });
  assert.deepEqual(summary.entries[0]!.alerts.map(alert => [alert.ruleId, alert.status]), [["low", "deduplicated"], ["high", "new"]]);
  assert.equal(summary.evaluatedMints, 1);
});

test("the highest share includes a mint whose alert was withheld", () => {
  const rules = [rule("a", A), rule("b", B)];
  // B starts at 95% and stays there: the alerter only seeds a baseline and delivers nothing.
  const summary = digest(rules, run(rules, [obs(A, 1, 0n), obs(B, 2, 950_000n), obs(A, 3, 300_000n)]));
  assert.equal(summary.newlyTriggered, 1);
  assert.deepEqual(summary.highest, { mint: B, shareBps: 9_500, topN: 10, observedAt: 2, source: "synthetic-fixture" });
  assert.deepEqual(summary.entries[1]!.alerts, []);
});

test("equal highest shares name the first mint and its earliest reading", () => {
  const rules = [rule("a", A), rule("b", B)];
  const summary = digest(rules, run(rules, [obs(B, 1, 500_000n), obs(A, 2, 500_000n), obs(A, 3, 500_000n)]));
  assert.deepEqual([summary.highest?.mint, summary.highest?.observedAt], [A, 2]);
});

test("shares stay exact for supplies far beyond the safe integer range", () => {
  const supply = 10n ** 30n;
  const rules = [rule("a", A)];
  const summary = digest(rules, run(rules, [
    obs(A, 1, 0n, { supply }), obs(A, 2, supply / 5n - 1n, { supply }), obs(A, 3, supply / 5n, { supply }),
  ]));
  // One base unit under 20% floors to 1999 bps and is no crossing; exactly 20% is.
  assert.deepEqual(summary.entries[0]!.alerts.map(alert => [alert.at, alert.shareBps]), [[3, 2_000]]);
  assert.equal(digest(rules, run(rules, [obs(A, 2, supply / 5n - 1n, { supply })])).highest?.shareBps, 1_999);
});

test("missing amounts, zero supply and unwatched mints are listed as not evaluated at all", () => {
  const rules = [rule("a", A), rule("b", B)];
  const summary = digest(rules, run(rules, [
    obs(A, 1, null), obs(A, 2, 1n, { supply: null }), obs(B, 3, 0n, { supply: 0n }), obs(C, 4, 999_999n), obs(A, 5, 999_999n, { topN: 5 }),
  ]));
  assert.deepEqual([summary.evaluatedMints, summary.unevaluatedMints, summary.unknownObservations], [0, 3, 3]);
  assert.equal(summary.highest, null);
  assert.deepEqual(summary.entries.map(({ mint, evaluated, highest, latest, unknownObservations }) => [mint, evaluated, highest, latest, unknownObservations]),
    [[A, false, null, null, 2], [B, false, null, null, 1], [C, false, null, null, 0]]);
  assert.deepEqual(summary.state, emptyAlertState());
});

test("a known zero share is evaluated, unlike a missing one", () => {
  const rules = [rule("a", A)];
  const summary = digest(rules, run(rules, [obs(A, 1, null), obs(A, 2, 0n)]));
  assert.deepEqual([summary.evaluatedMints, summary.unknownObservations, summary.highest?.shareBps], [1, 1, 0]);
});

test("replays are counted once and cannot inflate any alert count", () => {
  const rules = [rule("a", A), rule("b", B)];
  const readings = run(rules, [obs(A, 1, 0n), obs(A, 2, 300_000n), obs(A, 2, 300_000n), obs(A, 3, 0n)], ["k1", "k2", "k2", "k3"]);
  assert.equal(readings[2]!.outcome.duplicate, true);
  // The host also hands over the same fall twice, unseen by the alerter.
  const summary = digest(rules, [...readings, readings[3]!]);
  assert.deepEqual([summary.newlyTriggered, summary.deduplicated, summary.fellBelow, summary.duplicateObservations], [1, 0, 1, 2]);

  // One key shared by two mints: the alerter skipped the second mint; the digest shows that gap.
  const shared = digest(rules, run(rules, [obs(A, 1, 0n), obs(B, 1, 990_000n)], ["slot-1", "slot-1"]));
  assert.deepEqual([shared.evaluatedMints, shared.unevaluatedMints, shared.duplicateObservations], [1, 1, 1]);
  assert.deepEqual([shared.entries[1]!.mint, shared.entries[1]!.highest], [B, null]);
});

test("a reused key is a replay only for the same mint", () => {
  const rules = [rule("a", A), rule("b", B)];
  // With a memory of one key the alerter forgets "k" and really evaluates it again for the other mint.
  const alerts = createConcentrationAlerts({ rules }, new BoundedSeenSet(1));
  const readings = [[obs(A, 1, 0n), "k"], [obs(A, 2, 0n), "x"], [obs(B, 3, 700_000n), "k"]] as const;
  const summary = digest(rules, readings.map(([observation, key]) => ({ observation, outcome: alerts.observe(observation, key) })));
  assert.deepEqual([summary.evaluatedMints, summary.duplicateObservations, summary.highest?.mint], [2, 0, B]);
});

test("every interleaving of the mints gives the same summary", () => {
  const rules = [rule("a", A), rule("b", B)];
  const left = [obs(A, 10, 0n), obs(A, 20, 300_000n), obs(A, 30, 0n)];
  const right = [obs(B, 10, 700_000n), obs(B, 20, 0n), obs(B, 30, 800_000n)];
  const orders = interleavings(left, right);
  assert.equal(orders.length, 20);
  const expected = digest(rules, run(rules, orders[0]!));
  assert.deepEqual([expected.newlyTriggered, expected.fellBelow], [2, 2]);
  for (const order of orders) assert.deepEqual(digest(rules, run(rules, order)), expected);
  // Rows handed over in reverse are put back in time order before the first touch is decided.
  assert.deepEqual(digest(rules, run(rules, orders[0]!).reverse()), expected);
});

test("frozen inputs are accepted and stay byte for byte the same", () => {
  const input: ConcentrationDigestInput = { rules: abRules, readings: abReadings(), state: { seen: { ["a:" + A]: true }, lastFiredAt: { a: 7 } } };
  const show = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? String(item) + "n" : item);
  const before = show(input);
  const summary = summarizeConcentrationDigest(deepFreeze(input));
  assert.equal(show(input), before);
  assert.deepEqual([summary.newlyTriggered, summary.deduplicated], [1, 1]);
  // The result shares no object with the input or within itself.
  summary.state.seen["x"] = true;
  summary.highest!.shareBps = -1;
  summary.entries[1]!.latest!.shareBps = -2;
  assert.equal(summary.entries[1]!.highest!.shareBps, 6_543);
  assert.equal(show(input), before);
});

test("invalid thresholds and capacities are refused", () => {
  const readings = abReadings();
  for (const thresholdBps of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 0, 10_001, 2_000.5]) {
    assert.throws(() => digest([rule("a", A, { thresholdBps }), rule("b", B)], readings), /thresholdBps must be an integer/u, String(thresholdBps));
    assert.throws(() => digest([rule("a", A, { thresholdBps })], []), RangeError, "refused even with nothing to read");
  }
  for (const firstTouchCapacity of [Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY]) {
    assert.throws(() => summarizeConcentrationDigest({ rules: abRules, readings, state: emptyAlertState(), firstTouchCapacity }), /capacity/u);
  }
  assert.throws(() => digest([rule("a", A), rule("a", B)], []), /duplicate alert rule id/u);
});

test("negative and non-finite times are refused wherever they enter", () => {
  for (const at of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const readings = abReadings();
    readings[3] = { ...readings[3]!, observation: obs(A, at, 200_000n) };
    const state = emptyAlertState();
    assert.throws(() => digest(abRules, readings, state), /observation time must be finite and nonnegative/u, String(at));
    assert.deepEqual(state, emptyAlertState());
    assert.throws(() => digest(abRules, [], { seen: {}, lastFiredAt: { a: at } }), /last fire times/u, String(at));
  }
});

test("malformed state and containers are refused", () => {
  const bad: unknown[] = [undefined, null, [], { seen: {} }, { seen: [], lastFiredAt: {} }, { seen: null, lastFiredAt: {} }];
  for (const state of bad) assert.throws(() => summarizeConcentrationDigest({ rules: [], readings: [], state: state as AlertState }), /digest state must hold/u);
  assert.throws(() => digest([], [], { seen: { ["a:" + A]: false as unknown as true }, lastFiredAt: {} }), /markers must be true/u);
  assert.throws(() => summarizeConcentrationDigest(null as unknown as ConcentrationDigestInput), /rules and readings lists/u);
  assert.throws(() => digest([], [null as unknown as ConcentrationDigestReading]), /observation and its outcome/u);
});

test("an outcome that does not belong to its observation or rules is refused", () => {
  const readings = abReadings();
  const [seedB, , riseB] = readings as [ConcentrationDigestReading, ConcentrationDigestReading, ConcentrationDigestReading];
  const alert = riseB.outcome.deliveries[0]!;
  const swap = (observation: ConcentrationObservation, outcome = riseB.outcome) => () => digest(abRules, [{ observation, outcome }]);
  const withEvidence = (over: Partial<typeof alert.evidence>) =>
    swap(riseB.observation, { ...riseB.outcome, deliveries: [{ ...alert, evidence: { ...alert.evidence, ...over } }] });

  assert.equal(digest(abRules, [riseB]).newlyTriggered, 1, "the untouched pair is accepted");
  assert.throws(swap(obs(B, 200, 654_421n)), /disagrees/u, "another share");
  assert.throws(swap(obs(B, 199, 654_321n)), /disagrees/u, "another time");
  assert.throws(swap(obs(A, 200, 654_321n)), /could read/u, "another mint");
  assert.throws(swap(obs(B, 200, null)), /could read/u, "a missing amount cannot have fired");
  assert.throws(withEvidence({ direction: "below" }), /disagrees/u);
  assert.throws(withEvidence({ thresholdBps: 2_001 }), /disagrees/u);
  assert.throws(withEvidence({ topN: 9 }), /disagrees/u);
  assert.throws(swap(riseB.observation, { ...riseB.outcome, suppressed: [] }), /account for every rule/u, "a dropped suppression");
  assert.throws(swap(riseB.observation, { ...riseB.outcome, suppressed: [{ ruleId: "b", reason: "no crossing" }] }), /one rule twice/u);
  assert.throws(() => digest([rule("a", A)], [seedB]), /not given/u, "rules of another alerter");
  assert.throws(swap(riseB.observation, { ...riseB.outcome, duplicate: true }), /duplicate outcome cannot carry/u);
  assert.throws(swap(riseB.observation, { ...riseB.outcome, key: "" }), /key must be nonempty/u);
});

test("hostile rule ids and mints stay ordinary keys and colon mints are refused", () => {
  const rules = [rule("__proto__", "constructor"), rule("toString", "__proto__")];
  const readings = run(rules, [obs("constructor", 1, 0n), obs("__proto__", 1, 0n), obs("constructor", 2, 300_000n), obs("__proto__", 2, 400_000n)]);
  const first = digest(rules, readings);
  assert.deepEqual(first.entries.map(entry => [entry.mint, entry.newlyTriggered]), [["__proto__", 1], ["constructor", 1]]);
  assert.deepEqual(Object.entries(first.state.lastFiredAt), [["__proto__", 2], ["toString", 2]]);
  assert.equal(digest(rules, readings, first.state).deduplicated, 2);

  // Rule "x" on mint "y:z" and rule "x:y" on mint "z" would share the marker "x:y:z".
  const colon = [rule("x", "y:z")];
  assert.throws(() => digest(colon, run(colon, [obs("y:z", 1, 0n)])), /cannot contain a colon/u);
});

test("the oldest markers are forgotten at the capacity and the count is reported", () => {
  const readings = abReadings();
  const state: AlertState = { seen: { ["old:" + C]: true, ["b:" + B]: true }, lastFiredAt: {} };
  const summary = summarizeConcentrationDigest({ rules: abRules, readings, state, firstTouchCapacity: 2 });
  // Every incoming marker still counts for this digest; trimming happens afterwards.
  assert.deepEqual([summary.newlyTriggered, summary.deduplicated, summary.evictedMarkers], [1, 1, 1]);
  assert.deepEqual(Object.keys(summary.state.seen), ["b:" + B, "a:" + A]);
});

test("an empty window keeps the earlier state", () => {
  const state: AlertState = { seen: { ["a:" + A]: true }, lastFiredAt: { a: 5 } };
  assert.deepEqual(digest(abRules, [], state), {
    evaluatedMints: 0, unevaluatedMints: 0, newlyTriggered: 0, deduplicated: 0, fellBelow: 0,
    duplicateObservations: 0, unknownObservations: 0, highest: null, entries: [], state, evictedMarkers: 0,
  });
});
