/**
 * Event-time bounds and per-rule delivery isolation (synthetic, offline).
 *
 * Every rule, event and channel below is a synthetic fixture; no network, file or clock is touched.
 * Two failures are covered. A time in the wrong unit used to fire: in milliseconds it became the
 * rule's last fire time and kept a throttled rule silent for over 50,000 years, and in microseconds
 * it could not be rendered, so handle() rejected with every rule's state already spent. A delivery
 * that threw also used to stop the loop, and the rules after it told nobody.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAlert, emptyAlertState, evaluateAlert, type AlertEvent, type AlertRule } from "../src/alerts.js";
import { deliver, stdoutChannel, type AlertChannel, type Delivery, type DeliveryResult } from "../src/delivery.js";
import { createEngine, type EngineOutcome } from "../src/engine.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = 1_800_000_000;
/** The last second with a four-digit year, taken from the calendar and not from the source. */
const LAST = Date.parse("9999-12-31T23:59:59Z") / 1_000;

const OUT_OF_RANGE = "event time out of range";
const NO_TIME = "event time unavailable";

function rule(id: string, overrides: Partial<AlertRule> = {}): AlertRule {
  return { id, source: { kind: "token", mint: MINT }, channels: ["app"], ...overrides };
}

function event(at: number, overrides: Partial<AlertEvent> = {}): AlertEvent {
  return { mint: MINT, quoteSize: 5_000n, at, ...overrides };
}

function collector(): { channel: AlertChannel; lines: string[] } {
  const lines: string[] = [];
  return { channel: stdoutChannel("app", line => lines.push(line)), lines };
}

/** Records every delivery; `send` decides what each one resolves to or throws. */
function recorder(send: (delivery: Delivery) => DeliveryResult | Promise<DeliveryResult>): { channel: AlertChannel; told: string[] } {
  const told: string[] = [];
  return {
    told,
    channel: {
      channel: "app",
      async send(delivery) {
        told.push(delivery.ruleId + "@" + String(delivery.at));
        return send(delivery);
      },
    },
  };
}

const SENT: DeliveryResult = { channel: "app", ok: true, error: null };

/** `sent` and `failed` must match the results the outcome lists, and every fired rule must list some. */
function assertAccounted(outcome: EngineOutcome): void {
  const results = outcome.outcomes.flatMap(entry => entry.results);
  assert.equal(outcome.sent, results.filter(result => result.ok).length);
  assert.equal(outcome.failed, results.filter(result => !result.ok).length);
  assert.deepEqual(outcome.outcomes.map(entry => entry.ruleId), outcome.fired);
  for (const entry of outcome.outcomes) assert.ok(entry.results.length > 0, entry.ruleId);
  for (const result of results) assert.equal(result.ok, result.error === null);
}

test("a millisecond event is refused and leaves a throttled rule able to fire", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({ rules: [rule("a", { throttleSeconds: 60 })], channels: [channel] });
  assert.deepEqual((await engine.handle(event(NOW), "e1")).fired, ["a"]);

  const wrongUnit = await engine.handle(event((NOW + 61) * 1_000), "e2");
  assert.deepEqual(wrongUnit.fired, []);
  assert.deepEqual(wrongUnit.suppressed, [{ ruleId: "a", reason: OUT_OF_RANGE }]);
  assert.deepEqual([wrongUnit.sent, wrongUnit.failed, wrongUnit.outcomes.length], [0, 0, 0]);
  assert.deepEqual(engine.state()["a"]?.lastFiredAt, { a: NOW }, "the last real fire time is kept");

  // The window still counts from the real fire: closed at 59 seconds, open again at 60.
  assert.deepEqual((await engine.handle(event(NOW + 59), "e3")).suppressed, [{ ruleId: "a", reason: "throttled" }]);
  assert.deepEqual((await engine.handle(event(NOW + 60), "e4")).fired, ["a"]);
  assert.equal(lines.length, 2);
});

test("a millisecond event returns the caller's own state from evaluateAlert", () => {
  const throttled = rule("a", { throttleSeconds: 60, firstTouchOnly: true });
  const empty = emptyAlertState();
  const refused = evaluateAlert(throttled, event(NOW * 1_000), empty);
  assert.deepEqual({ fire: refused.fire, reason: refused.reason }, { fire: false, reason: OUT_OF_RANGE });
  assert.equal(refused.state, empty);
  assert.deepEqual(empty, { seen: {}, lastFiredAt: {} });
  assert.equal(evaluateAlert(throttled, event(NOW), refused.state).fire, true);
});

