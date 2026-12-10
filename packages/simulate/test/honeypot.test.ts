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

test("an unattributed custom error reverts and is not attributed to the token program", () => {
  const detail = classifySimulation({ value: { err: { InstructionError: [3, { Custom: 6001 }] } } });
  assert.equal(detail.verdict, "reverts");
  assert.equal(detail.honeypot, "unattributed");
  assert.equal(detail.sellable, false);
  assert.match(honeypotFactor(detail).sentence, /unattributed/);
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

test("AUD-044 attributes a direct token failure only at the verified instruction index", () => {
  const program = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const logs = ["Program " + program + " invoke [1]", "Program " + program + " failed: custom program error: 0x1771"];
  const context = { tokenProgram: program, instructionPrograms: [program] };
  const result = (index: number, trace = logs) => classifySimulation({
    value: { err: { InstructionError: [index, { Custom: 6001 }] }, logs: trace },
  }, context);
  assert.equal(result(0).honeypot, true);
  assert.equal(honeypotFactor(result(0)).severity, "high");
  assert.equal(result(1).honeypot, "unattributed");
  assert.equal(result(0, [logs[0]!, "Program Another invoke [2]", ...logs.slice(1)]).honeypot, "unattributed");
});
