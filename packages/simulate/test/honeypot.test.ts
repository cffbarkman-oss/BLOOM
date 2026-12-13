import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
  type SimulationResponse,
  type VerdictDetail,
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
const SYSTEM = "11111111111111111111111111111111";
const ran = (program: string) => ["Program " + program + " invoke [1]", "Program " + program + " success"];
// Replies in shapes the declared type does not allow, as a JSON reply can arrive.
const loose = (response: unknown) => classifySimulation(response as SimulationResponse);
const UNATTRIBUTED = { id: "honeypot", severity: "high", sentence: "the sell simulation reverted for an unattributed reason" };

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

test("a clean simulation ran with proceeds unchecked: no verdict and no severity (Q28 A)", async (t) => {
  const logs = ["Program " + TOKEN + " invoke [1]", "Program " + TOKEN + " consumed 4645 of 200000 compute units", "Program " + TOKEN + " success"];
  const reply = rpcReply(null, logs, 4_645);
  const sentence = "the sell ran in simulation at slot 412331207; proceeds not checked";
  const detail = classifySimulation(reply.result);
  // CLAUDE-execution-015 and Q28 A: success says nothing about what the sale returns, so it is
  // neither sellable nor "not a honeypot", and it carries no severity.
  assert.deepEqual(detail, { verdict: "ran-proceeds-unchecked", sellable: false, honeypot: null, slot: 412_331_207, reasons: [sentence] });
  assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: null, sentence });
  assert.equal(classifySimulation(reply.result, { tokenProgram: TOKEN, instructionPrograms: [TOKEN] }).verdict, "ran-proceeds-unchecked");

  await t.test("without a usable slot the sentence says the slot is unknown", () => {
    for (const context of [undefined, null, {}, { slot: -1 }, { slot: 1.5 }, { slot: "412331207" }, { slot: 2 ** 53 }]) {
      const unscoped = loose({ context, value: { err: null, logs } });
      assert.equal(unscoped.verdict, "ran-proceeds-unchecked");
      assert.deepEqual(unscoped.reasons, ["the sell ran in simulation at an unknown slot; proceeds not checked"]);
      assert.deepEqual(honeypotFactor(unscoped), { id: "honeypot", severity: null, sentence: unscoped.reasons[0] });
    }
  });

  await t.test("a success without program logs is unknown, not a run (M1)", () => {
    for (const value of [{ err: null }, { err: null, logs: null }, { err: null, logs: logs.join("\n") }, { err: null, logs: [...logs, 7] },
      { err: null, logs: [] }, { err: null, logs: ["Program log: sell", "Program " + TOKEN + " invoke [2]"] }]) {
      const partial = loose({ context: { slot: 1 }, value });
      assert.deepEqual([partial.verdict, partial.honeypot, partial.sellable], ["unknown", null, false]);
      assert.equal(honeypotFactor(partial).severity, null);
      assert.match(honeypotFactor(partial).sentence, /^the sell path could not be simulated: simulation reported success/);
    }
  });

  await t.test("with a context, the root programs in the logs must be the sell's programs", () => {
    const context = (instructionPrograms: string[]) => ({ tokenProgram: TOKEN, instructionPrograms });
    for (const [trace, programs] of [[ran(SYSTEM), [TOKEN]], [logs, [TOKEN, TOKEN]], [[...logs, ...ran(SYSTEM)], [TOKEN]],
      [[...ran(SYSTEM), ...logs], [TOKEN, SYSTEM]], [logs, []]] as const) {
      const mismatch = classifySimulation({ value: { err: null, logs: [...trace] } }, context([...programs]));
      assert.deepEqual([mismatch.verdict, mismatch.honeypot], ["unknown", null]);
      assert.deepEqual(mismatch.reasons, ["the simulated programs do not match the sell transaction"]);
    }
    assert.equal(loose({ value: { err: null, logs } }).verdict, "ran-proceeds-unchecked");
    assert.equal(classifySimulation({ value: { err: null, logs } }, { tokenProgram: TOKEN } as never).verdict, "unknown");
    // A nested invocation is not a root program.
    const nested = ["Program " + SYSTEM + " invoke [1]", "Program " + TOKEN + " invoke [2]", "Program " + TOKEN + " success", "Program " + SYSTEM + " success"];
    assert.equal(classifySimulation({ value: { err: null, logs: nested } }, context([SYSTEM])).verdict, "ran-proceeds-unchecked");
    assert.equal(classifySimulation({ value: { err: null, logs: [...ran(SYSTEM), ...logs] } }, context([SYSTEM, TOKEN])).verdict, "ran-proceeds-unchecked");
  });
});

