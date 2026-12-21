import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifySimulation,
  honeypotFactor,
  type SellSimulationContext,
  type SimulationResponse,
  type Verdict,
  type VerdictDetail,
} from "../src/honeypot.js";

/**
 * simulate-02 qualification matrix for the sell-simulation classifier: one row per simulation
 * outcome a sell probe can meet, grouped in six outcome classes, each pinned to the verdict,
 * honeypot field, severity and reason the classifier gives today. A change that moves any row fails
 * here, and the invariant tests below fail if any outcome reads as safe or sellable, or if a probe or
 * transport failure gets anything but "unknown" with no rating.
 *
 * Offline and deterministic. Every reply is a synthetic fixture in the JSON-RPC shape of
 * simulateTransaction (`result.context` and `result.value`, or an error envelope with no result).
 * Slot, apiVersion, compute units, error codes and messages are illustrative, not captured from a
 * live node. `SynthVenue...` and `SynthHook...` are made-up program IDs; the token, Token-2022 and
 * compute-budget IDs are the public program addresses.
 *
 * SPL Token and Token-2022 share these error numbers: 1 InsufficientFunds, 4 OwnerMismatch,
 * 17 (0x11) AccountFrozen. 6000 (0x1770) and 6004 (0x1774) are Anchor-style custom codes.
 */

const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const VENUE = "SynthVenueProgram111111111111111111111111111";
const HOOK = "SynthHookProgram1111111111111111111111111111";
const SLOT = 412_500_123;

const invoke = (program: string, depth = 1) => "Program " + program + " invoke [" + depth + "]";
const succeeded = (program: string) => "Program " + program + " success";
const consumed = (program: string, units: number, limit: number) => "Program " + program + " consumed " + units + " of " + limit + " compute units";
const failedWith = (program: string, hex: string) => "Program " + program + " failed: custom program error: " + hex;
/** Two compute-budget instructions (unit limit, unit price) ahead of the sell, as a wallet builds it. */
const BUDGET = [invoke(BUDGET_PROGRAM), succeeded(BUDGET_PROGRAM), invoke(BUDGET_PROGRAM), succeeded(BUDGET_PROGRAM)];

/** The `result` of a simulateTransaction reply, which is what a caller passes to the classifier. */
const result = (err: unknown, logs: string[] | null, unitsConsumed = 0) => ({
  context: { apiVersion: "2.2.7", slot: SLOT },
  value: { accounts: null, err, innerInstructions: null, loadedAccountsDataSize: 0, logs, replacementBlockhash: null, returnData: null, unitsConsumed },
});
/** A JSON-RPC error reply: it has no `result`, so a caller that passes it on passes no simulation value. */
const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", id: 1, error: { code, message } });
const sell = (tokenProgram: string, ...instructionPrograms: string[]): SellSimulationContext => ({ tokenProgram, instructionPrograms });

const OUTCOMES = ["success", "program error", "insufficient funds", "transfer-hook or freeze refusal", "RPC failure", "timeout"] as const;
type Outcome = (typeof OUTCOMES)[number];

interface Row {
  outcome: Outcome;
  name: string;
  /** What reaches the classifier, in any shape a JSON reply can take. */
  reply: unknown;
  context?: SellSimulationContext;
  /** The probe or its transport failed, so nothing about the token was observed. */
  probeFailure: boolean;
  verdict: Verdict;
  honeypot: true | "unattributed" | null;
  severity: "high" | null;
  reason: string;
}

const RAN = "the sell ran in simulation at slot " + SLOT + "; proceeds not checked";
const NO_VALUE = "no simulation value in response";
const SHORT = "probe wallet short of tokens";
const unattributed = (detail: string) => "sell simulation reverted for an unattributed reason with " + detail;
const attributed = (code: number) => "token program rejected the transfer with custom code " + code;
const ran = { probeFailure: false, verdict: "ran-proceeds-unchecked", honeypot: null, severity: null } as const;
const revertsUnattributed = { probeFailure: false, verdict: "reverts", honeypot: "unattributed", severity: "high" } as const;
const revertsAttributed = { probeFailure: false, verdict: "reverts", honeypot: true, severity: "high" } as const;
const probeUnknown = { probeFailure: true, verdict: "unknown", honeypot: null, severity: null } as const;