test("a microsecond event does not reject handle() or consume first-touch state", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({
    rules: [rule("a", { firstTouchOnly: true }), rule("b", { firstTouchOnly: true, throttleSeconds: 60 })],
    channels: [channel],
  });

  const wrongUnit = await engine.handle(event(NOW * 1_000_000), "e1");
  assert.equal(wrongUnit.duplicate, false);
  assert.deepEqual(wrongUnit.suppressed, [{ ruleId: "a", reason: OUT_OF_RANGE }, { ruleId: "b", reason: OUT_OF_RANGE }]);
  assert.deepEqual(wrongUnit.outcomes, []);
  assert.deepEqual(engine.state(), { a: { seen: {}, lastFiredAt: {} }, b: { seen: {}, lastFiredAt: {} } });
  assert.deepEqual(Object.values(engine.firstTouch()).map(stats => stats.size), [0, 0]);

  const real = await engine.handle(event(NOW), "e2");
  assert.deepEqual(real.fired, ["a", "b"], "the token is still untouched for both rules");
  assert.equal(real.sent, 2);
  assert.equal(lines.length, 2);
});

test("0, 1_000.25, 4_102_444_800 and the end of year 9999 are accepted and rendered", async () => {
  const accepted: Array<[number, string]> = [
    [0, "1970-01-01T00:00:00.000Z"],
    [-0, "1970-01-01T00:00:00.000Z"],
    [1_000.25, "1970-01-01T00:16:40.250Z"],
    [4_102_444_800, "2100-01-01T00:00:00.000Z"],
    [253_402_300_799, "9999-12-31T23:59:59.000Z"],
  ];
  for (const [at, iso] of accepted) {
    const { channel, lines } = collector();
    const engine = createEngine({ rules: [rule("a", { throttleSeconds: 60 })], channels: [channel] });
    const outcome = await engine.handle(event(at), "e1");
    assert.deepEqual([outcome.fired, outcome.sent, outcome.failed], [["a"], 1, 0], iso);
    assert.equal(engine.state()["a"]?.lastFiredAt["a"], at, iso);
    assert.equal(lines.length, 1);
    assert.ok(lines[0]?.includes(" at " + iso + " "), lines[0]);
  }
});

test("times just outside the bounds are out of range and non-finite ones stay unavailable", () => {
  const outside = [
    -Number.MIN_VALUE, -0.001, -1, -NOW, -Number.MAX_VALUE,
    LAST + 0.5, LAST + 1, NOW * 1_000, NOW * 1_000_000, NOW * 1e9, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE,
  ];
  for (const at of outside) {
    assert.deepEqual(checkAlert(rule("a"), event(at), undefined, () => false), { fire: false, reason: OUT_OF_RANGE }, String(at));
  }
  for (const at of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(checkAlert(rule("a"), event(at), undefined, () => false), { fire: false, reason: NO_TIME }, String(at));
  }
});

test("every time the predicate accepts can be rendered, at any magnitude and sign", async () => {
  let accepted = 0;
  let refused = 0;
  for (let exponent = -3; exponent <= 21; exponent += 1) {
    for (let digit = 1; digit <= 9; digit += 1) {
      for (const sign of [1, -1]) {
        const at = sign * digit * 10 ** exponent;
        const verdict = checkAlert(rule("a"), event(at), undefined, () => false);
        assert.equal(verdict.fire, at >= 0 && at <= LAST, String(at));
        if (!verdict.fire) {
          refused += 1;
          continue;
        }
        accepted += 1;
        const { channel, lines } = collector();
        assert.equal((await deliver(verdict, rule("a"), event(at), [channel])).sent, 1, String(at));
        assert.match(lines[0] ?? "", / at \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /);
      }
    }
  }
  // 14 whole decades from 0.001 up, then 1e11 and 2e11; the other 450 - 128 inputs are refused.
  assert.deepEqual([accepted, refused], [128, 322]);
});

test("the out-of-range refusal keeps the place of the unavailable one", () => {
  const at = NOW * 1_000;
  let lookups = 0;
  const hasTouch = (): boolean => {
    lookups += 1;
    return true;
  };
  const reason = (candidate: AlertRule, input: AlertEvent, last?: number): string => checkAlert(candidate, input, last, hasTouch).reason;

  // Configuration faults come first, as they do for a time that is not finite.
  assert.equal(reason(rule("a", { channels: [], throttleSeconds: -1 }), event(at)), "no delivery channel configured");
  assert.equal(reason(rule("a", { throttleSeconds: -1 }), event(at)), "throttleSeconds must be finite and nonnegative");
  // The time comes before the source, the value, the throttle and first touch.
  const strict = rule("a", { minQuote: 1n, throttleSeconds: 60, firstTouchOnly: true });
  assert.equal(reason(strict, event(at, { mint: "other" }), Number.NaN), OUT_OF_RANGE);
  assert.equal(reason(strict, event(Number.NaN, { mint: "other" }), Number.NaN), NO_TIME);
  assert.equal(reason(rule("a", { source: { kind: "trending", filter: "volume" } }), event(at)), OUT_OF_RANGE);
  assert.equal(lookups, 0);
});