test("every instruction error is a revert; without attribution it is unattributed and high (N9)", async (t) => {
  const detail = classifySimulation(rpcReply({ InstructionError: [3, { Custom: 6001 }] }, ran(SYSTEM)).result);
  assert.equal(detail.verdict, "reverts");
  assert.equal(detail.honeypot, "unattributed");
  assert.equal(detail.sellable, false);
  assert.match(honeypotFactor(detail).sentence, /unattributed/);
  assert.match(detail.reasons[0] ?? "", /custom code 6001/);
  assert.equal(honeypotFactor(detail).severity, "high");

  await t.test("a built-in instruction error is an observed revert, not unknown", () => {
    for (const error of ["ProgramFailedToComplete", "ComputationalBudgetExceeded", "InvalidAccountData", "InvalidArgument",
      "MissingRequiredSignature", "IllegalOwner", "PrivilegeEscalation", "Custom", { BorshIoError: "Unknown" }]) {
      const revert = classifySimulation(rpcReply({ InstructionError: [1, error] }, [...ran(SYSTEM), "Program " + TOKEN + " invoke [1]"]).result);
      assert.deepEqual([revert.verdict, revert.honeypot, revert.sellable], ["reverts", "unattributed", false], JSON.stringify(error));
      assert.deepEqual(honeypotFactor(revert), UNATTRIBUTED);
    }
    assert.deepEqual(classifySimulation(rpcReply({ InstructionError: [1, "ProgramFailedToComplete"] }).result).reasons,
      ["sell simulation reverted for an unattributed reason with instruction error [1,\"ProgramFailedToComplete\"]"]);
    // Attribution still needs a verified custom code: a built-in error at the token program is unattributed.
    const atToken = classifySimulation({ value: { err: { InstructionError: [0, "InvalidAccountData"] },
      logs: ["Program " + TOKEN + " invoke [1]", "Program " + TOKEN + " failed: invalid account data for instruction"] } },
    { tokenProgram: TOKEN, instructionPrograms: [TOKEN] });
    assert.equal(atToken.honeypot, "unattributed");
    // A malformed instruction error payload is still an instruction error: high, never safe.
    for (const err of [{ InstructionError: null }, { InstructionError: [] }, { InstructionError: ["0", { Custom: 1 }] }, "InstructionError"]) {
      const revert = loose({ value: { err, logs: null } });
      assert.deepEqual([revert.verdict, revert.honeypot, honeypotFactor(revert).severity], ["reverts", "unattributed", "high"], JSON.stringify(err));
    }
  });

  await t.test("the factor does not trust an inconsistent detail (F7)", () => {
    const factor = (input: unknown) => honeypotFactor(input as VerdictDetail);
    for (const input of [{ verdict: "reverts", honeypot: false, sellable: false, reasons: [] },
      { verdict: "reverts", honeypot: null, sellable: false, reasons: [] },
      { verdict: "unknown", honeypot: true, sellable: false, reasons: [] },
      { verdict: "ran-proceeds-unchecked", honeypot: "unattributed", sellable: false, slot: 1, reasons: [] },
      { verdict: "sellable", honeypot: true, sellable: true, reasons: [] }]) {
      assert.deepEqual(factor(input), UNATTRIBUTED, JSON.stringify(input));
    }
    // A legacy "sellable" detail gets no rating, never low.
    assert.deepEqual(factor({ verdict: "sellable", honeypot: false, sellable: true, reasons: ["sell path executed without error"] }),
      { id: "honeypot", severity: null, sentence: "the sell simulation result is in no known state" });
    assert.equal(factor({ verdict: "unknown", honeypot: null, sellable: false }).sentence, "the sell path could not be simulated: no reason given");
    assert.equal(factor({ verdict: "ran-proceeds-unchecked", honeypot: null, sellable: false, slot: "9", reasons: [] }).sentence,
      "the sell ran in simulation at an unknown slot; proceeds not checked");
  });
});

test("an expired blockhash is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { BlockhashNotFound: null } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, null);
  assert.equal(honeypotFactor(detail).severity, null);
  // CLAUDE-execution-015: the RPC sends this unit error as a string, which used to be "unclassified".
  const recorded = classifySimulation(rpcReply("BlockhashNotFound").result);
  assert.equal(recorded.verdict, "unknown");
  assert.deepEqual(recorded.reasons, ["blockhash expired before simulation"]);
});

test("a wallet that cannot pay fees is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { InsufficientFundsForFee: null } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, null);
  assert.equal(honeypotFactor(detail).severity, null);
  for (const err of ["InsufficientFundsForFee", { InsufficientFundsForRent: { account_index: 2 } }]) {
    const recorded = classifySimulation(rpcReply(err).result);
    assert.equal(recorded.verdict, "unknown");
    assert.deepEqual(recorded.reasons, ["the test wallet cannot pay fees or rent"]);
  }
});

test("a missing account is unknown, not a honeypot", () => {
  const detail = classifySimulation({ value: { err: { AccountNotFound: null } } });
  assert.equal(detail.honeypot, null);
  assert.equal(honeypotFactor(detail).severity, null);
  assert.match(detail.reasons[0] ?? "", /does not exist/);
  assert.deepEqual(classifySimulation(rpcReply("AccountNotFound").result).reasons, ["an account in the transaction does not exist"]);
});

test("an unclassified failure is reported as unknown with its shape", () => {
  const detail = classifySimulation({ value: { err: { SomethingNew: { detail: 1 } } } });
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, null);
  assert.match(detail.reasons[0] ?? "", /unclassified/);
  const unit = classifySimulation(rpcReply("AlreadyProcessed").result);
  assert.equal(unit.verdict, "unknown");
  assert.equal(unit.honeypot, null);
  assert.match(unit.reasons[0] ?? "", /unclassified reason: "AlreadyProcessed"/);
  // These failures stop the transaction before any instruction runs: unknown, not a verdict.
  for (const err of ["SanitizeFailure", "UnsupportedVersion", { DuplicateInstruction: 1 }, { ProgramExecutionTemporarilyRestricted: { account_index: 3 } }]) {
    const before = classifySimulation(rpcReply(err).result);
    assert.deepEqual([before.verdict, before.honeypot, honeypotFactor(before).severity], ["unknown", null, null], JSON.stringify(err));
  }
});

test("a response without a value is unknown", () => {
  const detail = classifySimulation({});
  assert.equal(detail.verdict, "unknown");
  assert.equal(detail.honeypot, null);
  assert.match(detail.reasons[0] ?? "", /no simulation value/);
  assert.match(honeypotFactor(detail).sentence, /could not be simulated: no simulation value/);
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
