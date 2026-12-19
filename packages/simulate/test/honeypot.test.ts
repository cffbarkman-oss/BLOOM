import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSellSimulation,
  classifySimulation,
  honeypotFactor,
  simulationCapacity,
  type SellSimulationContext,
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

test("an unattributed custom error reverts and is not attributed to the token program", async (t) => {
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

test("a probe wallet short of tokens is unknown, not a honeypot", async (t) => {
  // SPL Token and Token-2022 both number InsufficientFunds as custom error 1.
  // Only the error and the runtime's own log lines decide. Program log text never does.
  const SHORT = "probe wallet short of tokens";
  const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const BUDGET = "ComputeBudget111111111111111111111111111111";
  const VENUE = "SynthVenueProgram111111111111111111111111111";
  const HOOK = "SynthHookProgram1111111111111111111111111111";
  const invoke = (program: string, depth = 1) => "Program " + program + " invoke [" + depth + "]";
  const failed = (program: string, code: number) => "Program " + program + " failed: custom program error: 0x" + code.toString(16);
  const sell = (tokenProgram: string, ...instructionPrograms: string[]): SellSimulationContext => ({ tokenProgram, instructionPrograms });
  const atIndexTwo = (code: number) => ({ InstructionError: [2, { Custom: code }] });
  // Two compute-budget instructions run first. Then the sell's own transfer fails with `code`.
  const direct = (program: string, code: number, note: string | null = "Program log: Error: insufficient funds") => rpcReply(atIndexTwo(code),
    [...ran(BUDGET), ...ran(BUDGET), invoke(program), "Program log: Instruction: Transfer", ...(note === null ? [] : [note]),
      "Program " + program + " consumed 2100 of 199700 compute units", failed(program, code)], 2_400).result;
  const short = (reply: SimulationResponse, context: SellSimulationContext) => {
    const detail = classifySimulation(reply, context);
    assert.deepEqual(detail, { verdict: "unknown", sellable: false, honeypot: null, reasons: [SHORT] });
    assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: null, sentence: "the sell path could not be simulated: " + SHORT });
  };
  const unattributed = (detail: VerdictDetail, label: string) => {
    assert.deepEqual([detail.verdict, detail.honeypot, detail.sellable], ["reverts", "unattributed", false], label);
    assert.deepEqual(honeypotFactor(detail), UNATTRIBUTED, label);
  };

  await t.test("the probe's own direct transfer ran short: unknown with no rating", () => {
    for (const program of [TOKEN, TOKEN_2022]) {
      short(direct(program, 1), sell(program, BUDGET, BUDGET, program));
      // The answer holds without the program's own "insufficient funds" line.
      short(direct(program, 1, null), sell(program, BUDGET, BUDGET, program));
      short({ value: { err: { InstructionError: [0, { Custom: 1 }] }, logs: [invoke(program), failed(program, 1)] } }, sell(program, program));
    }
  });

  await t.test("every other code at that verified site stays an attributed revert", () => {
    const codes = [...Array.from({ length: 65 }, (_, code) => code), 6000, 6001, 0xffff_ffff];
    for (const program of [TOKEN, TOKEN_2022]) {
      for (const code of codes.filter(code => code !== 1)) {
        // The "insufficient funds" program line cannot turn another code into unknown.
        const detail = classifySimulation(direct(program, code), sell(program, BUDGET, BUDGET, program));
        const reason = "token program rejected the transfer with custom code " + code;
        assert.deepEqual(detail, { verdict: "reverts", sellable: false, honeypot: true, reasons: [reason] }, program + " " + code);
        assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: "high", sentence: "a sell of this size reverted in simulation" });
      }
    }
  });

  await t.test("code 1 raised elsewhere stays an unattributed high revert (N9)", () => {
    const shortLogs = direct(TOKEN, 1).value.logs;
    // Without a context nothing shows that the token program failed.
    const unscoped = classifySimulation(direct(TOKEN, 1));
    unattributed(unscoped, "no context");
    assert.deepEqual(unscoped.reasons, ["sell simulation reverted for an unattributed reason with custom code 1"]);
    // In a venue sell, the short account may be the pool's.
    unattributed(classifySimulation(rpcReply(atIndexTwo(1), [...ran(BUDGET), ...ran(BUDGET), invoke(VENUE), invoke(TOKEN, 2),
      failed(TOKEN, 1), failed(VENUE, 1)]).result, sell(TOKEN, BUDGET, BUDGET, VENUE)), "nested in a venue sell");
    // A transfer hook that fails with code 1 cannot pass for a short probe.
    unattributed(classifySimulation(rpcReply(atIndexTwo(1), [...ran(BUDGET), ...ran(BUDGET), invoke(TOKEN_2022), invoke(HOOK, 2),
      failed(HOOK, 1), failed(TOKEN_2022, 1)]).result, sell(TOKEN_2022, BUDGET, BUDGET, TOKEN_2022)), "raised by a transfer hook");
    // A venue may choose code 1 for its own refusal.
    unattributed(classifySimulation(rpcReply(atIndexTwo(1), [...ran(BUDGET), ...ran(BUDGET), invoke(VENUE), failed(VENUE, 1)]).result,
      sell(TOKEN, BUDGET, BUDGET, VENUE)), "a venue's own code 1");
    unattributed(classifySimulation({ value: { err: { InstructionError: [0, { Custom: 1 }] }, logs: [invoke(HOOK), failed(HOOK, 1)] } }, sell(HOOK, HOOK)),
      "a hook named as the mint owner");
    // The error code must match the runtime's failure line.
    unattributed(classifySimulation({ value: { err: atIndexTwo(1), logs: direct(TOKEN, 17).value.logs } }, sell(TOKEN, BUDGET, BUDGET, TOKEN)),
      "the failure line shows 0x11");
    const mislabelled = classifySimulation({ value: { err: atIndexTwo(17), logs: shortLogs } }, sell(TOKEN, BUDGET, BUDGET, TOKEN));
    unattributed(mislabelled, "the failure line shows 0x1");
    assert.deepEqual(mislabelled.reasons, ["sell simulation reverted for an unattributed reason with custom code 17"]);
    // The failing transfer must be the last top-level program to run, at its index.
    unattributed(classifySimulation({ value: { err: atIndexTwo(1), logs: [...shortLogs, invoke(TOKEN), failed(TOKEN, 1)] } },
      sell(TOKEN, BUDGET, BUDGET, TOKEN, TOKEN)), "a later top-level program");
    unattributed(classifySimulation({ value: { err: { InstructionError: [1, { Custom: 1 }] }, logs: shortLogs } }, sell(TOKEN, BUDGET, BUDGET, TOKEN)),
      "another index");
    unattributed(classifySimulation({ value: { err: atIndexTwo(1), logs: [...ran(SYSTEM), ...ran(BUDGET), ...shortLogs.slice(4)] } },
      sell(TOKEN, BUDGET, BUDGET, TOKEN)), "other programs ran first");
    for (const logs of [undefined, null, [], shortLogs.join("\n")]) {
      unattributed(classifySimulation({ value: { err: atIndexTwo(1), logs: logs as string[] } }, sell(TOKEN, BUDGET, BUDGET, TOKEN)), "logs " + JSON.stringify(logs));
    }
  });
});
