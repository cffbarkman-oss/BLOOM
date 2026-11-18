import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
} from "../src/honeypot.js";

test("the request is a simulateTransaction with a replacement signature and no blockhash repair", () => {
  const request = buildSellSimulation("AQIDBA==");
  assert.equal(request.method, "simulateTransaction");
  assert.equal(request.params[0], "AQIDBA==");
  const config = request.params[1] as Record<string, unknown>;
  assert.equal(config.encoding, "base64");
  assert.equal(config.sigReplace, true);
  assert.equal(config.replaceRecentBlockhash, false);
  assert.equal(config.commitment, "confirmed");
});

test("an empty transaction is refused", () => {
  assert.throws(() => buildSellSimulation(""), /serialized transaction/);
});

test("a clean simulation means the sell works at this size", () => {
  const detail = classifySimulation({ value: { err: null, logs: ["Program log: ok"] } });
  assert.equal(detail.verdict, "sellable");
  assert.equal(detail.honeypot, false);
  assert.match(honeypotFactor(detail).sentence, /simulated successfully/);
});

test("a token-program rejection is a honeypot", () => {
  const detail = classifySimulation({ value: { err: { InstructionError: [3, { Custom: 6001 }] } } });
  assert.equal(detail.verdict, "reverts");
  assert.equal(detail.honeypot, true);
  assert.match(detail.reasons[0] ?? "", /custom code 6001/);
  assert.equal(honeypotFactor(detail).severity, "high");
});

test("an expired blockhash is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { BlockhashNotFound: null } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, false);
  assert.equal(honeypotFactor(detail).severity, null);
});

test("a wallet that cannot pay fees is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { InsufficientFundsForFee: null } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, false);
});

test("a missing account is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { AccountNotFound: null } } });
  assert.equal(detail.honeypot, false);
  assert.match(detail.reasons[0] ?? "", /does not exist/);
});

test("an unclassified failure is reported as unknown with its shape", () => {
  const detail = classifySimulation({ value: { err: { SomethingNew: { detail: 1 } } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, false);
  assert.match(detail.reasons[0] ?? "", /unclassified/);
});

test("a response without a value is unknown", () => {
  const detail = classifySimulation({});
  assert.equal(detail.verdict, "unknown");
  assert.match(detail.reasons[0] ?? "", /no simulation value/);
});

test("capacity reflects a 20 percent budget of the rate limit", () => {
  assert.equal(simulationCapacity(10), 120);
  assert.equal(simulationCapacity(0), 0);
});