const MATRIX: readonly Row[] = [
  // success: the runtime did not reject the sell. Proceeds are not checked, so no verdict (Q28 A).
  { outcome: "success", name: "a direct token transfer ran after the compute-budget instructions",
    reply: result(null, [...BUDGET, invoke(TOKEN), "Program log: Instruction: Transfer", consumed(TOKEN, 4_645, 199_700), succeeded(TOKEN)], 4_945),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN), ...ran, reason: RAN },
  { outcome: "success", name: "a venue sell ran with the Token-2022 transfer nested under it",
    reply: result(null, [...BUDGET, invoke(VENUE), "Program log: Instruction: Sell", invoke(TOKEN_2022, 2), "Program log: Instruction: TransferChecked",
      succeeded(TOKEN_2022), consumed(VENUE, 41_200, 199_700), succeeded(VENUE)], 41_500),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...ran, reason: RAN },
  { outcome: "success", name: "a success whose logs show other programs than the sell",
    reply: result(null, [...BUDGET, invoke(TOKEN), succeeded(TOKEN)]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown, reason: "the simulated programs do not match the sell transaction" },
  { outcome: "success", name: "a success reply that carries no logs",
    reply: result(null, null), context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "simulation reported success without program logs" },

  // program error: the runtime executed the sell and an instruction failed. Observed, high (N9).
  { outcome: "program error", name: "the venue refuses the sell with its own custom code",
    reply: result({ InstructionError: [2, { Custom: 6004 }] }, [...BUDGET, invoke(VENUE), "Program log: Instruction: Sell",
      "Program log: AnchorError occurred. Error Code: SlippageExceeded. Error Number: 6004.", consumed(VENUE, 18_300, 199_700), failedWith(VENUE, "0x1774")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 6004") },
  { outcome: "program error", name: "the venue refuses the sell with code 1",
    reply: result({ InstructionError: [2, { Custom: 1 }] }, [...BUDGET, invoke(VENUE), "Program log: Instruction: Sell", consumed(VENUE, 9_100, 199_700),
      failedWith(VENUE, "0x1")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 1") },
  { outcome: "program error", name: "the venue runs out of compute",
    reply: result({ InstructionError: [2, "ProgramFailedToComplete"] }, [...BUDGET, invoke(VENUE), consumed(VENUE, 199_700, 199_700),
      "Program " + VENUE + " failed: exceeded CUs meter at BPF instruction #18233"], 200_000),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("instruction error [2,\"ProgramFailedToComplete\"]") },
  { outcome: "program error", name: "the token program fails inside the venue sell",
    reply: result({ InstructionError: [2, { Custom: 4 }] }, [...BUDGET, invoke(VENUE), invoke(TOKEN, 2), "Program log: Error: owner does not match",
      failedWith(TOKEN, "0x4"), failedWith(VENUE, "0x4")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 4") },

  // insufficient funds: a short fee payer is the probe failing. So is a short probe on its own transfer.
  // Code 1 inside a venue sell stays an observed revert. The short account may be the pool's.
  { outcome: "insufficient funds", name: "the probe wallet cannot pay the fee",
    reply: result("InsufficientFundsForFee", []), context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "the test wallet cannot pay fees or rent" },
  { outcome: "insufficient funds", name: "an account the sell opens cannot be rent exempt",
    reply: result({ InsufficientFundsForRent: { account_index: 3 } }, []), context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "the test wallet cannot pay fees or rent" },
  { outcome: "insufficient funds", name: "the probe wallet holds fewer tokens than the venue sell moves",
    reply: result({ InstructionError: [2, { Custom: 1 }] }, [...BUDGET, invoke(VENUE), invoke(TOKEN, 2), "Program log: Error: insufficient funds",
      failedWith(TOKEN, "0x1"), failedWith(VENUE, "0x1")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 1") },
  // A probe whose own transfer fails with code 1 is short.
  // That is no token rejection: unknown with no rating (simulate-honeypot-probe-shortfall).
  { outcome: "insufficient funds", name: "the probe wallet holds fewer tokens than a direct transfer moves",
    reply: result({ InstructionError: [2, { Custom: 1 }] }, [...BUDGET, invoke(TOKEN), "Program log: Instruction: Transfer", "Program log: Error: insufficient funds",
      consumed(TOKEN, 2_100, 199_700), failedWith(TOKEN, "0x1")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN), ...probeUnknown, reason: SHORT },
  { outcome: "insufficient funds", name: "the probe wallet is short for a Token-2022 transfer",
    reply: result({ InstructionError: [2, { Custom: 1 }] }, [...BUDGET, invoke(TOKEN_2022), "Program log: Instruction: TransferChecked",
      "Program log: Error: insufficient funds", consumed(TOKEN_2022, 2_300, 199_700), failedWith(TOKEN_2022, "0x1")]),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN_2022), ...probeUnknown, reason: SHORT },

  // transfer-hook or freeze refusal: only a direct, top-level token-program failure is attributed.
  { outcome: "transfer-hook or freeze refusal", name: "a transfer hook refuses the Token-2022 transfer",
    reply: result({ InstructionError: [2, { Custom: 6000 }] }, [...BUDGET, invoke(TOKEN_2022), "Program log: Instruction: TransferChecked", invoke(HOOK, 2),
      "Program log: AnchorError occurred. Error Code: TransferBlocked. Error Number: 6000.", failedWith(HOOK, "0x1770"),
      consumed(TOKEN_2022, 9_800, 199_700), failedWith(TOKEN_2022, "0x1770")]),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN_2022), ...revertsUnattributed, reason: unattributed("custom code 6000") },
  // A hook that fails with code 1 and logs "insufficient funds" cannot pass for a short probe.
  { outcome: "transfer-hook or freeze refusal", name: "a transfer hook fails a Token-2022 transfer with code 1",
    reply: result({ InstructionError: [2, { Custom: 1 }] }, [...BUDGET, invoke(TOKEN_2022), "Program log: Instruction: TransferChecked", invoke(HOOK, 2),
      "Program log: Error: insufficient funds", failedWith(HOOK, "0x1"), consumed(TOKEN_2022, 9_800, 199_700), failedWith(TOKEN_2022, "0x1")]),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN_2022), ...revertsUnattributed, reason: unattributed("custom code 1") },
  { outcome: "transfer-hook or freeze refusal", name: "a transfer hook refuses the transfer inside the venue sell",
    reply: result({ InstructionError: [2, { Custom: 6000 }] }, [...BUDGET, invoke(VENUE), invoke(TOKEN_2022, 2), invoke(HOOK, 3),
      failedWith(HOOK, "0x1770"), failedWith(TOKEN_2022, "0x1770"), failedWith(VENUE, "0x1770")]),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 6000") },
  { outcome: "transfer-hook or freeze refusal", name: "a frozen token account refuses a direct transfer",
    reply: result({ InstructionError: [2, { Custom: 17 }] }, [...BUDGET, invoke(TOKEN), "Program log: Instruction: Transfer", "Program log: Error: Account is frozen",
      consumed(TOKEN, 1_900, 199_700), failedWith(TOKEN, "0x11")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN), ...revertsAttributed, reason: attributed(17) },
  { outcome: "transfer-hook or freeze refusal", name: "a frozen Token-2022 account refuses a direct transfer",
    reply: result({ InstructionError: [2, { Custom: 17 }] }, [...BUDGET, invoke(TOKEN_2022), "Program log: Instruction: TransferChecked",
      "Program log: Error: Account is frozen", consumed(TOKEN_2022, 3_400, 199_700), failedWith(TOKEN_2022, "0x11")]),
    context: sell(TOKEN_2022, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN_2022), ...revertsAttributed, reason: attributed(17) },
  { outcome: "transfer-hook or freeze refusal", name: "a frozen account refuses the transfer inside the venue sell",
    reply: result({ InstructionError: [2, { Custom: 17 }] }, [...BUDGET, invoke(VENUE), invoke(TOKEN, 2), "Program log: Error: Account is frozen",
      failedWith(TOKEN, "0x11"), failedWith(VENUE, "0x11")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...revertsUnattributed, reason: unattributed("custom code 17") },
  { outcome: "transfer-hook or freeze refusal", name: "a hook program given as the mint owner is not attributed",
    reply: result({ InstructionError: [2, { Custom: 6000 }] }, [...BUDGET, invoke(HOOK), failedWith(HOOK, "0x1770")]),
    context: sell(HOOK, BUDGET_PROGRAM, BUDGET_PROGRAM, HOOK), ...revertsUnattributed, reason: unattributed("custom code 6000") },
  { outcome: "transfer-hook or freeze refusal", name: "a freeze error whose index is not the last program run",
    reply: result({ InstructionError: [2, { Custom: 17 }] }, [...BUDGET, invoke(TOKEN), failedWith(TOKEN, "0x11"), invoke(TOKEN), failedWith(TOKEN, "0x11")]),
    context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, TOKEN, TOKEN), ...revertsUnattributed, reason: unattributed("custom code 17") },

  // RPC failure: no usable simulation value reached the classifier.
  { outcome: "RPC failure", name: "an error reply leaves the caller no result", reply: undefined, ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "a null result", reply: null, ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "the whole error envelope for a refused transaction",
    reply: rpcError(-32602, "invalid transaction: failed to deserialize"), ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "the whole error envelope from an unhealthy node", reply: rpcError(-32005, "Node is unhealthy"), ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "a gateway page instead of JSON", reply: "<html><body>502 Bad Gateway</body></html>", ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "a null simulation value", reply: { context: { slot: SLOT }, value: null }, ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "a simulation value that is a list", reply: { context: { slot: SLOT }, value: [] }, ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "a simulation value that is text", reply: { context: { slot: SLOT }, value: "ok" }, ...probeUnknown, reason: NO_VALUE },
  { outcome: "RPC failure", name: "the node lacks an account the sell reads",
    reply: result("AccountNotFound", []), context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "an account in the transaction does not exist" },

  // timeout: the probe or its reply did not arrive in time.
  { outcome: "timeout", name: "the client stopped waiting and kept an empty body", reply: {}, ...probeUnknown, reason: NO_VALUE },
  { outcome: "timeout", name: "a provider timeout error envelope", reply: rpcError(-32603, "request timed out"), ...probeUnknown, reason: NO_VALUE },
  { outcome: "timeout", name: "the node is still below the minimum context slot",
    reply: rpcError(-32016, "Minimum context slot has not been reached"), ...probeUnknown, reason: NO_VALUE },
  { outcome: "timeout", name: "the blockhash expired before the node ran the probe",
    reply: result("BlockhashNotFound", []), context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "blockhash expired before simulation" },
  { outcome: "timeout", name: "a reply cut off before the execution result",
    reply: { context: { slot: SLOT }, value: { logs: [...BUDGET, invoke(VENUE)] } }, context: sell(TOKEN, BUDGET_PROGRAM, BUDGET_PROGRAM, VENUE), ...probeUnknown,
    reason: "simulation execution result is missing" },
  { outcome: "timeout", name: "a reply cut off before its value", reply: { context: { slot: SLOT } }, ...probeUnknown, reason: NO_VALUE },
];

const classify = (reply: unknown, context?: SellSimulationContext): VerdictDetail => classifySimulation(reply as SimulationResponse, context);
const label = (row: Row) => row.outcome + ": " + row.name;

/** The sentence honeypotFactor gives for a row's pinned verdict and reason. */
function sentenceFor(row: Row): string {
  if (row.verdict === "ran-proceeds-unchecked") return row.reason;
  if (row.verdict === "unknown") return "the sell path could not be simulated: " + row.reason;
  return row.honeypot === true ? "a sell of this size reverted in simulation" : "the sell simulation reverted for an unattributed reason";
}

/** Any field or wording that would tell a user the sell is fine. */
function readsAsSafe(detail: VerdictDetail): string | null {
  const factor = honeypotFactor(detail);
  const record = detail as unknown as Record<string, unknown>;
  if (record.sellable !== false) return "sellable is " + String(record.sellable);
  if (record.honeypot === false) return "honeypot is false";
  const severity: unknown = factor.severity;
  if (severity !== null && severity !== "high") return "severity is " + String(severity);
  const words = [factor.sentence, ...detail.reasons].join(" | ");
  if (/\bsafe\b|not a honeypot|\bsellable\b|can be sold|no risk|\bpassed\b/i.test(words)) return "safe wording: " + words;
  return null;
}

test("the sell qualification matrix pins every outcome class", async (t) => {
  assert.deepEqual([...new Set(MATRIX.map(row => row.outcome))], [...OUTCOMES]);
  assert.equal(new Set(MATRIX.map(label)).size, MATRIX.length, "row names are unique");
  // Each class meets both sides where both exist: insufficient funds is a probe failure when the fee
  // payer is short and an observed revert when the token balance is short.
  assert.deepEqual([...new Set(MATRIX.filter(row => row.outcome === "insufficient funds").map(row => row.verdict))].sort(), ["reverts", "unknown"]);
  for (const outcome of ["RPC failure", "timeout"] as const) {
    assert.ok(MATRIX.filter(row => row.outcome === outcome).every(row => row.probeFailure), outcome + " rows are probe failures");
  }

  for (const row of MATRIX) {
    await t.test(label(row), () => {
      const detail = classify(row.reply, row.context);
      const expected = row.verdict === "ran-proceeds-unchecked"
        ? { verdict: row.verdict, sellable: false, honeypot: row.honeypot, slot: SLOT, reasons: [row.reason] }
        : { verdict: row.verdict, sellable: false, honeypot: row.honeypot, reasons: [row.reason] };
      assert.deepEqual(detail, expected);
      assert.deepEqual(honeypotFactor(detail), { id: "honeypot", severity: row.severity, sentence: sentenceFor(row) });
    });
  }
});

test("probe and transport failures are unknown and never read as safe", async (t) => {
  const failures = MATRIX.filter(row => row.probeFailure);
  assert.ok(failures.length >= 15, "the matrix keeps its probe and transport failures");
  for (const row of failures) {
    await t.test(label(row), () => {
      const detail = classify(row.reply, row.context);
      assert.deepEqual([detail.verdict, detail.honeypot, detail.sellable], ["unknown", null, false]);
      const factor = honeypotFactor(detail);
      assert.equal(factor.severity, null);
      assert.ok(factor.sentence.startsWith("the sell path could not be simulated: "), factor.sentence);
      assert.equal(readsAsSafe(detail), null);
    });
  }

  await t.test("any JSON-RPC error code or non-object reply gives no simulation value", () => {
    const codes = [-32700, -32600, -32601, -32602, -32603, -32001, -32002, -32003, -32004, -32005, -32007, -32009, -32014, -32015, -32016];
    const replies: unknown[] = [...codes.map(code => rpcError(code, "synthetic error " + code)), 0, 1, true, false, "", [], [{ value: { err: null } }]];
    for (const reply of replies) {
      const detail = classify(reply, sell(TOKEN, TOKEN));
      assert.deepEqual(detail, { verdict: "unknown", sellable: false, honeypot: null, reasons: [NO_VALUE] }, JSON.stringify(reply));
      assert.equal(readsAsSafe(detail), null);
    }
  });
});

test("no sell outcome reads as safe, with or without a context", async (t) => {
  for (const row of MATRIX) {
    await t.test(label(row), () => {
      const scoped = classify(row.reply, row.context);
      const unscoped = classify(row.reply);
      for (const detail of [scoped, unscoped]) {
        assert.equal(readsAsSafe(detail), null, JSON.stringify(detail));
        assert.ok(["ran-proceeds-unchecked", "reverts", "unknown"].includes(detail.verdict), detail.verdict);
        // A revert is always rated high; a run or a check without an answer is never rated.
        assert.equal(honeypotFactor(detail).severity, detail.verdict === "reverts" ? "high" : null);
      }
      // Without a context attribution can only weaken to "unattributed"; a revert never turns into
      // a run or an unknown, and a probe failure stays unknown. Code 1 is the probe's only when the
      // context shows it. Without one, a shortfall stays a high revert (N9).
      const shortfall = row.reason === SHORT;
      if (row.verdict === "reverts" || shortfall) assert.deepEqual([unscoped.verdict, unscoped.honeypot], ["reverts", "unattributed"]);
      if (row.probeFailure && !shortfall && row.reason !== "the simulated programs do not match the sell transaction") assert.equal(unscoped.verdict, "unknown");
    });
  }
});
