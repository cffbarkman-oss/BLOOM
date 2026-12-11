import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
} from "../src/honeypot.js";

/**
 * Offline fixture in the JSON-RPC reply shape of simulateTransaction: the reply envelope, then
 * `result.context` and `result.value`. Agave serialises a unit TransactionError as a bare string
 * ("BlockhashNotFound") and every other variant as a single-key object ({"InstructionError": [...]}).
 * The classifier receives `result`, as a caller would pass it after reading the reply. No network.
 * The shape follows the RPC reply format; the slot, apiVersion and log values are illustrative, not
 * captured from a live node.
 */
const rpcReply = (err: unknown, logs: string[] = [], unitsConsumed = 0) => ({
  jsonrpc: "2.0" as const,
  id: 1,
  result: {
    context: { apiVersion: "2.2.7", slot: 412_331_207 },
    value: {
      accounts: null,
      err,
      innerInstructions: null,
      loadedAccountsDataSize: 0,
      logs,
      replacementBlockhash: null,
      returnData: null,
      unitsConsumed,
    },
  },
});
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

test("the request is a simulateTransaction without signature verification and no blockhash repair", () => {
  const request = buildSellSimulation("AQIDBA==");
  assert.equal(request.method, "simulateTransaction");
  assert.equal(request.params[0], "AQIDBA==");
  const config = request.params[1] as Record<string, unknown>;
  assert.equal(config.encoding, "base64");
  // CLAUDE-execution-015: sigVerify false is the real option for an unsigned probe; sigReplace is not.
  assert.equal(config.sigVerify, false);
  assert.equal(Object.hasOwn(config, "sigReplace"), false);
  assert.equal(config.replaceRecentBlockhash, false);
  assert.equal(config.commitment, "confirmed");
});

test("an empty transaction is refused", () => {
  assert.throws(() => buildSellSimulation(""), /serialized transaction/);
});

test("a clean simulation means the sell works at this size", () => {
  const reply = rpcReply(null, ["Program " + TOKEN + " invoke [1]", "Program " + TOKEN + " success"], 4_645);
  const detail = classifySimulation(reply.result);
  assert.equal(detail.verdict, "sellable");
  assert.equal(detail.honeypot, false);
  assert.match(honeypotFactor(detail).sentence, /simulated successfully/);
  // CLAUDE-execution-015: success says nothing about what the sale returns, and says so.
  assert.match(detail.reasons[0] ?? "", /proceeds were not checked/);
  assert.match(honeypotFactor(detail).sentence, /proceeds were not checked/);
});

test("an unattributed custom error reverts and is not attributed to the token program", () => {
  const detail = classifySimulation(rpcReply({ InstructionError: [3, { Custom: 6001 }] }, [
    "Program 11111111111111111111111111111111 invoke [1]",
    "Program 11111111111111111111111111111111 success",
  ]).result);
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
  // CLAUDE-execution-015: the RPC sends this unit error as a string, which used to be "unclassified".
  const recorded = classifySimulation(rpcReply("BlockhashNotFound").result);
  assert.equal(recorded.verdict, "unknown");
  assert.deepEqual(recorded.reasons, ["blockhash expired before simulation"]);
});

test("a wallet that cannot pay fees is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { InsufficientFundsForFee: null } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, false);
  for (const err of ["InsufficientFundsForFee", { InsufficientFundsForRent: { account_index: 2 } }]) {
    const recorded = classifySimulation(rpcReply(err).result);
    assert.equal(recorded.verdict, "unknown");
    assert.deepEqual(recorded.reasons, ["the test wallet cannot pay fees or rent"]);
  }
});

test("a missing account is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { AccountNotFound: null } } });
  assert.equal(detail.honeypot, false);
  assert.match(detail.reasons[0] ?? "", /does not exist/);
  assert.deepEqual(classifySimulation(rpcReply("AccountNotFound").result).reasons, ["an account in the transaction does not exist"]);
});

test("an unclassified failure is reported as unknown with its shape", () => {
  const detail = classifySimulation({ value: { err: { SomethingNew: { detail: 1 } } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, false);
  assert.match(detail.reasons[0] ?? "", /unclassified/);
  const unit = classifySimulation(rpcReply("AlreadyProcessed").result);
  assert.equal(unit.verdict, "unknown");
  assert.equal(unit.honeypot, false);
  assert.match(unit.reasons[0] ?? "", /unclassified reason: "AlreadyProcessed"/);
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
  const program = TOKEN;
  const logs = ["Program " + program + " invoke [1]", "Program " + program + " failed: custom program error: 0x1771"];
  const context = { tokenProgram: program, instructionPrograms: [program] };
  const result = (index: number, trace = logs) => classifySimulation({
    value: { err: { InstructionError: [index, { Custom: 6001 }] }, logs: trace },
  }, context);
  assert.equal(result(0).honeypot, true);
  assert.equal(honeypotFactor(result(0)).severity, "high");
  assert.equal(result(1).honeypot, "unattributed");
  assert.equal(result(0, [logs[0]!, "Program Another invoke [2]", ...logs.slice(1)]).honeypot, "unattributed");
  const recorded = classifySimulation(rpcReply({ InstructionError: [0, { Custom: 6001 }] }, [...logs], 1_203).result, context);
  assert.equal(recorded.honeypot, true);
  assert.equal(recorded.verdict, "reverts");
});
