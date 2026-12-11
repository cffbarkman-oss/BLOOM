import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyAlertState, evaluateAlert, type AlertEvent, type AlertRule } from "../src/alerts.js";

const WALLET = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";

function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return { id: "r1", source: { kind: "wallet", address: WALLET }, channels: ["telegram"], quoteMint: OTHER_MINT, quoteDecimals: 9, ...overrides };
}

function event(overrides: Partial<AlertEvent> = {}): AlertEvent {
  return { wallet: WALLET, mint: MINT, quoteSize: 1_000_000n, quoteMint: OTHER_MINT, quoteDecimals: 9, at: 1_000, ...overrides };
}

test("a matching event fires and records the time", () => {
  const decision = evaluateAlert(rule(), event(), emptyAlertState());
  assert.equal(decision.fire, true);
  assert.equal(decision.state.lastFiredAt["r1"], 1_000);
});

test("an event from another wallet or token does not fire", () => {
  assert.equal(evaluateAlert(rule(), event({ wallet: "someone" }), emptyAlertState()).fire, false);
  assert.equal(
    evaluateAlert(rule({ source: { kind: "token", mint: MINT } }), event({ mint: OTHER_MINT }), emptyAlertState()).fire,
    false,
  );
});

test("a value threshold filters small trades", () => {
  const small = rule({ minQuote: 5_000_000n });
  assert.equal(evaluateAlert(small, event({ quoteSize: 1_000_000n }), emptyAlertState()).fire, false);
  assert.equal(evaluateAlert(small, event({ quoteSize: 9_000_000n }), emptyAlertState()).fire, true);
});

test("first-touch fires once per token, not once per trade", () => {
  const first = evaluateAlert(rule({ firstTouchOnly: true }), event(), emptyAlertState());
  assert.equal(first.fire, true);
  const second = evaluateAlert(rule({ firstTouchOnly: true }), event({ at: 1_100 }), first.state);
  assert.equal(second.fire, false);
  assert.match(second.reason, /already alerted/);

  const otherToken = evaluateAlert(rule({ firstTouchOnly: true }), event({ mint: OTHER_MINT, at: 1_200 }), first.state);
  assert.equal(otherToken.fire, true);
});

test("a throttle suppresses rapid repeats without consuming first-touch", () => {
  const throttled = rule({ throttleSeconds: 60 });
  const first = evaluateAlert(throttled, event(), emptyAlertState());
  const second = evaluateAlert(throttled, event({ at: 1_030 }), first.state);
  assert.equal(second.fire, false);
  assert.match(second.reason, /throttled/);

  const later = evaluateAlert(throttled, event({ at: 1_100 }), first.state);
  assert.equal(later.fire, true);
});

test("a rule with no channel never fires", () => {
  const decision = evaluateAlert(rule({ channels: [] }), event(), emptyAlertState());
  assert.equal(decision.fire, false);
  assert.match(decision.reason, /no delivery channel/);
});

test("trending filters are refused rather than silently ignored", () => {
  const decision = evaluateAlert(rule({ source: { kind: "trending", filter: "mindshare" } }), event(), emptyAlertState());
  assert.equal(decision.fire, false);
  assert.match(decision.reason, /not implemented/);
});

test("state is not mutated when nothing fires", () => {
  const state = emptyAlertState();
  evaluateAlert(rule({ minQuote: 99_000_000n }), event(), state);
  assert.deepEqual(state, { seen: {}, lastFiredAt: {} });
});

test("AUD-162: standalone value-state evaluation retains only the configured first-touch window", () => {
  const first = evaluateAlert(rule({ firstTouchOnly: true }), event({ mint: "A" }), emptyAlertState(), 1);
  const second = evaluateAlert(rule({ firstTouchOnly: true }), event({ mint: "B" }), first.state, 1);
  assert.deepEqual(first.state.seen, { "r1:A": true });
  assert.deepEqual(second.state.seen, { "r1:B": true });
  assert.equal(evaluateAlert(rule({ firstTouchOnly: true }), event({ mint: "B" }), second.state, 1).fire, false);
  assert.equal(evaluateAlert(rule({ firstTouchOnly: true }), event({ mint: "A" }), second.state, 1).fire, true);
});

test("threshold comparisons require a known matching quote denomination before consuming state", () => {
  const state = emptyAlertState();
  const threshold = rule({ minQuote: 0n, quoteMint: MINT, quoteDecimals: 6, firstTouchOnly: true, throttleSeconds: 60 });
  for (const candidate of [
    event({ quoteMint: undefined, quoteDecimals: undefined }),
    event({ quoteMint: MINT, quoteDecimals: undefined }),
  ]) {
    const verdict = evaluateAlert(threshold, candidate, state);
    assert.equal(verdict.fire, false);
    assert.equal(verdict.reason, "quote denomination unavailable");
    assert.deepEqual(verdict.state, state);
  }
  for (const candidate of [
    event({ quoteMint: OTHER_MINT, quoteDecimals: 9 }),
    event({ quoteMint: MINT, quoteDecimals: 9 }),
  ]) {
    const verdict = evaluateAlert(threshold, candidate, state);
    assert.equal(verdict.fire, false);
    assert.equal(verdict.reason, "incompatible quote denomination");
    assert.deepEqual(verdict.state, state);
  }
  assert.equal(evaluateAlert(threshold, event({ quoteMint: MINT, quoteDecimals: 6 }), state).fire, true);
});
