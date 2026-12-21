/**
 * Input hardening for checkAlert and evaluateAlert (synthetic, offline).
 *
 * Every rule, event and state below is a synthetic fixture: the two addresses are
 * inert sample strings and no network, file or clock is touched. The cases cover
 * the three ways the throttle used to fail open: a non-finite event time, a
 * negative or non-finite throttleSeconds, and a state key that comes from the
 * prototype chain instead of the state itself.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAlert, emptyAlertState, evaluateAlert, type AlertEvent, type AlertRule, type AlertState } from "../src/alerts.js";
import { stdoutChannel } from "../src/delivery.js";
import { createEngine } from "../src/engine.js";

const WALLET = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const TOUCH = "r1:" + MINT;

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
const PROTOTYPE_NAMES = ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"];
const BAD_THROTTLE = "throttleSeconds must be finite and nonnegative";
const NO_TIME = "event time unavailable";
const NO_LAST = "last fire time unavailable";

function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return { id: "r1", source: { kind: "wallet", address: WALLET }, channels: ["app"], ...overrides };
}

function event(at: number, overrides: Partial<AlertEvent> = {}): AlertEvent {
  return { wallet: WALLET, mint: MINT, quoteSize: 1_000_000n, at, ...overrides };
}

function collector() {
  const lines: string[] = [];
  return { channel: stdoutChannel("app", line => lines.push(line)), lines };
}

test("a NaN event time neither slips past the throttle nor poisons the recorded lastFiredAt", () => {
  const throttled = rule({ throttleSeconds: 60 });
  const first = evaluateAlert(throttled, event(1_000), emptyAlertState());
  assert.equal(first.fire, true);

  const malformed = evaluateAlert(throttled, event(Number.NaN), first.state);
  assert.deepEqual({ fire: malformed.fire, reason: malformed.reason }, { fire: false, reason: NO_TIME });
  assert.equal(malformed.state, first.state);
  assert.deepEqual(malformed.state, { seen: {}, lastFiredAt: { r1: 1_000 } });

  // The real window from the 1,000 s fire still holds after the malformed event.
  assert.equal(evaluateAlert(throttled, event(1_030), malformed.state).reason, "throttled");
  assert.equal(evaluateAlert(throttled, event(1_060), malformed.state).fire, true);
});

test("NaN, +Infinity and -Infinity event times refuse with or without a throttle and leave state untouched", () => {
  for (const at of NON_FINITE) {
    for (const candidate of [rule(), rule({ throttleSeconds: 60 }), rule({ firstTouchOnly: true })]) {
      const state: AlertState = { seen: { "r1:other": true }, lastFiredAt: { r1: 900 } };
      const decision = evaluateAlert(candidate, event(at), state);
      assert.equal(decision.fire, false, String(at));
      assert.equal(decision.reason, NO_TIME, String(at));
      assert.equal(decision.state, state);
      assert.deepEqual(state, { seen: { "r1:other": true }, lastFiredAt: { r1: 900 } });
    }
  }
});

test("checkAlert names a malformed event time before the source match and never reads first-touch for it", () => {
  for (const at of NON_FINITE) {
    let lookups = 0;
    const hasTouch = () => {
      lookups += 1;
      return false;
    };
    assert.deepEqual(checkAlert(rule({ firstTouchOnly: true }), event(at), undefined, hasTouch), { fire: false, reason: NO_TIME });
    assert.deepEqual(checkAlert(rule(), event(at, { wallet: "someone-else" }), undefined, hasTouch), { fire: false, reason: NO_TIME });
    assert.equal(lookups, 0);
  }
  // A rule with no channel still reports the missing channel first.
  assert.equal(checkAlert(rule({ channels: [] }), event(Number.NaN), undefined, () => false).reason, "no delivery channel configured");
});

test("a negative or non-finite throttleSeconds refuses every event instead of disabling the throttle", () => {
  for (const throttleSeconds of [-1, -0.001, Number.MIN_SAFE_INTEGER, ...NON_FINITE]) {
    const empty = emptyAlertState();
    const fresh = evaluateAlert(rule({ throttleSeconds }), event(1_000), empty);
    assert.deepEqual({ fire: fresh.fire, reason: fresh.reason }, { fire: false, reason: BAD_THROTTLE }, String(throttleSeconds));
    assert.equal(fresh.state, empty);
    assert.deepEqual(empty, { seen: {}, lastFiredAt: {} });

    // With a fire on record at 1,000 s, -1 used to read as "no throttle" and let 1,030 s through.
    const recent: AlertState = { seen: {}, lastFiredAt: { r1: 1_000 } };
    const repeat = evaluateAlert(rule({ throttleSeconds, firstTouchOnly: true }), event(1_030), recent);
    assert.equal(repeat.reason, BAD_THROTTLE, String(throttleSeconds));
    assert.equal(repeat.state, recent);
    assert.deepEqual(recent, { seen: {}, lastFiredAt: { r1: 1_000 } });
  }
});

test("valid throttle edges keep working: zero, negative zero, half a second and Number.MAX_VALUE", () => {
  for (const zero of [0, -0]) {
    const first = evaluateAlert(rule({ throttleSeconds: zero }), event(1_000), emptyAlertState());
    assert.equal(first.fire, true);
    assert.equal(evaluateAlert(rule({ throttleSeconds: zero }), event(1_000), first.state).fire, true, "same second, zero throttle");
  }

  const half = rule({ throttleSeconds: 0.5 });
  const opened = evaluateAlert(half, event(1_000), emptyAlertState());
  assert.equal(evaluateAlert(half, event(1_000.25), opened.state).reason, "throttled");
  assert.equal(evaluateAlert(half, event(1_000.5), opened.state).fire, true);

  const forever = rule({ throttleSeconds: Number.MAX_VALUE });
  const once = evaluateAlert(forever, event(0), emptyAlertState());
  assert.equal(once.fire, true);
  assert.equal(evaluateAlert(forever, event(4_102_444_800), once.state).reason, "throttled");
});

test("a non-finite last fire time refuses a throttled rule and is ignored by an unthrottled one", () => {
  for (const last of NON_FINITE) {
    assert.deepEqual(checkAlert(rule({ throttleSeconds: 60 }), event(1_000), last, () => false), { fire: false, reason: NO_LAST });
    assert.equal(checkAlert(rule(), event(1_000), last, () => false).fire, true, "no throttle, so the last fire time is not read");

    // A state written before this fix could hold a NaN fire time, which must not reopen the throttle window.
    const poisoned: AlertState = { seen: {}, lastFiredAt: { r1: last } };
    const decision = evaluateAlert(rule({ throttleSeconds: 60 }), event(1_000), poisoned);
    assert.deepEqual({ fire: decision.fire, reason: decision.reason }, { fire: false, reason: NO_LAST }, String(last));
    assert.equal(decision.state, poisoned);
    assert.deepEqual(poisoned, { seen: {}, lastFiredAt: { r1: last } });
  }
});

test("rule ids named after Object.prototype members start unthrottled and keep their own fire time", () => {
  for (const id of PROTOTYPE_NAMES) {
    const throttled = rule({ id, throttleSeconds: 60 });
    const first = evaluateAlert(throttled, event(1_000), emptyAlertState());
    assert.deepEqual({ fire: first.fire, reason: first.reason }, { fire: true, reason: "matched" }, id);
    assert.equal(Object.hasOwn(first.state.lastFiredAt, id), true, id);
    assert.equal(first.state.lastFiredAt[id], 1_000, id);
    assert.deepEqual(Object.keys(first.state.lastFiredAt), [id]);
    assert.equal(Object.getPrototypeOf(first.state.lastFiredAt), Object.prototype, id);

    assert.equal(evaluateAlert(throttled, event(1_030), first.state).reason, "throttled", id);
    assert.equal(evaluateAlert(throttled, event(1_060), first.state).fire, true, id);
  }
});

test("first-touch markers for prototype-named rule ids are own keys and fire once per token", () => {
  for (const id of PROTOTYPE_NAMES) {
    const once = rule({ id, firstTouchOnly: true });
    const first = evaluateAlert(once, event(1_000), emptyAlertState());
    assert.equal(first.fire, true, id);
    assert.deepEqual(Object.keys(first.state.seen), [id + ":" + MINT]);
    assert.equal(evaluateAlert(once, event(1_100), first.state).reason, "already alerted on this token", id);
    assert.equal(evaluateAlert(rule({ firstTouchOnly: true }), event(1_100), first.state).fire, true, "another rule id is not silenced");
  }
});

test("inherited keys on a state object are neither fire times nor first-touch markers", () => {
  const inheritedFire = Object.create({ r1: 1_000 }) as Record<string, number>;
  const inheritedTouch = Object.create({ [TOUCH]: true }) as Record<string, true>;

  const throttled = evaluateAlert(rule({ throttleSeconds: 60 }), event(1_030), { seen: {}, lastFiredAt: inheritedFire });
  assert.deepEqual({ fire: throttled.fire, reason: throttled.reason }, { fire: true, reason: "matched" });
  assert.deepEqual(throttled.state.lastFiredAt, { r1: 1_030 });

  const touched = evaluateAlert(rule({ firstTouchOnly: true }), event(1_030), { seen: inheritedTouch, lastFiredAt: {} });
  assert.equal(touched.fire, true);
  assert.deepEqual(touched.state.seen, { [TOUCH]: true });

  // Object.hasOwn also reads null-prototype maps, which have no hasOwnProperty method of their own.
  const bare: AlertState = { seen: Object.create(null) as Record<string, true>, lastFiredAt: Object.create(null) as Record<string, number> };
  bare.lastFiredAt["r1"] = 1_000;
  bare.seen[TOUCH] = true;
  assert.equal(evaluateAlert(rule({ throttleSeconds: 60 }), event(1_030), bare).reason, "throttled");
  assert.equal(evaluateAlert(rule({ firstTouchOnly: true }), event(1_030), bare).reason, "already alerted on this token");
});

test("the engine suppresses a malformed event time for every rule and keeps the last real fire time", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({ rules: [rule({ id: "a", throttleSeconds: 60 }), rule({ id: "b" })], channels: [channel] });
  await engine.handle(event(1_000), "e1");

  const malformed = await engine.handle(event(Number.NaN), "e2");
  assert.deepEqual(malformed.fired, []);
  assert.deepEqual(malformed.suppressed, [{ ruleId: "a", reason: NO_TIME }, { ruleId: "b", reason: NO_TIME }]);
  assert.deepEqual(engine.state()["a"]?.lastFiredAt, { a: 1_000 });
  assert.deepEqual(engine.state()["b"]?.lastFiredAt, { b: 1_000 });

  const next = await engine.handle(event(1_030), "e3");
  assert.deepEqual(next.fired, ["b"]);
  assert.deepEqual(next.suppressed, [{ ruleId: "a", reason: "throttled" }]);
  assert.equal(lines.length, 3, "two deliveries at 1,000 s and one at 1,030 s");
});

test("one misconfigured throttle is reported on its own rule and the engine still delivers the rest", async () => {
  const { channel, lines } = collector();
  const engine = createEngine({
    rules: [rule({ id: "a" }), rule({ id: "bad", throttleSeconds: -60 }), rule({ id: "c" })],
    channels: [channel],
  });
  const outcome = await engine.handle(event(1_000), "e1");
  assert.deepEqual(outcome.fired, ["a", "c"]);
  assert.deepEqual(outcome.suppressed, [{ ruleId: "bad", reason: BAD_THROTTLE }]);
  assert.deepEqual(engine.state()["bad"]?.lastFiredAt, {});
  assert.equal(lines.length, 2);
});