test("rule 1 throwing still delivers rule 2 with failed === 1", async () => {
  // Three ways past deliver()'s own catch: no result, a value String() cannot convert, a toString() that throws.
  const escapes: Array<[string, () => DeliveryResult]> = [
    ["no result", () => undefined as unknown as DeliveryResult],
    ["unprintable error", () => { throw Object.create(null); }],
    ["error without text", () => { throw { toString() { throw new Error(""); } }; }],
  ];
  for (const [name, escape] of escapes) {
    const { channel, told } = recorder(delivery => delivery.ruleId === "a" ? escape() : SENT);
    await assert.rejects(deliver({ fire: true }, rule("a"), event(NOW), [channel]), name + " must escape deliver()");
    told.length = 0;

    const engine = createEngine({ rules: [rule("a"), rule("b")], channels: [channel] });
    const outcome = await engine.handle(event(NOW), "e1");
    assert.deepEqual(told, ["a@" + String(NOW), "b@" + String(NOW)], name);
    assert.equal(outcome.failed, 1, name);
    assert.equal(outcome.sent, 1, name);
    assert.deepEqual(outcome.fired, ["a", "b"], name);
    assert.deepEqual(outcome.suppressed, [], name);
    assertAccounted(outcome);
    const [first, second] = outcome.outcomes;
    assert.equal(first?.results.length, 1, name);
    assert.deepEqual([first?.results[0]?.channel, first?.results[0]?.ok], ["app", false], name);
    assert.ok((first?.results[0]?.error ?? "").length > 0, name + ": a failure always says something");
    assert.deepEqual(second?.results, [SENT], name);
  }
});

test("an unrenderable message fails every rule by name and handle() resolves", async () => {
  const { channel, told } = recorder(() => SENT);
  const engine = createEngine({ rules: [rule("a"), rule("b")], channels: [channel], locale: "xx" as "en" });
  const outcome = await engine.handle(event(NOW), "e1");
  assert.deepEqual([outcome.fired, outcome.sent, outcome.failed], [["a", "b"], 0, 2]);
  assert.deepEqual(told, []);
  assertAccounted(outcome);
  for (const entry of outcome.outcomes) assert.match(entry.results[0]?.error ?? "", /unsupported locale/);
});

test("a thrown delivery accounts for each requested channel once and claims none as sent", async () => {
  // The app send succeeds before telegram returns nothing, so what went out is unknown to the engine.
  const app = recorder(() => SENT);
  const telegram: AlertChannel = { channel: "telegram", send: async () => undefined as unknown as DeliveryResult };
  const engine = createEngine({
    rules: [rule("a", { channels: ["app", "telegram", "app"] }), rule("b")],
    channels: [app.channel, telegram],
  });
  const outcome = await engine.handle(event(NOW), "e1");
  assert.deepEqual(outcome.outcomes[0]?.results.map(result => [result.channel, result.ok]), [["app", false], ["telegram", false]]);
  assert.deepEqual([outcome.sent, outcome.failed], [1, 2]);
  assertAccounted(outcome);
  assert.deepEqual(app.told, ["a@" + String(NOW), "b@" + String(NOW)]);
});

test("AUD-062: decisions stay committed before the first await when a delivery throws", async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const { channel, told } = recorder(async delivery => {
    if (delivery.ruleId !== "a") return SENT;
    await blocked;
    return undefined as unknown as DeliveryResult;
  });
  const engine = createEngine({
    rules: [rule("a", { firstTouchOnly: true }), rule("b", { throttleSeconds: 60 })],
    channels: [channel],
  });

  const first = engine.handle(event(NOW), "e1");
  assert.deepEqual(engine.state(), {
    a: { seen: { ["a:" + MINT]: true }, lastFiredAt: { a: NOW } },
    b: { seen: {}, lastFiredAt: { b: NOW } },
  }, "both rules are committed while rule a is still sending");
  const second = await engine.handle(event(NOW + 1), "e2");
  assert.deepEqual(second.suppressed, [
    { ruleId: "a", reason: "already alerted on this token" },
    { ruleId: "b", reason: "throttled" },
  ]);
  release();

  const outcome = await first;
  assert.deepEqual([outcome.fired, outcome.sent, outcome.failed], [["a", "b"], 1, 1]);
  assertAccounted(outcome);
  assert.deepEqual(told, ["a@" + String(NOW), "b@" + String(NOW)], "one attempt per rule, with no retry");
  assert.deepEqual((await engine.handle(event(NOW), "e1")).duplicate, true);
});
