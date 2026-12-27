/**
 * Dry-run record (rehearsal dry run) tested on recorded devnet replies and on synthetic ones.
 *
 * RECORDED: three simulateTransaction replies from the public Solana devnet RPC endpoint.
 * They were read on 18 Dec 2026 at 22:32 UTC, with no key.
 * A genesis hash check came first.
 * The node ran solana-core 4.5.0, feature set 1114245175.
 * Each original request sent RECORDED_CONFIG without `innerInstructions: true`; `innerInstructions: true`
 * was added later to simulationReadConfig and is tested alongside synthetic parsed CPI fixtures below.
 * Each message was legacy and unsigned: one zero signature, as sigVerify false allows.
 * Its blockhash came from slot 534571907.
 * The fee payer is the capped rehearsal wallet. Its address is public and pinned in the rehearsal script.
 * RECIPIENT is the base58 of sha256("bark devnet-18 dry-run recipient"). No one holds its key.
 *
 * - succeeded: limit 100,000 units at 1,000 micro-lamports per unit.
 *   It creates the recipient's wSOL token account (CreateIdempotent).
 *   Then it sends the recipient 1,000,000 lamports.
 * - failed: the same message, with a transfer of 1,000,000,000,000 lamports (Custom 1).
 * - dropped: the succeeded message with an unknown blockhash (BlockhashNotFound).
 *
 * Message digests: sha256, first and last 8 hex characters.
 * - succeeded: edf831a1...e36cae9b.
 * - failed: d93d3e10...dc3ada6c.
 * - dropped: 1dfe4087...464c29c1.
 *
 * Every field of each reply is kept verbatim, with two synthetic edits:
 * 1. The token account's data (165 bytes as base64) is replaced by an empty string.
 * 2. On succeeded/failed replies, `innerInstructions` (originally `null` because the 18 Dec capture omitted
 *    `innerInstructions: true`) is populated with synthetic parsed CPI records matching the recorded logs.
 * The reader never reads account data, and `space` stays.
 * rentEpoch is u64::MAX, which JSON.parse reads as 2 ** 64.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fromHex } from "../src/bytes.js";
import type { TopLevelInstruction } from "../src/compute-budget.js";
import {
  SIMULATED_NOT_PROOF, readSimulationDryRun, simulationReadConfig,
  type DryRunReason, type SimulatedPayerDelta, type SimulationDryRun, type SimulationError, type SimulationReadInput,
} from "../src/simulation-read.js";

const PAYER = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
const ATA_ACCOUNT = "Hv9t4eYH78mLhoyUVFrXKKmT7XNwe2FdyQgpaoE81W53";
const RECIPIENT = "FCTVKJZ51LBmffszDTKnjFZ4FgUvkPJRnGZWDd6zLS5q";
const WSOL = "So11111111111111111111111111111111111111112";
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const STAKE = "Stake11111111111111111111111111111111111111";
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

/** The rehearsal's admitted programs (spec S2), with no venue program. */
const PLAN = [SYSTEM, TOKEN, TOKEN_2022, ATA, COMPUTE_BUDGET];
/** The addresses each recorded request listed under `accounts`. */
const REQUESTED = [PAYER, ATA_ACCOUNT, RECIPIENT];
/** Expected simulateTransaction config (recorded fields plus synthetic innerInstructions: true addition). */
const RECORDED_CONFIG = {
  encoding: "base64",
  sigVerify: false,
  replaceRecentBlockhash: false,
  commitment: "confirmed",
  innerInstructions: true,
  accounts: { encoding: "base64", addresses: [PAYER, ATA_ACCOUNT, RECIPIENT] },
};

const LOGS_UNAVAILABLE = "program logs unavailable: invoked programs unknown";
const LOGS_EMPTY = "program logs empty: invoked programs unknown";
const LOGS_UNREADABLE = "program logs unreadable: invoked programs unknown";
const LOGS_TRUNCATED = "program logs truncated: invoked programs unknown";
const LOGS_NO_PROGRAM = "program logs name no program: invoked programs unknown";
const LOGS_INCOMPLETE = "program logs incomplete: invoked programs unknown";
const LOGS_OTHER_MESSAGE = "program logs do not match the message or its outcome: invoked programs unknown";
const INNER_UNAVAILABLE = "inner instructions unavailable: CPI completeness unknown";
const INNER_MISMATCH = "inner instructions do not match program logs: CPI completeness unknown";
const NO_SLOT = "the reply has no context slot";
const NO_VALUE = "the reply has no simulation value";
const NO_ERR = "the reply has no err field: success is never assumed";
const ERR_UNREADABLE = "the transaction error is unreadable";
const ERR_INSTRUCTION = "the error names an instruction the message lacks";
const REPLACED_BLOCKHASH = "the node replaced the message's blockhash";
const UNITS_UNREADABLE = "units consumed not reported or unreadable";
const LIMIT_UNKNOWN = "the message's compute-unit limit is unknown";
const UNITS_ABOVE_LIMIT = "units consumed exceed the message's compute-unit limit";
const ACCOUNTS_UNREADABLE = "post-simulation accounts not reported or unreadable";
const BALANCES_UNREADABLE = "lamport balances not reported or unreadable";
const FEE_UNREADABLE = "the reported fee is unreadable";
const NO_FEE = "a simulation that executed reports no fee";
const DROPPED_WITH_FEE = "a dropped simulation reports a fee";
const NOT_CONSERVED = "lamports not conserved: the deltas do not match the fee";
const FAILED_BEYOND_FEE = "a failed simulation shows balance changes beyond its fee";
const PAYER_MISMATCH = "the payer's account and post balance disagree";

interface AccountJson {
  data: [string, "base64"];
  executable: boolean;
  lamports: number;
  owner: string;
  rentEpoch: number;
  space: number;
}

/** A simulateTransaction result as JSON.parse returns it. */
interface ReplyJson {
  context: { apiVersion: string; slot: number };
  value: {
    accounts: Array<AccountJson | null> | null;
    err: unknown;
    fee: number | null;
    innerInstructions: Array<{ index: number; instructions: Array<Record<string, unknown>> }> | null;
    loadedAccountsDataSize: number;
    loadedAddresses: { readonly: string[]; writable: string[] };
    logs: string[];
    postBalances: number[];
    postTokenBalances: unknown[];
    preBalances: number[];
    preTokenBalances: unknown[];
    replacementBlockhash: null;
    returnData: null;
    unitsConsumed: number;
  };
}

/** Recorded lines 0-20 of both executed runs. They hold two Compute Budget instructions, then CreateIdempotent. */
const EXECUTED_LOGS: readonly string[] = [
  "Program ComputeBudget111111111111111111111111111111 invoke [1]",
  "Program ComputeBudget111111111111111111111111111111 success",
  "Program ComputeBudget111111111111111111111111111111 invoke [1]",
  "Program ComputeBudget111111111111111111111111111111 success",
  "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
  "Program log: CreateIdempotent",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 179 of 92772 compute units",
  "Program return: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA pQAAAAAAAAA=",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
  "Program 11111111111111111111111111111111 invoke [2]",
  "Program 11111111111111111111111111111111 success",
  "Program log: Initialize the associated token account",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 37 of 87683 compute units",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 229 of 85221 compute units",
  "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
  "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 15012 of 99700 compute units",
  "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
];
const SUCCEEDED_LOGS: readonly string[] = [
  ...EXECUTED_LOGS,
  "Program 11111111111111111111111111111111 invoke [1]",
  "Program 11111111111111111111111111111111 success",
];
const FAILED_LOGS: readonly string[] = [
  ...EXECUTED_LOGS,
  "Program 11111111111111111111111111111111 invoke [1]",
  "Transfer: insufficient lamports 4999240425, need 1000000000000",
  "Program 11111111111111111111111111111111 failed: custom program error: 0x1",
];
/** Cuts at these lines fall between top-level instructions. */
const BETWEEN_INSTRUCTIONS = [2, 4, 21];

/** Lamports of the five accounts no instruction writes: the wSOL mint, then four programs. */
const UNWRITTEN = [1_512_439_952_450, 1, 20_518_277_857, 5_938_070_540, 1];

/**
 * Synthetic parsed innerInstructions layered onto the recorded replies (which had innerInstructions: null
 * because the original devnet capture omitted innerInstructions: true). Mirrors Agave default jsonParsed CPI shape.
 */
function executedInnerInstructions(): Array<{ index: number; instructions: Array<Record<string, unknown>> }> {
  return [{
    index: 2,
    instructions: [
      { program: "spl-token", programId: TOKEN, parsed: { type: "getAccountDataSize", info: { mint: WSOL } }, stackHeight: 2 },
      { program: "system", programId: SYSTEM, parsed: { type: "createAccount", info: { source: PAYER, newAccount: ATA_ACCOUNT } }, stackHeight: 2 },
      { program: "spl-token", programId: TOKEN, parsed: { type: "initializeImmutableOwner", info: { account: ATA_ACCOUNT } }, stackHeight: 2 },
      { program: "spl-token", programId: TOKEN, parsed: { type: "initializeAccount3", info: { account: ATA_ACCOUNT, mint: WSOL, owner: RECIPIENT } }, stackHeight: 2 },
    ],
  }];
}

function account(lamports: number, owner: string, space: number): AccountJson {
  return { data: ["", "base64"], executable: false, lamports, owner, rentEpoch: 2 ** 64, space };
}

function succeededReply(): ReplyJson {
  return {
    context: { apiVersion: "4.5.0", slot: 534_571_908 },
    value: {
      accounts: [account(4_998_240_425, SYSTEM, 0), account(754_475, TOKEN, 165), account(1_000_000, SYSTEM, 0)],
      err: null,
      fee: 5100,
      innerInstructions: executedInnerInstructions(),
      loadedAccountsDataSize: 214_279,
      loadedAddresses: { readonly: [], writable: [] },
      logs: [...SUCCEEDED_LOGS],
      postBalances: [4_998_240_425, 754_475, 1_000_000, ...UNWRITTEN],
      postTokenBalances: [{
        accountIndex: 1, mint: WSOL, owner: RECIPIENT, programId: TOKEN,
        uiTokenAmount: { amount: "0", decimals: 9, uiAmount: 0, uiAmountString: "0" },
      }],
      preBalances: [5_000_000_000, 0, 0, ...UNWRITTEN],
      preTokenBalances: [],
      replacementBlockhash: null,
      returnData: null,
      unitsConsumed: 15_462,
    },
  };
}

function failedReply(): ReplyJson {
  return {
    context: { apiVersion: "4.5.0", slot: 534_571_913 },
    value: {
      accounts: [null, null, null],
      err: { InstructionError: [3, { Custom: 1 }] },
      fee: 5100,
      innerInstructions: executedInnerInstructions(),
      loadedAccountsDataSize: 214_279,
      loadedAddresses: { readonly: [], writable: [] },
      logs: [...FAILED_LOGS],
      postBalances: [4_999_994_900, 0, 0, ...UNWRITTEN],
      postTokenBalances: [],
      preBalances: [5_000_000_000, 0, 0, ...UNWRITTEN],
      preTokenBalances: [],
      replacementBlockhash: null,
      returnData: null,
      unitsConsumed: 15_462,
    },
  };
}

function droppedReply(): ReplyJson {
  return {
    context: { apiVersion: "4.5.0", slot: 534_571_921 },
    value: {
      accounts: [null, null, null],
      err: "BlockhashNotFound",
      fee: null,
      innerInstructions: null,
      loadedAccountsDataSize: 0,
      loadedAddresses: { readonly: [], writable: [] },
      logs: [],
      postBalances: [5_000_000_000, 0, 0, ...UNWRITTEN],
      postTokenBalances: [],
      preBalances: [5_000_000_000, 0, 0, ...UNWRITTEN],
      preTokenBalances: [],
      replacementBlockhash: null,
      returnData: null,
      unitsConsumed: 0,
    },
  };
}

/** Synthetic: a System transfer of 1,000,000 lamports from PAYER to RECIPIENT. The fee is 5,000. */
function transferReply(): ReplyJson {
  return {
    context: { apiVersion: "4.5.0", slot: 1_000 },
    value: {
      accounts: [account(4_998_995_000, SYSTEM, 0), account(1_000_000, SYSTEM, 0)],
      err: null,
      fee: 5_000,
      innerInstructions: [],
      loadedAccountsDataSize: 0,
      loadedAddresses: { readonly: [], writable: [] },
      logs: ["Program 11111111111111111111111111111111 invoke [1]", "Program 11111111111111111111111111111111 success"],
      postBalances: [4_998_995_000, 1_000_000, 1],
      postTokenBalances: [],
      preBalances: [5_000_000_000, 0, 1],
      preTokenBalances: [],
      replacementBlockhash: null,
      returnData: null,
      unitsConsumed: 150,
    },
  };
}

/** The recorded message's instructions; only the transfer's data differs between runs. */
function recordedMessage(transferHex: string): TopLevelInstruction[] {
  return [
    { programId: COMPUTE_BUDGET, data: fromHex("02a0860100") }, // SetComputeUnitLimit 100,000
    { programId: COMPUTE_BUDGET, data: fromHex("03e803000000000000") }, // SetComputeUnitPrice 1,000
    { programId: ATA, data: fromHex("01") }, // CreateIdempotent
    { programId: SYSTEM, data: fromHex(transferHex) }, // Transfer
  ];
}
const SUCCEEDED_MESSAGE = recordedMessage("0200000040420f0000000000");
const FAILED_MESSAGE = recordedMessage("020000000010a5d4e8000000");
const TRANSFER: TopLevelInstruction = { programId: SYSTEM, data: fromHex("0200000040420f0000000000") };

/** The reply with some value fields replaced. An undefined field stays, as undefined. */
function changed(reply: ReplyJson, fields: Record<string, unknown>): unknown {
  return { ...reply, value: { ...reply.value, ...fields } };
}

/** The reply without the named value fields. */
function without(reply: ReplyJson, ...names: string[]): unknown {
  const value: Record<string, unknown> = { ...reply.value };
  for (const name of names) delete value[name];
  return { ...reply, value };
}

function read(reply: unknown, change: Partial<SimulationReadInput> = {}): SimulationDryRun {
  return readSimulationDryRun({
    reply, payer: PAYER, instructions: SUCCEEDED_MESSAGE, programs: PLAN, accounts: REQUESTED, ...change,
  });
}

function evidence(text: string): DryRunReason {
  return { stop: { id: "S2", stopClass: "evidence" }, text };
}

function boundary(program: string): DryRunReason {
  return { stop: { id: "S2", stopClass: "boundary" }, text: "unknown program invoked: " + program };
}

function flag(text: string): DryRunReason {
  return { stop: null, text };
}

function payerDelta(deltaLamports: bigint | null, feeLamports: bigint | null): SimulatedPayerDelta {
  return { address: PAYER, deltaLamports, feeLamports, label: "simulated, not proof" };
}

function invoked(program: string, depth: number): string {
  return "Program " + program + " invoke [" + depth + "]";
}

function closed(program: string): string {
  return "Program " + program + " success";
}

const SUCCEEDED_RECORD: SimulationDryRun = {
  evidence: "simulated, not proof",
  disposition: "succeeded",
  contextSlot: 534_571_908,
  outcome: "succeeded",
  error: null,
  programs: [COMPUTE_BUDGET, ATA, TOKEN, SYSTEM],
  unadmittedPrograms: [],
  computeUnits: { consumed: 15_462, limit: 100_000, aboveLimit: false },
  payer: payerDelta(-1_759_575n, 5_100n),
  accounts: [
    { address: PAYER, exists: true, lamports: 4_998_240_425n, owner: SYSTEM, executable: false },
    { address: ATA_ACCOUNT, exists: true, lamports: 754_475n, owner: TOKEN, executable: false },
    { address: RECIPIENT, exists: true, lamports: 1_000_000n, owner: SYSTEM, executable: false },
  ],
  reasons: [],
};

const FAILED_RECORD: SimulationDryRun = {
  evidence: "simulated, not proof",
  disposition: "failed",
  contextSlot: 534_571_913,
  outcome: "failed",
  error: { name: "InstructionError", instruction: 3, program: SYSTEM, detail: "Custom", customCode: 1 },
  programs: [COMPUTE_BUDGET, ATA, TOKEN, SYSTEM],
  unadmittedPrograms: [],
  computeUnits: { consumed: 15_462, limit: 100_000, aboveLimit: false },
  payer: payerDelta(-5_100n, 5_100n),
  accounts: null,
  reasons: [],
};

const DROPPED_RECORD: SimulationDryRun = {
  evidence: "simulated, not proof",
  disposition: "stop",
  contextSlot: 534_571_921,
  outcome: "failed",
  error: { name: "BlockhashNotFound", instruction: null, program: null, detail: null, customCode: null },
  programs: null,
  unadmittedPrograms: null,
  computeUnits: { consumed: 0, limit: 100_000, aboveLimit: false },
  payer: payerDelta(0n, null),
  accounts: null,
  reasons: [evidence(LOGS_EMPTY)],
};

/** A damaged trace: no program list, and a stop. */
function cutRecord(record: SimulationDryRun, reasons: DryRunReason[]): SimulationDryRun {
  // An unknown outcome (missing, malformed or out-of-range err) never publishes a payer delta.
  const payer = record.outcome === "unknown" ? { ...record.payer, deltaLamports: null } : record.payer;
  return { ...record, disposition: "stop", programs: null, unadmittedPrograms: null, reasons, payer };
}

/** An executed run whose program logs are unusable reports no payer delta. */
function cutRecordNoDelta(record: SimulationDryRun, reasons: DryRunReason[]): SimulationDryRun {
  return { ...cutRecord(record, reasons), payer: { ...record.payer, deltaLamports: null } };
}

test("recorded success: programs, units and payer delta, all simulated", () => {
  const record = read(succeededReply());
  assert.deepEqual(record, SUCCEEDED_RECORD);
  // The same delta, worked out from the message and the reply.
  const baseFee = 5_000n; // one signature.
  const priorityFee = (1_000n * 100_000n + 999_999n) / 1_000_000n; // price times limit, rounded up.
  const newAccount = 754_475n; // the new token account's lamports, from the reply.
  assert.equal(record.payer.feeLamports, baseFee + priorityFee);
  assert.equal(record.payer.deltaLamports, -(baseFee + priorityFee + newAccount + 1_000_000n));
  assert.equal(record.payer.label, SIMULATED_NOT_PROOF);
  assert.equal(SIMULATED_NOT_PROOF, "simulated, not proof");
});

test("recorded program error: the failing instruction and program are named", () => {
  const record = read(failedReply(), { instructions: FAILED_MESSAGE });
  assert.deepEqual(record, FAILED_RECORD);
  // A failed run keeps only its fee.
  assert.equal(record.payer.deltaLamports, -5_100n);
});

test("recorded dropped run: empty logs leave programs unknown, a stop", () => {
  assert.deepEqual(read(droppedReply()), DROPPED_RECORD);
});

test("truncated logs stop (S2 evidence), wherever the marker sits", () => {
  for (let cut = 0; cut <= SUCCEEDED_LOGS.length; cut += 1) {
    const logs = [...SUCCEEDED_LOGS.slice(0, cut), "Log truncated"];
    assert.deepEqual(read(changed(succeededReply(), { logs })), cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(LOGS_TRUNCATED)]),
      "cut at " + cut);
  }
  const inside = [...SUCCEEDED_LOGS.slice(0, 10), "Log truncated", ...SUCCEEDED_LOGS.slice(10)];
  assert.deepEqual(read(changed(succeededReply(), { logs: inside })).reasons, [evidence(LOGS_TRUNCATED)]);
  assert.equal(read(changed(succeededReply(), { logs: inside })).payer.deltaLamports, null);
  const failed = read(changed(failedReply(), { logs: [...FAILED_LOGS.slice(0, 22), "Log truncated"] }),
    { instructions: FAILED_MESSAGE });
  assert.deepEqual(failed, cutRecordNoDelta(FAILED_RECORD, [evidence(LOGS_TRUNCATED)]));
});

test("a truncated trace cannot hide an outside program it names", () => {
  const plan = PLAN.filter((program) => program !== TOKEN);
  // This cut falls inside the first Token CPI.
  const inside = read(changed(succeededReply(), { logs: [...SUCCEEDED_LOGS.slice(0, 8), "Log truncated"] }),
    { programs: plan });
  assert.deepEqual(inside, cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(LOGS_TRUNCATED), boundary(TOKEN)]));
  // A cut before that CPI still catches Token via innerInstructions; with innerInstructions absent, only truncation stops.
  const beforeWithInner = read(changed(succeededReply(), { logs: [...SUCCEEDED_LOGS.slice(0, 6), "Log truncated"] }),
    { programs: plan });
  assert.deepEqual(beforeWithInner.reasons, [evidence(LOGS_TRUNCATED), boundary(TOKEN)]);
  const beforeNoInner = read(changed(succeededReply(), { logs: [...SUCCEEDED_LOGS.slice(0, 6), "Log truncated"], innerInstructions: null }),
    { programs: plan });
  assert.deepEqual(beforeNoInner.reasons, [evidence(LOGS_TRUNCATED)]);
  // A badly nested trace is checked the same way.
  const nested = read(changed(succeededReply(), { logs: SUCCEEDED_LOGS.filter((_, at) => at !== 0) }),
    { programs: plan });
  assert.deepEqual(nested.reasons, [evidence(LOGS_INCOMPLETE), boundary(TOKEN)]);
  assert.equal(nested.unadmittedPrograms, null);
});

test("every silent cut of the recorded logs stops, never succeeds", () => {
  const runs: Array<[string, () => ReplyJson, TopLevelInstruction[]]> = [
    ["succeeded", succeededReply, SUCCEEDED_MESSAGE],
    ["failed", failedReply, FAILED_MESSAGE],
  ];
  // An unknown outcome adds its reason first. The stop stays the same.
  const outcomes: Array<[string, (reply: ReplyJson) => unknown, DryRunReason[]]> = [
    ["as reported", (reply) => reply, []],
    ["no err field", (reply) => without(reply, "err"), [flag(NO_ERR)]],
    ["an unreadable err", (reply) => changed(reply, { err: "not a name" }), [flag(ERR_UNREADABLE)]],
    ["an err past the message", (reply) => changed(reply, { err: { InstructionError: [4, { Custom: 1 }] } }),
      [flag(ERR_INSTRUCTION)]],
  ];
  for (const [name, reply, instructions] of runs) {
    const lines = reply().value.logs;
    for (let cut = 0; cut < lines.length; cut += 1) {
      const text = cut === 0 ? LOGS_EMPTY : BETWEEN_INSTRUCTIONS.includes(cut) ? LOGS_OTHER_MESSAGE : LOGS_INCOMPLETE;
      for (const [outcome, change, first] of outcomes) {
        const cutReply = reply();
        cutReply.value.logs = lines.slice(0, cut);
        const record = read(change(cutReply), { instructions });
        const label = name + ", " + outcome + ", cut at " + cut;
        assert.deepEqual(record.reasons, [...first, evidence(text)], label);
        assert.equal(record.disposition, "stop", label);
        assert.equal(record.programs, null, label);
        assert.equal(record.unadmittedPrograms, null, label);
      }
    }
  }
  // This cut hides Token, which the plan does not admit.
  const hidden = succeededReply();
  hidden.value.logs = SUCCEEDED_LOGS.slice(0, 4);
  assert.deepEqual(read(without(hidden, "err"), { programs: PLAN.filter((program) => program !== TOKEN) }), {
    ...cutRecordNoDelta(SUCCEEDED_RECORD, [flag(NO_ERR), evidence(LOGS_OTHER_MESSAGE), boundary(TOKEN)]), outcome: "unknown", accounts: null,
  });
});

test("dropping an invoke or close line stops; other lines change nothing", () => {
  const structural = /^Program \S+ (?:invoke \[\d\]|success)$/;
  let stops = 0;
  for (let at = 0; at < SUCCEEDED_LOGS.length; at += 1) {
    const record = read(changed(succeededReply(), { logs: SUCCEEDED_LOGS.filter((_, index) => index !== at) }));
    if (structural.test(SUCCEEDED_LOGS[at]!)) {
      stops += 1;
      assert.deepEqual(record, cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(LOGS_INCOMPLETE)]), "line " + at);
    } else {
      assert.deepEqual(record, SUCCEEDED_RECORD, "line " + at);
    }
  }
  assert.equal(stops, 16);
});

test("an unknown CPI program is named and stops (S2 boundary)", () => {
  const plan = PLAN.filter((program) => program !== TOKEN);
  // No top-level instruction names Token: it runs only through CPI.
  assert.ok(SUCCEEDED_MESSAGE.every((instruction) => instruction.programId !== TOKEN));
  const record = read(succeededReply(), { programs: plan });
  assert.deepEqual(record, {
    ...SUCCEEDED_RECORD, disposition: "stop", unadmittedPrograms: [TOKEN], reasons: [boundary(TOKEN)],
  });
  const failed = read(failedReply(), { instructions: FAILED_MESSAGE, programs: plan });
  assert.deepEqual(failed, {
    ...FAILED_RECORD, disposition: "stop", unadmittedPrograms: [TOKEN], reasons: [boundary(TOKEN)],
  });
});

test("deeper unknown CPI programs are named once, in first-invoked order", () => {
  const logs = [...SUCCEEDED_LOGS];
  // Spliced from the end, so earlier line numbers stay put.
  logs.splice(19, 0, invoked(MEMO, 2), closed(MEMO));
  logs.splice(16, 0, invoked(METADATA, 2), closed(METADATA));
  logs.splice(7, 0, invoked(MEMO, 3), "Program log: Memo (len 2)", closed(MEMO));
  const innerInstructions = [{
    index: 2,
    instructions: [
      { programId: TOKEN, parsed: { type: "getAccountDataSize" }, stackHeight: 2 },
      { programId: MEMO, parsed: "m1", stackHeight: 3 },
      { programId: SYSTEM, parsed: { type: "createAccount" }, stackHeight: 2 },
      { programId: TOKEN, parsed: { type: "initializeImmutableOwner" }, stackHeight: 2 },
      { programId: METADATA, accounts: [], data: "md", stackHeight: 2 },
      { programId: TOKEN, parsed: { type: "initializeAccount3" }, stackHeight: 2 },
      { programId: MEMO, parsed: "m2", stackHeight: 2 },
    ],
  }];
  const record = read(changed(succeededReply(), { logs, innerInstructions }));
  assert.deepEqual(record, {
    ...SUCCEEDED_RECORD,
    disposition: "stop",
    programs: [COMPUTE_BUDGET, ATA, TOKEN, MEMO, SYSTEM, METADATA],
    unadmittedPrograms: [MEMO, METADATA],
    reasons: [boundary(MEMO), boundary(METADATA)],
  });
  // Admitted, the same trace is clean.
  const admitted = read(changed(succeededReply(), { logs, innerInstructions }), { programs: [...PLAN, MEMO, METADATA] });
  assert.equal(admitted.disposition, "succeeded");
  assert.deepEqual(admitted.unadmittedPrograms, []);
});

test("a missing or unreadable context slot gives disposition unknown", () => {
  const expected = { ...SUCCEEDED_RECORD, contextSlot: null, disposition: "unknown", reasons: [flag(NO_SLOT)] };
  const value = succeededReply().value;
  const replies: Array<[string, unknown]> = [
    ["no context", { value }],
    ["context null", { context: null, value }],
    ["no slot", { context: { apiVersion: "4.5.0" }, value }],
    ["slot as text", { context: { slot: "534571908" }, value }],
    ["negative slot", { context: { slot: -1 }, value }],
    ["fractional slot", { context: { slot: 1.5 }, value }],
    ["slot past 2^53 - 1", { context: { slot: 2 ** 53 }, value }],
  ];
  for (const [label, reply] of replies) assert.deepEqual(read(reply), expected, label);
  // A slot of 0 is still a slot.
  assert.equal(read({ context: { slot: 0 }, value }).contextSlot, 0);
});

test("units above the message's compute-unit limit are flagged", () => {
  const above = read(changed(succeededReply(), { unitsConsumed: 100_001 }));
  assert.deepEqual(above, {
    ...SUCCEEDED_RECORD,
    disposition: "unknown",
    computeUnits: { consumed: 100_001, limit: 100_000, aboveLimit: true },
    payer: { ...SUCCEEDED_RECORD.payer, deltaLamports: null },
    reasons: [flag(UNITS_ABOVE_LIMIT)],
  });
  const atLimit = read(changed(succeededReply(), { unitsConsumed: 100_000 }));
  assert.deepEqual(atLimit, { ...SUCCEEDED_RECORD, computeUnits: { consumed: 100_000, limit: 100_000, aboveLimit: false } });
  for (const unitsConsumed of [undefined, null, -1, 1.5, "15462", 2 ** 53]) {
    const record = read(changed(succeededReply(), { unitsConsumed }));
    assert.deepEqual(record, {
      ...SUCCEEDED_RECORD,
      disposition: "unknown",
      computeUnits: { consumed: null, limit: 100_000, aboveLimit: null },
      reasons: [flag(UNITS_UNREADABLE)],
    }, String(unitsConsumed));
  }
});

test("without a limit instruction the default limit applies", () => {
  const input = { instructions: [TRANSFER], accounts: [PAYER, RECIPIENT] };
  // One builtin instruction: 3,000 units.
  const within = read(transferReply(), input);
  assert.deepEqual(within.computeUnits, { consumed: 150, limit: 3_000, aboveLimit: false });
  assert.equal(within.disposition, "succeeded");
  assert.deepEqual(within.programs, [SYSTEM]);
  assert.deepEqual(within.payer, payerDelta(-1_005_000n, 5_000n));
  const above = read(changed(transferReply(), { unitsConsumed: 3_001 }), input);
  assert.deepEqual(above.computeUnits, { consumed: 3_001, limit: 3_000, aboveLimit: true });
  assert.deepEqual(above.reasons, [flag(UNITS_ABOVE_LIMIT)]);
  assert.equal(above.disposition, "unknown");
});

test("a refused or unread compute budget leaves the limit unknown", () => {
  const limit = SUCCEEDED_MESSAGE[0]!;
  // Each message below logs one more Compute Budget instruction.
  const logs = [invoked(COMPUTE_BUDGET, 1), closed(COMPUTE_BUDGET), ...SUCCEEDED_LOGS];
  const shiftedInner = [{ ...executedInnerInstructions()[0]!, index: 3 }];
  const unread = read(changed(succeededReply(), { logs, innerInstructions: shiftedInner }), {
    instructions: [{ programId: COMPUTE_BUDGET, data: fromHex("09") }, ...SUCCEEDED_MESSAGE],
  });
  assert.deepEqual(unread, {
    ...SUCCEEDED_RECORD,
    disposition: "unknown",
    computeUnits: { consumed: 15_462, limit: null, aboveLimit: null },
    reasons: [flag(LIMIT_UNKNOWN)],
  });
  const refused = read(changed(succeededReply(), { logs, innerInstructions: shiftedInner }), {
    instructions: [limit, ...SUCCEEDED_MESSAGE],
  });
  assert.deepEqual(refused, {
    ...SUCCEEDED_RECORD,
    payer: { ...SUCCEEDED_RECORD.payer, deltaLamports: null },
    disposition: "stop",
    programs: null,
    unadmittedPrograms: null,
    computeUnits: { consumed: 15_462, limit: null, aboveLimit: null },
    reasons: [evidence(LOGS_OTHER_MESSAGE), flag(LIMIT_UNKNOWN)],
  });
  const messages: Array<[string, TopLevelInstruction[]]> = [["a second limit instruction", [limit, ...SUCCEEDED_MESSAGE]]];
  // The default limit for stake depends on whether stake has migrated. The caller did not say.
  const stake = read(changed(transferReply(), { logs: [invoked(STAKE, 1), closed(STAKE)] }), {
    instructions: [{ programId: STAKE, data: fromHex("02000000") }], programs: [...PLAN, STAKE], accounts: [PAYER, RECIPIENT],
  });
  assert.deepEqual(stake.computeUnits, { consumed: 150, limit: null, aboveLimit: null });
  assert.deepEqual(stake.reasons, [flag(LIMIT_UNKNOWN)]);
  // With no simulation value, the unknown limit is still reported.
  const empty = read({ context: { slot: 1 }, value: null }, { instructions: messages[0]![1] });
  assert.deepEqual(empty.reasons, [flag(NO_VALUE), evidence(LOGS_UNAVAILABLE), flag(LIMIT_UNKNOWN)]);
});

test("the payer delta needs readable balances that sum to the fee", () => {
  const unreadable: Array<[string, Record<string, unknown>]> = [
    ["no pre balances", { preBalances: undefined }],
    ["post balances null", { postBalances: null }],
    ["empty lists", { preBalances: [], postBalances: [] }],
    ["lists of unequal length", { postBalances: [4_998_240_425, 754_475, 1_000_000] }],
    ["a balance past 2^53 - 1", { preBalances: [2 ** 53, 0, 0, ...UNWRITTEN] }],
    ["a negative balance", { postBalances: [-1, 754_475, 1_000_000, ...UNWRITTEN] }],
    ["a balance as text", { preBalances: ["5000000000", 0, 0, ...UNWRITTEN] }],
  ];
  for (const [label, fields] of unreadable) {
    assert.deepEqual(read(changed(succeededReply(), fields)), {
      ...SUCCEEDED_RECORD, disposition: "unknown", payer: payerDelta(null, 5_100n), reasons: [flag(BALANCES_UNREADABLE)],
    }, label);
  }
  const notConserved: Array<[string, ReplyJson]> = [];
  const extra = succeededReply();
  extra.value.postBalances[2]! += 1;
  notConserved.push(["a lamport from nowhere", extra]);
  const fee = succeededReply();
  fee.value.fee = 5_000;
  notConserved.push(["a fee the balances do not show", fee]);
  for (const [label, reply] of notConserved) {
    const record = read(reply);
    assert.equal(record.payer.deltaLamports, null, label);
    assert.deepEqual(record.reasons, [flag(NOT_CONSERVED)], label);
    assert.equal(record.disposition, "unknown", label);
  }
});

test("a fee must be readable; an executed run must report one", () => {
  for (const fee of ["5100", -1, 1.5, 2 ** 53, true]) {
    assert.deepEqual(read(changed(succeededReply(), { fee })), {
      ...SUCCEEDED_RECORD, disposition: "unknown", payer: payerDelta(null, null), reasons: [flag(FEE_UNREADABLE)],
    }, String(fee));
  }
  for (const reply of [changed(succeededReply(), { fee: null }), without(succeededReply(), "fee")]) {
    assert.deepEqual(read(reply), {
      ...SUCCEEDED_RECORD, disposition: "unknown", payer: payerDelta(null, null), reasons: [flag(NO_FEE)],
    });
  }
  const failed = read(changed(failedReply(), { fee: null }), { instructions: FAILED_MESSAGE });
  assert.deepEqual(failed, { ...FAILED_RECORD, disposition: "unknown", payer: payerDelta(null, null), reasons: [flag(NO_FEE)] });
});

test("a run that never executed may charge a fee, never more", () => {
  // Fees only: the fee is charged, nothing runs, and the logs are empty.
  const feesOnly = droppedReply();
  feesOnly.value.err = "ProgramAccountNotFound";
  feesOnly.value.fee = 5_000;
  feesOnly.value.postBalances[0] = 4_999_995_000;
  assert.deepEqual(read(feesOnly), {
    ...DROPPED_RECORD,
    error: { name: "ProgramAccountNotFound", instruction: null, program: null, detail: null, customCode: null },
    payer: payerDelta(-5_000n, 5_000n),
  });
  // A dropped run reports no fee, so any debit breaks conservation.
  const debited = droppedReply();
  debited.value.postBalances[0] = 4_999_995_000;
  const record = read(debited);
  assert.deepEqual(record.payer, payerDelta(null, null));
  assert.deepEqual(record.reasons, [evidence(LOGS_EMPTY), flag(NOT_CONSERVED)]);
});

test("the payer's reported account must agree with its post balance", () => {
  const lower = succeededReply();
  lower.value.accounts![0]!.lamports -= 1;
  const absent = succeededReply();
  absent.value.accounts![0] = null;
  for (const [label, reply] of [["one lamport less", lower], ["no account", absent]] as const) {
    const record = read(reply);
    assert.equal(record.payer.deltaLamports, null, label);
    assert.deepEqual(record.reasons, [flag(PAYER_MISMATCH)], label);
    assert.equal(record.disposition, "unknown", label);
  }
  // One lamport moved from the payer to the recipient. The sum holds; the cross-check does not.
  const moved = succeededReply();
  moved.value.postBalances[0]! -= 1;
  moved.value.postBalances[2]! += 1;
  assert.deepEqual(read(moved).reasons, [flag(PAYER_MISMATCH)]);
  // With the payer not requested, the balances alone give the delta.
  const unrequested = succeededReply();
  unrequested.value.accounts = unrequested.value.accounts!.slice(1);
  const record = read(unrequested, { accounts: [ATA_ACCOUNT, RECIPIENT] });
  assert.deepEqual(record, { ...SUCCEEDED_RECORD, accounts: SUCCEEDED_RECORD.accounts!.slice(1) });
});

test("errors map to a name, the instruction, its program and code", () => {
  const failing = (cause: unknown): unknown => ({ InstructionError: [3, cause] });
  const named = (detail: string, customCode: number | null): SimulationError =>
    ({ name: "InstructionError", instruction: 3, program: SYSTEM, detail, customCode });
  // The failing instruction's logged close changes together with the tested error value.
  const cases: Array<[unknown, SimulationError, string]> = [
    [failing({ Custom: 0 }), named("Custom", 0), "custom program error: 0x0"],
    [failing({ Custom: 0xffff_ffff }), named("Custom", 0xffff_ffff), "custom program error: 0xffffffff"],
    [failing("InsufficientFunds"), named("InsufficientFunds", null), "insufficient lamports 1, need 2"],
    [failing({ BorshIoError: "Unknown" }), named("BorshIoError", null), "Failed to serialize or deserialize account data: Unknown"],
  ];
  for (const [err, error, close] of cases) {
    const reply = changed(failedReply(), { err }) as ReplyJson;
    reply.value.logs = reply.value.logs.map((line) => line === "Program " + SYSTEM + " failed: custom program error: 0x1"
      ? "Program " + SYSTEM + " failed: " + close : line);
    assert.ok(reply.value.logs.some((line) => line.endsWith(close)), "fixture close " + close);
    assert.deepEqual(read(reply, { instructions: FAILED_MESSAGE }), { ...FAILED_RECORD, error },
      JSON.stringify(err));
  }
  // A transaction error after every instruction ran: success logs, and only the fee moved.
  const afterRun = succeededReply();
  afterRun.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  afterRun.value.accounts = [null, null, null];
  afterRun.value.postBalances = [4_999_994_900, 0, 0, ...UNWRITTEN];
  assert.deepEqual(read(afterRun), {
    ...FAILED_RECORD,
    contextSlot: 534_571_908,
    error: { name: "InsufficientFundsForRent", instruction: null, program: null, detail: null, customCode: null },
  });
});

test("an unreadable error leaves the outcome unknown, never succeeded", () => {
  const unreadable: unknown[] = [
    5, true, [], {}, { A: 1, B: 2 }, "not a name", "InstructionError", { lower: 1 },
    { InstructionError: 3 }, { InstructionError: [3] }, { InstructionError: [-1, "X"] }, { InstructionError: [1.5, "X"] },
    { InstructionError: [3, "Custom"] }, { InstructionError: [3, { Custom: -1 }] }, { InstructionError: [3, { Custom: 1.5 }] },
    { InstructionError: [3, { Custom: 0x1_0000_0000 }] }, { InstructionError: [3, { Custom: "1" }] },
    { InstructionError: [3, {}] }, { InstructionError: [3, "lower"] }, { InstructionError: [3, { Custom: 1 }], Extra: 1 },
  ];
  const unknownRecord = (text: string): SimulationDryRun =>
    ({ ...FAILED_RECORD, disposition: "unknown", outcome: "unknown", error: null, reasons: [flag(text)],
      payer: { ...FAILED_RECORD.payer, deltaLamports: null } });
  for (const err of unreadable) {
    assert.deepEqual(read(changed(failedReply(), { err }), { instructions: FAILED_MESSAGE }), unknownRecord(ERR_UNREADABLE),
      JSON.stringify(err));
  }
  const pastEnd = read(changed(failedReply(), { err: { InstructionError: [4, { Custom: 1 }] } }), { instructions: FAILED_MESSAGE });
  assert.deepEqual(pastEnd, unknownRecord(ERR_INSTRUCTION));
  for (const reply of [without(failedReply(), "err"), changed(failedReply(), { err: undefined })]) {
    assert.deepEqual(read(reply, { instructions: FAILED_MESSAGE }), unknownRecord(NO_ERR));
  }
  // The trace must be complete for some outcome. A failure shown last ends the run.
  const longer = [...FAILED_MESSAGE, TRANSFER];
  assert.deepEqual(read(without(failedReply(), "err"), { instructions: longer }), unknownRecord(NO_ERR));
  // Every instruction ran and none failed: complete for success.
  assert.deepEqual(read(without(succeededReply(), "err")), {
    ...SUCCEEDED_RECORD, disposition: "unknown", outcome: "unknown", accounts: null, reasons: [flag(NO_ERR)],
    payer: { ...SUCCEEDED_RECORD.payer, deltaLamports: null },
  });
  // No runtime runs an instruction after a failure.
  const afterFailure = failedReply();
  afterFailure.value.logs.push(invoked(SYSTEM, 1), closed(SYSTEM));
  const twoFailures = failedReply();
  twoFailures.value.logs[20] = "Program " + ATA + " failed: custom program error: 0x0";
  const traces: Array<[ReplyJson, TopLevelInstruction[]]> = [[afterFailure, longer], [twoFailures, FAILED_MESSAGE]];
  for (const [reply, instructions] of traces) {
    assert.deepEqual(read(without(reply, "err"), { instructions }), {
      ...cutRecordNoDelta(FAILED_RECORD, [flag(NO_ERR), evidence(LOGS_OTHER_MESSAGE)]), outcome: "unknown", error: null,
    });
  }
});

test("logs that contradict the reported error stop (S2 evidence)", () => {
  const stopped = (record: SimulationDryRun): DryRunReason[] => {
    assert.equal(record.disposition, "stop");
    assert.equal(record.programs, null);
    return record.reasons;
  };
  // Failure logs under err null. The failed run's null accounts contradict the payer's balance too.
  assert.deepEqual(stopped(read(changed(failedReply(), { err: null }), { instructions: FAILED_MESSAGE })),
    [evidence(LOGS_OTHER_MESSAGE), flag(PAYER_MISMATCH)]);
  // Success logs under an instruction error (and non-rolled-back transfer balances).
  assert.deepEqual(stopped(read(changed(succeededReply(), { err: { InstructionError: [3, { Custom: 1 }] } }))),
    [evidence(LOGS_OTHER_MESSAGE), flag(FAILED_BEYOND_FEE)]);
  // The error names an earlier instruction than the logs show failing.
  assert.deepEqual(stopped(read(changed(failedReply(), { err: { InstructionError: [2, { Custom: 1 }] } }),
    { instructions: FAILED_MESSAGE })), [evidence(LOGS_OTHER_MESSAGE)]);
  // A transaction error with logs comes after every instruction ran. None may fail.
  const afterRun = { InsufficientFundsForRent: { account_index: 2 } };
  assert.deepEqual(stopped(read(changed(failedReply(), { err: afterRun }), { instructions: FAILED_MESSAGE })),
    [evidence(LOGS_OTHER_MESSAGE)]);
});

test("logs from another message stop, even when well nested", () => {
  const reordered = [SUCCEEDED_MESSAGE[2]!, SUCCEEDED_MESSAGE[0]!, SUCCEEDED_MESSAGE[1]!, SUCCEEDED_MESSAGE[3]!];
  const shorter = SUCCEEDED_MESSAGE.slice(0, 3);
  for (const instructions of [reordered, shorter]) {
    assert.deepEqual(read(succeededReply(), { instructions }), cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(LOGS_OTHER_MESSAGE)]));
  }
  // With no err field, both still stop.
  for (const instructions of [reordered, shorter]) {
    assert.deepEqual(read(without(succeededReply(), "err"), { instructions }), {
      ...cutRecordNoDelta(SUCCEEDED_RECORD, [flag(NO_ERR), evidence(LOGS_OTHER_MESSAGE)]), outcome: "unknown", accounts: null,
    });
  }
  // So does a reordered failure trace.
  const failedOrder = [FAILED_MESSAGE[2]!, FAILED_MESSAGE[0]!, FAILED_MESSAGE[1]!, FAILED_MESSAGE[3]!];
  assert.deepEqual(read(without(failedReply(), "err"), { instructions: failedOrder }), {
    ...cutRecordNoDelta(FAILED_RECORD, [flag(NO_ERR), evidence(LOGS_OTHER_MESSAGE)]), outcome: "unknown", error: null,
  });
});

test("unavailable, unreadable or badly nested logs stop (S2 evidence)", () => {
  const replaced = (at: number, line: string): string[] => SUCCEEDED_LOGS.map((old, index) => (index === at ? line : old));
  const cases: Array<[string, unknown, string]> = [
    ["logs null", null, LOGS_UNAVAILABLE],
    ["logs as one text", SUCCEEDED_LOGS.join("\n"), LOGS_UNAVAILABLE],
    ["a line that is not text", [...SUCCEEDED_LOGS.slice(0, 4), 7, ...SUCCEEDED_LOGS.slice(4)], LOGS_UNREADABLE],
    ["a program of 33 bytes", replaced(0, invoked("1".repeat(33), 1)), LOGS_UNREADABLE],
    ["a depth that skips a level", replaced(6, invoked(TOKEN, 3)), LOGS_INCOMPLETE],
    ["a close for another program", replaced(9, closed(SYSTEM)), LOGS_INCOMPLETE],
    ["no invoke line at all", ["Program log: CreateIdempotent"], LOGS_NO_PROGRAM],
  ];
  for (const [label, logs, text] of cases) {
    assert.deepEqual(read(changed(succeededReply(), { logs })), cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(text)]), label);
  }
  assert.deepEqual(read(without(succeededReply(), "logs")), cutRecordNoDelta(SUCCEEDED_RECORD, [evidence(LOGS_UNAVAILABLE)]));
});

test("a top-level precompile is checked against the allowlist independently of logs", () => {
  const precompile: TopLevelInstruction = { programId: ED25519, data: fromHex("0000") }; // synthetic
  const accounts = [PAYER, RECIPIENT];
  // Unadmitted Ed25519 stops with S2 boundary even though precompiles emit no log lines.
  const unadmitted = read(transferReply(), { instructions: [precompile, TRANSFER], accounts });
  assert.equal(unadmitted.disposition, "stop");
  assert.deepEqual(unadmitted.programs, [SYSTEM]);
  assert.deepEqual(unadmitted.unadmittedPrograms, [ED25519]);
  assert.deepEqual(unadmitted.reasons, [boundary(ED25519)]);
  // Even when logs or simulation value are unavailable, unadmitted top-level programs still trigger S2 boundary.
  const noLogs = read(without(transferReply(), "logs"), { instructions: [precompile, TRANSFER], accounts });
  assert.equal(noLogs.disposition, "stop");
  assert.deepEqual(noLogs.reasons, [evidence(LOGS_UNAVAILABLE), boundary(ED25519)]);
  // When admitted, the precompile succeeds cleanly.
  const withEd25519 = [...PLAN, ED25519];
  const record = read(transferReply(), { instructions: [precompile, TRANSFER], accounts, programs: withEd25519 });
  assert.equal(record.disposition, "succeeded");
  assert.deepEqual(record.programs, [SYSTEM]);
  assert.deepEqual(record.reasons, []);
  // Two builtins at 3,000 units each.
  assert.equal(record.computeUnits.limit, 6_000);
  // A precompile fails after the transfer. Only the transfer logs, and only the fee moves.
  const failed = transferReply();
  failed.value.err = { InstructionError: [1, { Custom: 2 }] };
  failed.value.accounts = [null, null];
  failed.value.postBalances = [4_999_995_000, 0, 1];
  const failedRecord = read(failed, { instructions: [TRANSFER, precompile], accounts, programs: withEd25519 });
  assert.equal(failedRecord.disposition, "failed");
  assert.deepEqual(failedRecord.error, { name: "InstructionError", instruction: 1, program: ED25519, detail: "Custom", customCode: 2 });
  assert.deepEqual(failedRecord.programs, [SYSTEM]);
  assert.deepEqual(failedRecord.payer, payerDelta(-5_000n, 5_000n));
  // Without the error, a precompile failing midway looks like a cut.
  const midway = { instructions: [TRANSFER, precompile, TRANSFER], accounts, programs: withEd25519 };
  assert.equal(read(failed, midway).disposition, "failed");
  assert.deepEqual(read(without(failed, "err"), midway).reasons, [flag(NO_ERR), evidence(LOGS_OTHER_MESSAGE)]);
  // At the end, it hides nothing, so the trace is read.
  const atEnd = read(without(failed, "err"), { instructions: [TRANSFER, precompile], accounts, programs: withEd25519 });
  assert.deepEqual(atEnd.programs, [SYSTEM]);
  assert.deepEqual(atEnd.reasons, [flag(NO_ERR)]);
  // A trace showing the precompile running is not from this runtime.
  // It still names the precompile, which the plan does not admit.
  const logged = changed(transferReply(), { logs: [invoked(ED25519, 1), closed(ED25519), ...transferReply().value.logs] });
  assert.deepEqual(read(logged, { instructions: [precompile, TRANSFER], accounts }).reasons,
    [evidence(LOGS_OTHER_MESSAGE), boundary(ED25519)]);
  const admitted = read(logged, { instructions: [precompile, TRANSFER], accounts, programs: [...PLAN, ED25519] });
  assert.deepEqual(admitted.reasons, [evidence(LOGS_OTHER_MESSAGE)]);
});

test("post-simulation accounts: unreadable, absent or not requested", () => {
  const good = succeededReply().value.accounts!;
  const unreadable: Array<[string, unknown]> = [
    ["not reported", undefined],
    ["null", null],
    ["one entry short", good.slice(1)],
    ["lamports as text", [good[0], { ...good[1], lamports: "754475" }, good[2]]],
    ["an owner that is not an address", [good[0], { ...good[1], owner: "Token" }, good[2]]],
    ["executable as text", [good[0], good[1], { ...good[2], executable: "false" }]],
    ["an entry that is a list", [good[0], [], good[2]]],
  ];
  for (const [label, accounts] of unreadable) {
    // The balances still give the payer delta.
    assert.deepEqual(read(changed(succeededReply(), { accounts })), {
      ...SUCCEEDED_RECORD, disposition: "unknown", accounts: null, reasons: [flag(ACCOUNTS_UNREADABLE)],
    }, label);
  }
  // A requested address with no account after the run.
  const absent = read(changed(succeededReply(), { accounts: [...good, null] }), { accounts: [...REQUESTED, MEMO] });
  assert.deepEqual(absent, { ...SUCCEEDED_RECORD, accounts: [...SUCCEEDED_RECORD.accounts!, { address: MEMO, exists: false }] });
  // Nothing requested: Agave sends null, and the record lists none.
  assert.deepEqual(read(changed(succeededReply(), { accounts: null }), { accounts: [] }), { ...SUCCEEDED_RECORD, accounts: [] });
  // A failed run maps no accounts, whatever the reply holds.
  assert.equal(read(changed(failedReply(), { accounts: good }), { instructions: FAILED_MESSAGE }).accounts, null);
});

test("a replaced blockhash means the node simulated another message", () => {
  const replaced = changed(succeededReply(), { replacementBlockhash: { blockhash: "stand-in", lastValidBlockHeight: 1 } });
  assert.deepEqual(read(replaced), { ...SUCCEEDED_RECORD, disposition: "unknown", reasons: [flag(REPLACED_BLOCKHASH)] });
  assert.deepEqual(read(without(succeededReply(), "replacementBlockhash")), SUCCEEDED_RECORD);
});

test("malformed caller input throws; a malformed reply never does", () => {
  const good: SimulationReadInput = {
    reply: succeededReply(), payer: PAYER, instructions: SUCCEEDED_MESSAGE, programs: PLAN, accounts: REQUESTED,
  };
  const cases: Array<[string, Record<string, unknown>, typeof TypeError | typeof RangeError]> = [
    ["payer not an address", { payer: "wallet" }, TypeError],
    ["payer of 33 bytes", { payer: "1".repeat(33) }, TypeError],
    ["programs not a list", { programs: SYSTEM }, TypeError],
    ["no programs", { programs: [] }, TypeError],
    ["program twice", { programs: [SYSTEM, SYSTEM] }, RangeError],
    ["program not an address", { programs: ["System"] }, TypeError],
    ["accounts not a list", { accounts: null }, TypeError],
    ["account twice", { accounts: [PAYER, PAYER] }, RangeError],
    ["instructions not a list", { instructions: null }, TypeError],
    ["instruction not an object", { instructions: [null] }, TypeError],
    ["instruction data as numbers", { instructions: [{ programId: SYSTEM, data: [2, 0, 0, 0] }] }, TypeError],
    ["instruction program not an address", { instructions: [{ programId: "System", data: new Uint8Array(1) }] }, TypeError],
  ];
  for (const [label, change, kind] of cases) {
    assert.throws(() => readSimulationDryRun({ ...good, ...change } as SimulationReadInput), kind, label);
  }
  assert.throws(() => readSimulationDryRun(null as unknown as SimulationReadInput), TypeError);
  assert.deepEqual(readSimulationDryRun(good), SUCCEEDED_RECORD);

  const noReply: SimulationDryRun = {
    evidence: "simulated, not proof",
    disposition: "stop",
    contextSlot: null,
    outcome: "unknown",
    error: null,
    programs: null,
    unadmittedPrograms: null,
    computeUnits: { consumed: null, limit: 100_000, aboveLimit: null },
    payer: payerDelta(null, null),
    accounts: null,
    reasons: [flag(NO_SLOT), flag(NO_VALUE), evidence(LOGS_UNAVAILABLE)],
  };
  for (const reply of [undefined, null, 0, "reply", [], {}, { value: [] }, { value: "value" }]) {
    assert.deepEqual(read(reply), noReply, JSON.stringify(reply));
  }
  assert.deepEqual(read({ context: { slot: 7 }, value: null }), {
    ...noReply, contextSlot: 7, reasons: [flag(NO_VALUE), evidence(LOGS_UNAVAILABLE)],
  });
});

test("the reply is copied once, as plain data", () => {
  let reads = 0;
  const value = succeededReply().value;
  const reply = {
    context: { slot: 534_571_908 },
    get value(): unknown {
      reads += 1;
      return reads === 1 ? value : null;
    },
  };
  assert.deepEqual(read(reply), SUCCEEDED_RECORD);
  assert.equal(reads, 1);
  // A proxy or a function cannot be copied, so nothing in it is read.
  let traps = 0;
  const proxy = new Proxy(succeededReply(), { get: (target, name, receiver) => {
    traps += 1;
    return Reflect.get(target, name, receiver) as unknown;
  } });
  assert.equal(read(proxy).disposition, "stop");
  assert.equal(read(proxy).contextSlot, null);
  assert.equal(traps, 0);
  assert.equal(read({ ...succeededReply(), hook: () => 1 }).disposition, "stop");
  // The caller's reply is left as it was.
  const kept = succeededReply();
  read(kept);
  assert.deepEqual(kept, succeededReply());
});

test("the dry-run config is exact, frozen and copied", () => {
  const addresses = [...REQUESTED];
  const config = simulationReadConfig(addresses);
  assert.deepEqual(config, RECORDED_CONFIG);
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.accounts));
  assert.ok(Object.isFrozen(config.accounts.addresses));
  addresses.push(SYSTEM);
  assert.deepEqual(config.accounts.addresses, REQUESTED);
  assert.deepEqual(simulationReadConfig([]).accounts.addresses, []);
  assert.throws(() => simulationReadConfig([PAYER, PAYER]), RangeError);
  assert.throws(() => simulationReadConfig(["payer"]), TypeError);
  assert.throws(() => simulationReadConfig(PAYER as unknown as string[]), TypeError);
});

test("the module imports no transport and calls no RPC method", async () => {
  const sourceOf = (file: string): Promise<string> => readFile(new URL("../../src/" + file, import.meta.url), "utf8");
  const importsOf = (source: string): string[] => [...source.matchAll(/^import [^;]*? from "([^"]+)";$/gmu)].map((found) => found[1]!);
  const module = await sourceOf("simulation-read.ts");
  assert.deepEqual(importsOf(module), ["./base58.js", "./compute-budget.js"]);
  // Every module it loads, followed to the end.
  const closure = ["simulation-read.ts"];
  for (let at = 0; at < closure.length; at += 1) {
    const source = await sourceOf(closure[at]!);
    for (const pattern of [/\bfetch\b/u, /WebSocket/u, /https?:\/\//u, /process\.env/u, /\bimport\(/u, /from "node:/u,
      /\bsend[A-Z]\w*\(/u, /"\.\/rpc\.js"/u, /\bXMLHttpRequest\b/u]) {
      assert.doesNotMatch(source, pattern, closure[at]);
    }
    for (const specifier of importsOf(source)) {
      assert.match(specifier, /^\.\/[a-z0-9-]+\.js$/u);
      const file = specifier.slice(2, -3) + ".ts";
      if (!closure.includes(file)) closure.push(file);
    }
  }
  assert.deepEqual(closure, ["simulation-read.ts", "base58.ts", "compute-budget.ts", "bytes.ts"]);

  // At run time, no network global is touched.
  const saved = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
  let calls = 0;
  globalThis.fetch = (() => {
    calls += 1;
    throw new Error("no network in this test");
  }) as typeof fetch;
  globalThis.WebSocket = class {
    constructor() {
      calls += 1;
      throw new Error("no network in this test");
    }
  } as unknown as typeof WebSocket;
  try {
    read(succeededReply());
    read(failedReply(), { instructions: FAILED_MESSAGE });
    read(droppedReply());
  } finally {
    globalThis.fetch = saved.fetch;
    globalThis.WebSocket = saved.WebSocket;
  }
  assert.equal(calls, 0);
});


test("B2: nested CPI failure without parent propagation and pre-execution errors with logs stop (S2 evidence)", () => {
  // Nested Token CPI closes failed while parent AToken closes success -> S2 evidence stop.
  const nestedFailLogs = SUCCEEDED_LOGS.map((line, index) =>
    index === 9 ? "Program " + TOKEN + " failed: custom program error: 0x1" : line,
  );
  const nestedFail = read(changed(succeededReply(), { logs: nestedFailLogs }));
  assert.equal(nestedFail.disposition, "stop");
  assert.equal(nestedFail.programs, null);
  assert.deepEqual(nestedFail.reasons, [evidence(LOGS_INCOMPLETE)]);

  // Pre-execution BlockhashNotFound carrying complete execution logs -> S2 evidence stop.
  const preExec = succeededReply();
  preExec.value.err = "BlockhashNotFound";
  preExec.value.fee = null;
  preExec.value.accounts = [null, null, null];
  preExec.value.postBalances = [...preExec.value.preBalances];
  const preExecRecord = read(preExec);
  assert.equal(preExecRecord.disposition, "stop");
  assert.equal(preExecRecord.programs, null);
  assert.deepEqual(preExecRecord.reasons, [evidence(LOGS_OTHER_MESSAGE)]);
});

test("B3: paired invoke/close deletion leaving runtime consumed or return lines stops and flags unadmitted CPI", () => {
  // Indices 6 and 9 in SUCCEEDED_LOGS are Token invoke [2] and Token success; 7 is consumed, 8 is Program return.
  const pairedDeleted = SUCCEEDED_LOGS.filter((_, index) => index !== 6 && index !== 9);
  const planWithoutToken = PLAN.filter((program) => program !== TOKEN);
  const concealed = read(changed(succeededReply(), { logs: pairedDeleted }), { programs: planWithoutToken });
  assert.equal(concealed.disposition, "stop");
  assert.equal(concealed.programs, null);
  assert.deepEqual(concealed.reasons, [evidence(LOGS_INCOMPLETE), boundary(TOKEN)]);

  // Leaving only consumed (deleting invoke, return, close) still stops and flags Token.
  const onlyConsumed = SUCCEEDED_LOGS.filter((_, index) => index !== 6 && index !== 8 && index !== 9);
  const onlyConsumedRec = read(changed(succeededReply(), { logs: onlyConsumed }), { programs: planWithoutToken });
  assert.equal(onlyConsumedRec.disposition, "stop");
  assert.deepEqual(onlyConsumedRec.reasons, [evidence(LOGS_INCOMPLETE), boundary(TOKEN)]);

  // Leaving only Program return (deleting invoke, consumed, close) still stops and flags Token.
  const onlyReturn = SUCCEEDED_LOGS.filter((_, index) => index !== 6 && index !== 7 && index !== 9);
  const onlyReturnRec = read(changed(succeededReply(), { logs: onlyReturn }), { programs: planWithoutToken });
  assert.equal(onlyReturnRec.disposition, "stop");
  assert.deepEqual(onlyReturnRec.reasons, [evidence(LOGS_INCOMPLETE), boundary(TOKEN)]);
});

test("B4: failed simulations enforce fee-only rollback, dropped enforce unchanged balances, rent failure requires fee", () => {
  // 1. Failed instruction with offsetting 1,000,000-lamport transfer in addition to 5,100 fee.
  const badFailed = failedReply();
  badFailed.value.postBalances[0]! -= 1_000_000;
  badFailed.value.postBalances[2]! += 1_000_000;
  const badFailedRec = read(badFailed, { instructions: FAILED_MESSAGE });
  assert.equal(badFailedRec.disposition, "unknown");
  assert.equal(badFailedRec.payer.deltaLamports, null);
  assert.deepEqual(badFailedRec.reasons, [flag(FAILED_BEYOND_FEE)]);

  // 2. Dropped execution with offsetting 1,000,000-lamport transfer and no fee.
  const badDropped = droppedReply();
  badDropped.value.postBalances[0]! -= 1_000_000;
  badDropped.value.postBalances[2]! += 1_000_000;
  const badDroppedRec = read(badDropped);
  assert.equal(badDroppedRec.disposition, "stop");
  assert.equal(badDroppedRec.payer.deltaLamports, null);
  assert.deepEqual(badDroppedRec.reasons, [evidence(LOGS_EMPTY), flag(FAILED_BEYOND_FEE)]);

  // 3. Post-execution rent failure with missing fee and unchanged balances.
  const rentNoFee = succeededReply();
  rentNoFee.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  rentNoFee.value.fee = null;
  rentNoFee.value.accounts = [null, null, null];
  rentNoFee.value.postBalances = [...rentNoFee.value.preBalances];
  const rentNoFeeRec = read(rentNoFee);
  assert.equal(rentNoFeeRec.disposition, "unknown");
  assert.equal(rentNoFeeRec.payer.deltaLamports, null);
  assert.deepEqual(rentNoFeeRec.reasons, [flag(NO_FEE)]);
});

test("B2.1: pre-execution compute-budget refusal with failure logs triggers S2 evidence stop", () => {
  const truncatedLimit: TopLevelInstruction = { programId: COMPUTE_BUDGET, data: fromHex("02") };
  const reply = changed(failedReply(), {
    err: { InstructionError: [0, "InvalidInstructionData"] },
    fee: null,
    innerInstructions: [],
    logs: [invoked(COMPUTE_BUDGET, 1), "Program " + COMPUTE_BUDGET + " failed: invalid instruction data"],
    postBalances: [...failedReply().value.preBalances],
  });
  const rec = read(reply, { instructions: [truncatedLimit, TRANSFER] });
  assert.equal(rec.disposition, "stop");
  assert.equal(rec.programs, null);
  assert.equal(rec.unadmittedPrograms, null);
  assert.deepEqual(rec.reasons, [evidence(LOGS_OTHER_MESSAGE), flag(LIMIT_UNKNOWN)]);
});

test("B2 mutation: nested CPI failure cannot close enclosing parent with success", () => {
  const badLogs = [
    invoked(COMPUTE_BUDGET, 1), closed(COMPUTE_BUDGET),
    invoked(COMPUTE_BUDGET, 1), closed(COMPUTE_BUDGET),
    invoked(ATA, 1),
    invoked(TOKEN, 2),
    "Program " + TOKEN + " failed: custom program error: 0x1",
    closed(ATA),
  ];
  const rec = read(changed(succeededReply(), { logs: badLogs }));
  assert.equal(rec.disposition, "stop");
  assert.equal(rec.programs, null);
  assert.deepEqual(rec.reasons, [evidence(LOGS_INCOMPLETE)]);
});

test("B3.1: leading orphaned Program log and Program data lines before first invoke trigger S2 stop", () => {
  for (const leading of ["Program log: spoofed before invoke", "Program data: AAAA"]) {
    const rec = read(changed(succeededReply(), { logs: [leading, ...SUCCEEDED_LOGS] }));
    assert.equal(rec.disposition, "stop", leading);
    assert.equal(rec.programs, null, leading);
    assert.deepEqual(rec.reasons, [evidence(LOGS_INCOMPLETE)], leading);
  }
});

test("B3 mutation: consumed-only and return-only lines discover unadmitted programs without any invoke line", () => {
  const consumedOnly = read(changed(transferReply(), {
    logs: [
      invoked(SYSTEM, 1),
      "Program " + MEMO + " consumed 10 of 200000 compute units",
      closed(SYSTEM),
    ],
  }), { instructions: [TRANSFER], accounts: [PAYER, RECIPIENT] });
  assert.equal(consumedOnly.disposition, "stop");
  assert.deepEqual(consumedOnly.reasons, [evidence(LOGS_INCOMPLETE), boundary(MEMO)]);

  const returnOnly = read(changed(transferReply(), {
    logs: [
      invoked(SYSTEM, 1),
      "Program return: " + METADATA + " AAAA",
      closed(SYSTEM),
    ],
  }), { instructions: [TRANSFER], accounts: [PAYER, RECIPIENT] });
  assert.equal(returnOnly.disposition, "stop");
  assert.deepEqual(returnOnly.reasons, [evidence(LOGS_INCOMPLETE), boundary(METADATA)]);
});

test("B3.2: innerInstructions cross-check blocks paired CPI deletion concealment and missing/mismatched inner data", () => {
  const ataOnlyInstructions = SUCCEEDED_MESSAGE.slice(0, 3);
  const logsWithoutSystemCpi = EXECUTED_LOGS.filter((line) => !line.includes(SYSTEM));
  const attackReply = changed(succeededReply(), { logs: logsWithoutSystemCpi });
  const attackRec = read(attackReply, {
    instructions: ataOnlyInstructions,
    programs: PLAN.filter((program) => program !== SYSTEM),
  });
  assert.equal(attackRec.disposition, "stop");
  assert.equal(attackRec.programs, null);
  assert.equal(attackRec.unadmittedPrograms, null);
  assert.deepEqual(attackRec.reasons, [evidence(INNER_MISMATCH), boundary(SYSTEM)]);

  const nullInner = read(changed(succeededReply(), { innerInstructions: null }));
  assert.equal(nullInner.disposition, "stop");
  assert.equal(nullInner.programs, null);
  assert.deepEqual(nullInner.reasons, [evidence(INNER_UNAVAILABLE)]);

  const badDepth = executedInnerInstructions();
  badDepth[0]!.instructions[1]!.stackHeight = 3;
  const depthRec = read(changed(succeededReply(), { innerInstructions: badDepth }));
  assert.equal(depthRec.disposition, "stop");
  assert.equal(depthRec.programs, null);
  assert.deepEqual(depthRec.reasons, [evidence(INNER_MISMATCH)]);

  const badProgramId = executedInnerInstructions();
  badProgramId[0]!.instructions[1]!.programId = TOKEN;
  const progRec = read(changed(succeededReply(), { innerInstructions: badProgramId }));
  assert.equal(progRec.disposition, "stop");
  assert.equal(progRec.programs, null);
  assert.deepEqual(progRec.reasons, [evidence(INNER_MISMATCH)]);

  const innerUnadmitted = read(changed(succeededReply(), {
    logs: [invoked(COMPUTE_BUDGET, 1)],
    innerInstructions: [{ index: 2, instructions: [{ programId: MEMO, stackHeight: 2 }] }],
  }));
  assert.equal(innerUnadmitted.disposition, "stop");
  assert.deepEqual(innerUnadmitted.reasons, [evidence(LOGS_INCOMPLETE), boundary(MEMO)]);
});

test("B4.1: dropped tx rejects fee debit, fee-only loading failure allows fee, non-payer transfer rejected on failure", () => {
  const droppedWithFee = droppedReply();
  droppedWithFee.value.fee = 5_000;
  droppedWithFee.value.postBalances[0]! -= 5_000;
  const droppedRec = read(droppedWithFee);
  assert.equal(droppedRec.disposition, "stop");
  assert.equal(droppedRec.payer.deltaLamports, null);
  assert.deepEqual(droppedRec.reasons, [evidence(LOGS_EMPTY), flag(DROPPED_WITH_FEE)]);

  const feeOnly = droppedReply();
  feeOnly.value.err = "ProgramAccountNotFound";
  feeOnly.value.fee = 5_000;
  feeOnly.value.postBalances[0]! -= 5_000;
  const feeOnlyRec = read(feeOnly);
  assert.equal(feeOnlyRec.disposition, "stop");
  assert.equal(feeOnlyRec.payer.deltaLamports, -5_000n);
  assert.equal(feeOnlyRec.payer.feeLamports, 5_000n);
  assert.deepEqual(feeOnlyRec.reasons, [evidence(LOGS_EMPTY)]);

  const nonPayerTransfer = failedReply();
  nonPayerTransfer.value.preBalances[1] = 2_000;
  nonPayerTransfer.value.postBalances[1] = 1_000;
  nonPayerTransfer.value.preBalances[2] = 0;
  nonPayerTransfer.value.postBalances[2] = 1_000;
  const nonPayerRec = read(nonPayerTransfer, { instructions: FAILED_MESSAGE });
  assert.equal(nonPayerRec.disposition, "unknown");
  assert.equal(nonPayerRec.payer.deltaLamports, null);
  assert.deepEqual(nonPayerRec.reasons, [flag(FAILED_BEYOND_FEE)]);
});

test("B3.2a: compiled programIdIndex-only CPIs and log-substituted CPI program IDs stop with S2 evidence", () => {
  // 1. Replacing System CPI log lines with admitted Token-2022 while parsed innerInstructions still reports SYSTEM stops.
  const substitutedLogs = EXECUTED_LOGS.map((line) => line.replaceAll(SYSTEM, TOKEN_2022));
  const subRec = read(changed(succeededReply(), { logs: substitutedLogs }), {
    instructions: SUCCEEDED_MESSAGE.slice(0, 3),
    programs: PLAN.filter((program) => program !== SYSTEM),
  });
  assert.equal(subRec.disposition, "stop");
  assert.equal(subRec.programs, null);
  assert.equal(subRec.unadmittedPrograms, null);
  assert.deepEqual(subRec.reasons, [evidence(INNER_MISMATCH), boundary(SYSTEM)]);

  // 2. Unresolved compiled innerInstructions (programIdIndex without programId, including out-of-range 256) stop.
  for (const idx of [4, 256]) {
    const compiledInner = [{
      index: 2,
      instructions: [
        { programIdIndex: 5, accounts: [0], data: "1", stackHeight: 2 },
        { programIdIndex: idx, accounts: [0, 1], data: "2", stackHeight: 2 },
        { programIdIndex: 5, accounts: [1], data: "3", stackHeight: 2 },
        { programIdIndex: 5, accounts: [1, 3, 2], data: "4", stackHeight: 2 },
      ],
    }];
    const compiledRec = read(changed(succeededReply(), { innerInstructions: compiledInner }));
    assert.equal(compiledRec.disposition, "stop", "programIdIndex=" + idx);
    assert.equal(compiledRec.programs, null, "programIdIndex=" + idx);
    assert.deepEqual(compiledRec.reasons, [evidence(INNER_UNAVAILABLE)], "programIdIndex=" + idx);
  }
});

test("B4.1a: AccountNotFound and InvalidLoadedAccountsDataSizeLimit reject fabricated fee debits", () => {
  const acctNotFound = droppedReply();
  acctNotFound.value.err = "AccountNotFound";
  acctNotFound.value.fee = 5_000;
  acctNotFound.value.postBalances[0]! -= 5_000;
  const acctRec = read(acctNotFound);
  assert.equal(acctRec.disposition, "stop");
  assert.equal(acctRec.payer.deltaLamports, null);
  assert.deepEqual(acctRec.reasons, [evidence(LOGS_EMPTY), flag(DROPPED_WITH_FEE)]);

  const zeroLoadedLimit: TopLevelInstruction = { programId: COMPUTE_BUDGET, data: fromHex("0400000000") };
  const badLimit = droppedReply();
  badLimit.value.err = "InvalidLoadedAccountsDataSizeLimit";
  badLimit.value.fee = 5_000;
  badLimit.value.postBalances[0]! -= 5_000;
  const badLimitRec = read(badLimit, { instructions: [zeroLoadedLimit, TRANSFER] });
  assert.equal(badLimitRec.disposition, "stop");
  assert.equal(badLimitRec.payer.deltaLamports, null);
  assert.deepEqual(badLimitRec.reasons, [evidence(LOGS_EMPTY), flag(LIMIT_UNKNOWN), flag(DROPPED_WITH_FEE)]);
});

test("B4.1b: pre-execution fee-payer InsufficientFundsForRent is dropped (0n delta with null fee, rejects fabricated fee debit)", () => {
  // 1. Pre-execution fee-payer rent validation failure with unchanged balances and null fee -> 0n delta, no missing-fee warning.
  const rentDropped = droppedReply();
  rentDropped.value.err = { InsufficientFundsForRent: { account_index: 0 } };
  const rentDroppedRec = read(rentDropped);
  assert.equal(rentDroppedRec.disposition, "stop");
  assert.equal(rentDroppedRec.payer.deltaLamports, 0n);
  assert.equal(rentDroppedRec.payer.feeLamports, null);
  assert.deepEqual(rentDroppedRec.reasons, [evidence(LOGS_EMPTY)]);

  // 2. Pre-execution fee-payer rent validation failure with fabricated 5,000 fee and matching debit -> rejected.
  const rentFakeFee = droppedReply();
  rentFakeFee.value.err = { InsufficientFundsForRent: { account_index: 0 } };
  rentFakeFee.value.fee = 5_000;
  rentFakeFee.value.postBalances[0]! -= 5_000;
  const rentFakeFeeRec = read(rentFakeFee);
  assert.equal(rentFakeFeeRec.disposition, "stop");
  assert.equal(rentFakeFeeRec.payer.deltaLamports, null);
  assert.deepEqual(rentFakeFeeRec.reasons, [evidence(LOGS_EMPTY), flag(DROPPED_WITH_FEE)]);

  // 3. Legitimate post-execution InsufficientFundsForRent (with execution logs) still permits fee-only rollback.
  const rentPostExec = succeededReply();
  rentPostExec.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  rentPostExec.value.accounts = [null, null, null];
  rentPostExec.value.postBalances = [...rentPostExec.value.preBalances];
  rentPostExec.value.postBalances[0]! -= 5_100;
  const rentPostExecRec = read(rentPostExec);
  assert.equal(rentPostExecRec.disposition, "failed");
  assert.equal(rentPostExecRec.payer.deltaLamports, -5_100n);
  assert.equal(rentPostExecRec.payer.feeLamports, 5_100n);
  assert.deepEqual(rentPostExecRec.reasons, []);
});

test("B4.1c: ambiguous or contradictory InsufficientFundsForRent evidence never fabricates a payer delta or suppresses missing-fee warning", () => {
  // 1. Pre-execution fabricated debit with invalid non-empty log [""] and zero consumed units -> null delta.
  const bogusLog = droppedReply();
  bogusLog.value.err = { InsufficientFundsForRent: { account_index: 0 } };
  bogusLog.value.logs = [""];
  bogusLog.value.fee = 5_000;
  bogusLog.value.postBalances[0]! -= 5_000;
  const bogusLogRec = read(bogusLog);
  assert.equal(bogusLogRec.disposition, "stop");
  assert.equal(bogusLogRec.payer.deltaLamports, null);
  assert.deepEqual(bogusLogRec.reasons, [evidence(LOGS_NO_PROGRAM)]);

  // 2. Post-execution rent failure (account_index: 2, consumed units, CPIs) with empty logs and null fee -> null delta + NO_FEE.
  const postEmptyLogs = succeededReply();
  postEmptyLogs.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  postEmptyLogs.value.logs = [];
  postEmptyLogs.value.fee = null;
  postEmptyLogs.value.accounts = [null, null, null];
  postEmptyLogs.value.postBalances = [...postEmptyLogs.value.preBalances];
  const postEmptyLogsRec = read(postEmptyLogs);
  assert.equal(postEmptyLogsRec.disposition, "stop");
  assert.equal(postEmptyLogsRec.payer.deltaLamports, null);
  assert.deepEqual(postEmptyLogsRec.reasons, [evidence(LOGS_EMPTY), flag(NO_FEE)]);

  // 3. Contradictory fee-payer rent error with empty logs but nonzero unitsConsumed -> null delta + NO_FEE.
  const nonzeroUnits = droppedReply();
  nonzeroUnits.value.err = { InsufficientFundsForRent: { account_index: 0 } };
  nonzeroUnits.value.unitsConsumed = 100;
  const nonzeroUnitsRec = read(nonzeroUnits);
  assert.equal(nonzeroUnitsRec.disposition, "stop");
  assert.equal(nonzeroUnitsRec.payer.deltaLamports, null);
  assert.deepEqual(nonzeroUnitsRec.reasons, [evidence(LOGS_EMPTY), flag(NO_FEE)]);

  // 4. Contradictory fee-payer rent error with empty logs and non-null innerInstructions -> null delta + NO_FEE.
  const nonNullInner = droppedReply();
  nonNullInner.value.err = { InsufficientFundsForRent: { account_index: 0 } };
  nonNullInner.value.innerInstructions = [];
  const nonNullInnerRec = read(nonNullInner);
  assert.equal(nonNullInnerRec.disposition, "stop");
  assert.equal(nonNullInnerRec.payer.deltaLamports, null);
  assert.deepEqual(nonNullInnerRec.reasons, [evidence(LOGS_EMPTY), flag(NO_FEE)]);
});

test("B4.1c.1 & B4.1c.2: contradictory post-execution rent evidence rejects debit and unreadable balances preserve NO_FEE", () => {
  // B4.1c.1a: post-execution rent failure with complete trace but unitsConsumed: 0 -> null delta + unknown reason.
  const zeroUnits = succeededReply();
  zeroUnits.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  zeroUnits.value.unitsConsumed = 0;
  zeroUnits.value.accounts = [null, null, null];
  zeroUnits.value.postBalances = [...zeroUnits.value.preBalances];
  zeroUnits.value.postBalances[0]! -= 5_100;
  const zeroUnitsRec = read(zeroUnits);
  assert.equal(zeroUnitsRec.disposition, "unknown");
  assert.equal(zeroUnitsRec.payer.deltaLamports, null);
  assert.ok(zeroUnitsRec.reasons.some((r) => r.text.includes("rent-error execution evidence is inconsistent")));

  // B4.1c.1b: post-execution rent failure with out-of-range account_index: 99 -> null delta + unknown reason.
  const oobIndex = succeededReply();
  oobIndex.value.err = { InsufficientFundsForRent: { account_index: 99 } };
  oobIndex.value.accounts = [null, null, null];
  oobIndex.value.postBalances = [...oobIndex.value.preBalances];
  oobIndex.value.postBalances[0]! -= 5_100;
  const oobIndexRec = read(oobIndex);
  assert.equal(oobIndexRec.disposition, "unknown");
  assert.equal(oobIndexRec.payer.deltaLamports, null);
  assert.ok(oobIndexRec.reasons.some((r) => r.text.includes("rent-error execution evidence is inconsistent")));

  // B4.1c.2: unreadable balances (postBalances: null or empty preBalances) preserve NO_FEE alongside BALANCES_UNREADABLE.
  const nullPost = succeededReply();
  nullPost.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  nullPost.value.logs = [];
  nullPost.value.fee = null;
  nullPost.value.accounts = [null, null, null];
  (nullPost.value as Record<string, unknown>).postBalances = null;
  const nullPostRec = read(nullPost);
  assert.equal(nullPostRec.disposition, "stop");
  assert.equal(nullPostRec.payer.deltaLamports, null);
  assert.deepEqual(nullPostRec.reasons, [evidence(LOGS_EMPTY), flag(BALANCES_UNREADABLE), flag(NO_FEE)]);

  const emptyPre = succeededReply();
  emptyPre.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  emptyPre.value.logs = [];
  emptyPre.value.fee = null;
  emptyPre.value.accounts = [null, null, null];
  emptyPre.value.preBalances = [];
  const emptyPreRec = read(emptyPre);
  assert.equal(emptyPreRec.disposition, "stop");
  assert.equal(emptyPreRec.payer.deltaLamports, null);
  assert.deepEqual(emptyPreRec.reasons, [evidence(LOGS_EMPTY), flag(BALANCES_UNREADABLE), flag(NO_FEE)]);
});

test("B4.1c.3: post-execution rent failure rejects positive unitsConsumed below top-level logged consumption", () => {
  for (const units of [1, 15_011]) {
    const under = succeededReply();
    under.value.err = { InsufficientFundsForRent: { account_index: 2 } };
    under.value.unitsConsumed = units;
    under.value.accounts = [null, null, null];
    under.value.postBalances = [...under.value.preBalances];
    under.value.postBalances[0]! -= 5_100;
    const rec = read(under);
    assert.equal(rec.disposition, "unknown", "units=" + units);
    assert.equal(rec.payer.deltaLamports, null, "units=" + units);
    assert.ok(rec.reasons.some((r) => r.text.includes("rent-error execution evidence is inconsistent")), "units=" + units);
  }
  const exact = succeededReply();
  exact.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  exact.value.unitsConsumed = 15_462;
  exact.value.accounts = [null, null, null];
  exact.value.postBalances = [...exact.value.preBalances];
  exact.value.postBalances[0]! -= 5_100;
  const exactRec = read(exact);
  assert.equal(exactRec.disposition, "failed");
  assert.equal(exactRec.payer.deltaLamports, -5_100n);
  assert.deepEqual(exactRec.reasons, []);
});

test("B4.1c.4: unsafe or overflowing logged consumption is rejected, never silently discarded", () => {
  const rentFixture = (logs: string[]) => {
    const reply = succeededReply();
    reply.value.err = { InsufficientFundsForRent: { account_index: 2 } };
    reply.value.unitsConsumed = 1;
    reply.value.accounts = [null, null, null];
    reply.value.postBalances = [...reply.value.preBalances];
    reply.value.postBalances[0]! -= 5_100;
    reply.value.logs = logs;
    return reply;
  };
  const ataConsumed = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed ";
  // Safe maximum logged consumption exceeds the 99700 units the line says were available: impossible, so unreadable.
  const safeMax = rentFixture(SUCCEEDED_LOGS.map((line) => line.startsWith(ataConsumed) ? ataConsumed + "9007199254740991 of 99700 compute units" : line));
  const safeMaxRec = read(safeMax);
  assert.equal(safeMaxRec.disposition, "stop");
  assert.equal(safeMaxRec.payer.deltaLamports, null);
  assert.ok(safeMaxRec.reasons.some((r) => r.text.includes(LOGS_UNREADABLE)));
  // One past the safe maximum, and a far larger value, stop as unreadable logs.
  for (const logged of ["9007199254740992", "18446744073709551615", "9".repeat(40)]) {
    const unsafe = rentFixture(SUCCEEDED_LOGS.map((line) => line.startsWith(ataConsumed) ? ataConsumed + logged + " of 99700 compute units" : line));
    const rec = read(unsafe);
    assert.equal(rec.disposition, "stop", "logged=" + logged);
    assert.equal(rec.payer.deltaLamports, null, "logged=" + logged);
    assert.ok(rec.reasons.some((r) => r.text.includes(LOGS_UNREADABLE)), "logged=" + logged);
  }
  // An unsafe nested CPI consumption line is rejected too.
  const nested = rentFixture(SUCCEEDED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 9007199254740992 of") : line));
  const nestedRec = read(nested);
  assert.equal(nestedRec.disposition, "stop");
  assert.equal(nestedRec.payer.deltaLamports, null);
});

test("B4.1c.3 boundaries: exact logged minimum accepted, summed top-level consumption enforced", () => {
  const rent = (units: number, logs?: string[]) => {
    const reply = succeededReply();
    reply.value.err = { InsufficientFundsForRent: { account_index: 2 } };
    reply.value.unitsConsumed = units;
    reply.value.accounts = [null, null, null];
    reply.value.postBalances = [...reply.value.preBalances];
    reply.value.postBalances[0]! -= 5_100;
    if (logs !== undefined) reply.value.logs = logs;
    return reply;
  };
  // Meter-consistent: ATA started with 99700 of 100000 available, so at least 300 + 15012 units were consumed.
  const meterLogs = SUCCEEDED_LOGS.map((line) => line.replace("consumed 15012 of 99700", "consumed 15012 of 100000"));
  const atMin = read(rent(15_012, meterLogs));
  assert.equal(atMin.disposition, "failed");
  assert.equal(atMin.payer.deltaLamports, -5_100n);
  assert.deepEqual(atMin.reasons, []);
  // Second top-level instruction logs 700 units: the minimum is the sum, 15,712, not the last line.
  const twoTops = meterLogs.map((line, i) => i === SUCCEEDED_LOGS.length - 1
    ? "Program 11111111111111111111111111111111 consumed 700 of 84988 compute units"
    : line).concat(["Program 11111111111111111111111111111111 success"]);
  const below = read(rent(15_711, twoTops));
  assert.equal(below.payer.deltaLamports, null);
  assert.ok(below.reasons.some((r) => r.text.includes("rent-error execution evidence is inconsistent")));
  const atSum = read(rent(15_712, twoTops));
  assert.equal(atSum.disposition, "failed");
  assert.equal(atSum.payer.deltaLamports, -5_100n);
  assert.deepEqual(atSum.reasons, []);
});

test("B4.1b: a refused compute budget takes precedence over fee-only loading classification", () => {
  const refusedBudgets: TopLevelInstruction[][] = [
    [{ programId: COMPUTE_BUDGET, data: fromHex("0400000000") }], // zero loaded-accounts data size limit
    [{ programId: COMPUTE_BUDGET, data: fromHex("02") }], // truncated SetComputeUnitLimit
    [
      { programId: COMPUTE_BUDGET, data: fromHex("02a0860100") },
      { programId: COMPUTE_BUDGET, data: fromHex("02a0860100") },
    ], // duplicate SetComputeUnitLimit
  ];
  const loadingErrors = [
    "ProgramAccountNotFound",
    "InvalidProgramForExecution",
    "InvalidWritableAccount",
    "InvalidRentPayingAccount",
    "MaxLoadedAccountsDataSizeExceeded",
    "ProgramExecutionTemporarilyRestricted",
  ];
  for (const budget of refusedBudgets) {
    for (const err of loadingErrors) {
      const reply = droppedReply();
      reply.value.err = err;
      reply.value.fee = 5_000;
      reply.value.postBalances[0]! -= 5_000;
      const rec = read(reply, { instructions: [...budget, TRANSFER] });
      const label = err + " budget=" + budget.map((b) => b.data.length).join(",");
      assert.equal(rec.disposition, "stop", label);
      assert.equal(rec.payer.deltaLamports, null, label);
      assert.ok(rec.reasons.some((r) => r.text.includes(DROPPED_WITH_FEE)), label);
    }
  }
  // Without a refused budget, a fee-only loading failure still allows the fee debit.
  const feeOnly = droppedReply();
  feeOnly.value.err = "ProgramAccountNotFound";
  feeOnly.value.fee = 5_000;
  feeOnly.value.postBalances[0]! -= 5_000;
  assert.equal(read(feeOnly).payer.deltaLamports, -5_000n);
});

test("B4.1c.4b: malformed consumption lines are rejected instead of ignored", () => {
  const ataConsumed = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed ";
  for (const bad of ["15012.5", "-1", "1e4", "", "NaN"]) {
    const reply = succeededReply();
    reply.value.logs = SUCCEEDED_LOGS.map((line) => line.startsWith(ataConsumed) ? ataConsumed + bad + " of 99700 compute units" : line);
    const rec = read(reply);
    assert.equal(rec.disposition, "stop", "bad=" + bad);
    assert.equal(rec.payer.deltaLamports, null, "bad=" + bad);
  }
  const nestedBad = succeededReply();
  nestedBad.value.logs = SUCCEEDED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 179.5 of") : line);
  const nestedRec = read(nestedBad);
  assert.equal(nestedRec.disposition, "stop");
  assert.equal(nestedRec.payer.deltaLamports, null);
});

test("B4.1c.5: nested consumption above its enclosing instruction or the transaction total is rejected", () => {
  const rent = (logs: string[]) => {
    const reply = succeededReply();
    reply.value.err = { InsufficientFundsForRent: { account_index: 2 } };
    reply.value.accounts = [null, null, null];
    reply.value.postBalances = [...reply.value.preBalances];
    reply.value.postBalances[0]! -= 5_100;
    reply.value.logs = logs;
    return reply;
  };
  const nested = rent(SUCCEEDED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 15463 of") : line));
  const rec = read(nested);
  assert.equal(rec.payer.deltaLamports, null);
  assert.ok(rec.reasons.some((r) => r.text.includes("rent-error execution evidence is inconsistent") || r.text.includes("contradicts the program logs")));
  // Nested 15013 exceeds the enclosing ATA instruction's 15012 but not the 15462 total.
  const overParent = succeededReply();
  overParent.value.logs = SUCCEEDED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 15013 of") : line);
  const overRec = read(overParent);
  assert.equal(overRec.payer.deltaLamports, null);
  assert.ok(overRec.reasons.some((r) => r.text.includes("contradicts the program logs")));
  // Recorded nested consumption stays accepted.
  assert.equal(read(succeededReply()).payer.deltaLamports, -1_759_575n);
});

test("B4.1c.6: consumption contradictions on success and program errors null the payer delta", () => {
  const low = succeededReply();
  low.value.unitsConsumed = 1;
  const lowRec = read(low);
  assert.equal(lowRec.payer.deltaLamports, null);
  assert.ok(lowRec.reasons.some((r) => r.text.includes("contradicts the program logs")));

  const ataConsumed = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed ";
  const unsafeTop = succeededReply();
  unsafeTop.value.logs = SUCCEEDED_LOGS.map((line) => line.startsWith(ataConsumed) ? ataConsumed + "9007199254740992 of 99700 compute units" : line);
  const unsafeTopRec = read(unsafeTop);
  assert.equal(unsafeTopRec.disposition, "stop");
  assert.equal(unsafeTopRec.payer.deltaLamports, null);

  const unsafeNested = failedReply();
  unsafeNested.value.logs = FAILED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 9007199254740992 of") : line);
  const unsafeNestedRec = read(unsafeNested, { instructions: FAILED_MESSAGE });
  assert.equal(unsafeNestedRec.disposition, "stop");
  assert.equal(unsafeNestedRec.payer.deltaLamports, null);
});

test("B4.1b: a refused compute budget nulls the payer delta for UnbalancedTransaction and success replies", () => {
  const zeroLoadedLimit: TopLevelInstruction = { programId: COMPUTE_BUDGET, data: fromHex("0400000000") };
  const unbalanced = droppedReply();
  unbalanced.value.err = "UnbalancedTransaction";
  unbalanced.value.fee = 5_000;
  unbalanced.value.postBalances[0]! -= 5_000;
  const unbalancedRec = read(unbalanced, { instructions: [zeroLoadedLimit, TRANSFER] });
  assert.equal(unbalancedRec.disposition, "stop");
  assert.equal(unbalancedRec.payer.deltaLamports, null);

  const success = succeededReply();
  const successRec = read(success, { instructions: [zeroLoadedLimit, ...SUCCEEDED_MESSAGE] });
  assert.equal(successRec.disposition, "stop");
  assert.equal(successRec.payer.deltaLamports, null);
});

test("review #997: extra spacing in runtime consumption lines cannot hide malformed or unsafe values", () => {
  const ata = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed ";
  for (const bad of ["15012.5", "9007199254740992"]) {
    const reply = succeededReply();
    reply.value.unitsConsumed = 14_999;
    reply.value.logs = SUCCEEDED_LOGS.map((line) => line.startsWith(ata) ? ata.replace(" consumed ", "  consumed ") + bad + " of 99700 compute units" : line);
    const rec = read(reply);
    assert.equal(rec.disposition, "stop", "bad=" + bad);
    assert.equal(rec.payer.deltaLamports, null, "bad=" + bad);
  }
  // A program's own message is not a runtime consumption record.
  const logged = succeededReply();
  logged.value.logs = SUCCEEDED_LOGS.flatMap((line, i) => i === 5 ? [line, "Program log: consumed 99 tokens"] : [line]);
  const loggedRec = read(logged);
  assert.equal(loggedRec.disposition, "succeeded");
  assert.equal(loggedRec.payer.deltaLamports, -1_759_575n);
});

test("review #997: the available compute-unit field is validated", () => {
  const ata = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 15012 of ";
  for (const available of ["1", "9007199254740992", "abc"]) {
    const reply = succeededReply();
    reply.value.logs = SUCCEEDED_LOGS.map((line) => line.startsWith(ata) ? ata + available + " compute units" : line);
    const rec = read(reply);
    assert.equal(rec.disposition, "stop", "available=" + available);
    assert.equal(rec.payer.deltaLamports, null, "available=" + available);
  }
});

test("review #997: nested consumption bounds hold regardless of order and across siblings", () => {
  const parent = "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 15012 of 99700 compute units";
  // Parent consumption logged before its CPIs, first child above the parent.
  const early = succeededReply();
  const logs = [...SUCCEEDED_LOGS];
  const parentAt = logs.indexOf(parent);
  logs.splice(parentAt, 1);
  logs.splice(5, 0, parent);
  early.value.logs = logs.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 15013 of") : line);
  const earlyRec = read(early);
  assert.equal(earlyRec.payer.deltaLamports, null);

  // Direct siblings together exceed the parent.
  const siblings = succeededReply();
  siblings.value.logs = SUCCEEDED_LOGS.map((line) => line.includes("consumed 179 of") ? line.replace("consumed 179 of", "consumed 14747 of") : line);
  assert.equal(read(siblings).payer.deltaLamports, null);

  // Parent consumption line removed: recorded siblings consume 445 against a transaction total of 444.
  const noParent = succeededReply();
  noParent.value.unitsConsumed = 444;
  noParent.value.logs = SUCCEEDED_LOGS.filter((line) => line !== parent);
  assert.equal(read(noParent).payer.deltaLamports, null);
});

test("review #997: executed traces rejected by message or inner-instruction checks report no payer delta", () => {
  const cut = succeededReply();
  cut.value.logs = SUCCEEDED_LOGS.slice(0, 21);
  assert.equal(read(cut).payer.deltaLamports, null);
  const cutFailed = failedReply();
  cutFailed.value.logs = FAILED_LOGS.slice(0, 21);
  assert.equal(read(cutFailed, { instructions: FAILED_MESSAGE }).payer.deltaLamports, null);
  const reordered = [SUCCEEDED_MESSAGE[2]!, SUCCEEDED_MESSAGE[0]!, SUCCEEDED_MESSAGE[1]!, SUCCEEDED_MESSAGE[3]!];
  assert.equal(read(succeededReply(), { instructions: reordered }).payer.deltaLamports, null);
  const noInner = succeededReply();
  (noInner.value as { innerInstructions: unknown }).innerInstructions = [];
  assert.equal(read(noInner).payer.deltaLamports, null);
});

// ---------------------------------------------------------------- review of 6f0bab69e: eight blocking findings

const METER_INCONSISTENT = "compute-meter readings in the program logs are impossible";
const CUSTOM_CODE_MISMATCH = "the logged custom program error contradicts the reported error";
const FEE_ONLY_EXECUTED = "a fee-only loading error carries execution evidence";
const BALANCES_CARDINALITY = "lamport balances do not match the message's accounts";

function rentReply(units = 15_462): ReplyJson {
  const reply = succeededReply();
  reply.value.err = { InsufficientFundsForRent: { account_index: 2 } };
  reply.value.unitsConsumed = units;
  reply.value.accounts = [null, null, null];
  reply.value.postBalances = [...reply.value.preBalances];
  reply.value.postBalances[0]! -= 5_100;
  return reply;
}

test("review B1: damaged runtime records with stray whitespace stop and publish no delta", () => {
  const ataLine = "Program " + ATA + " consumed 15012 of 99700 compute units";
  const variants: Array<[string, string]> = [
    ["leading space", " " + ataLine],
    ["leading tab", "\t" + ataLine],
    ["nonbreaking space before consumed", "Program " + ATA + "\u00a0consumed 15012 of 99700 compute units"],
    ["trailing space", ataLine + " "],
    ["fractional value with leading space", " Program " + ATA + " consumed 15012.5 of 99700 compute units"],
  ];
  for (const [label, line] of variants) {
    const logs = SUCCEEDED_LOGS.map((old) => (old === ataLine ? line : old));
    assert.ok(logs.includes(line), label);
    for (const [name, reply, instructions] of [
      ["success", succeededReply(), SUCCEEDED_MESSAGE],
      ["rent", rentReply(14_999), SUCCEEDED_MESSAGE],
      ["instruction failure", failedReply(), FAILED_MESSAGE],
    ] as const) {
      reply.value.logs = name === "instruction failure"
        ? [...logs, ...FAILED_LOGS.slice(EXECUTED_LOGS.length)]
        : logs;
      if (name === "instruction failure") reply.value.unitsConsumed = 14_999;
      const record = read(reply, { instructions: [...instructions] });
      assert.equal(record.disposition, "stop", label + " " + name);
      assert.equal(record.payer.deltaLamports, null, label + " " + name);
    }
  }
  const trailingTruncation = read(changed(succeededReply(), { logs: [...SUCCEEDED_LOGS, "Log truncated "] }));
  assert.equal(trailingTruncation.disposition, "stop");
  assert.equal(trailingTruncation.payer.deltaLamports, null);
  const doubledInvoke = read(changed(succeededReply(), {
    logs: [...SUCCEEDED_LOGS, "Program  " + MEMO + " invoke [1]", "Program " + MEMO + " success"],
  }));
  assert.equal(doubledInvoke.disposition, "stop");
  assert.ok(doubledInvoke.reasons.some((reason) => reason.text === "unknown program invoked: " + MEMO));
  // Genuine program messages keep their exclusion, including ones quoting runtime text.
  const quoted = [...SUCCEEDED_LOGS];
  quoted.splice(5, 0, "Program log: Program " + ATA + " consumed 1 of 2 compute units", "Program log:  Log truncated");
  assert.deepEqual(read(changed(succeededReply(), { logs: quoted })), SUCCEEDED_RECORD);
});

test("review B2: impossible compute-meter readings null the payer delta", () => {
  const mutate = (from: string, to: string, base: ReplyJson = succeededReply()): ReplyJson => {
    base.value.logs = base.value.logs.map((line) => line.replace(from, to));
    assert.ok(base.value.logs.some((line) => line.includes(to)), to);
    return base;
  };
  const cases: Array<[string, ReplyJson]> = [
    ["available above the limit", mutate("consumed 15012 of 99700", "consumed 15012 of 100001")],
    ["available far above the limit", mutate("consumed 15012 of 99700", "consumed 15012 of 9007199254740991")],
    ["child starts above its parent", mutate("consumed 179 of 92772", "consumed 179 of 99701")],
    ["later sibling starts where the earlier one did", mutate("consumed 37 of 87683", "consumed 37 of 92772")],
    ["rent: available above the limit", mutate("consumed 15012 of 99700", "consumed 15012 of 100001", rentReply())],
  ];
  for (const [label, reply] of cases) {
    const record = read(reply);
    assert.equal(record.payer.deltaLamports, null, label);
    assert.ok(record.reasons.some((reason) => reason.text === METER_INCONSISTENT), label);
  }
  const zero = transferReply();
  zero.value.unitsConsumed = 0;
  const zeroRec = read(zero, { instructions: [TRANSFER] });
  assert.equal(zeroRec.payer.deltaLamports, null);
  const above = read(changed(succeededReply(), { unitsConsumed: 100_001 }));
  assert.equal(above.payer.deltaLamports, null);
  // The recorded meter readings stay accepted.
  assert.deepEqual(read(succeededReply()), SUCCEEDED_RECORD);
});

test("review B3: a second consumption record for one invocation stops in either order", () => {
  const first = "Program " + TOKEN + " consumed 179 of 92772 compute units";
  for (const order of [[15_013, 179], [179, 15_013]]) {
    for (const nested of [true, false]) {
      const reply = succeededReply();
      const logs = [...reply.value.logs];
      if (nested) {
        const at = logs.indexOf(first);
        logs.splice(at, 1, ...order.map((units) => "Program " + TOKEN + " consumed " + units + " of 92772 compute units"));
      } else {
        const at = logs.indexOf("Program " + ATA + " consumed 15012 of 99700 compute units");
        logs.splice(at + 1, 0, "Program " + ATA + " consumed " + order[0] + " of 99700 compute units");
      }
      reply.value.logs = logs;
      const record = read(reply);
      const label = order.join(",") + (nested ? " nested" : " top");
      assert.equal(record.disposition, "stop", label);
      assert.equal(record.payer.deltaLamports, null, label);
    }
  }
});

test("review B4: an unknown outcome never publishes a payer delta", () => {
  const cut = succeededReply();
  cut.value.logs = cut.value.logs.slice(0, 21);
  const cutRec = read(without(cut, "err"));
  assert.equal(cutRec.payer.deltaLamports, null);

  const failedEmpty = failedReply();
  failedEmpty.value.logs = [];
  assert.equal(read(without(failedEmpty, "err"), { instructions: FAILED_MESSAGE }).payer.deltaLamports, null);

  const success = read(without(succeededReply(), "err"));
  assert.equal(success.outcome, "unknown");
  assert.equal(success.payer.deltaLamports, null);

  const unreadable = read(changed(failedReply(), { err: 5 }), { instructions: FAILED_MESSAGE });
  assert.equal(unreadable.payer.deltaLamports, null);

  const offset = failedReply();
  offset.value.postBalances = [...offset.value.postBalances];
  offset.value.postBalances[0]! -= 1_000_000;
  offset.value.postBalances[2]! += 1_000_000;
  const offsetRec = read(without(offset, "err"), { instructions: FAILED_MESSAGE });
  assert.equal(offsetRec.payer.deltaLamports, null);
});

test("review B5: fee-only loading errors with execution evidence publish no debit", () => {
  for (const name of ["ProgramAccountNotFound", "InvalidProgramForExecution", "InvalidWritableAccount",
    "InvalidRentPayingAccount", "MaxLoadedAccountsDataSizeExceeded", "ProgramExecutionTemporarilyRestricted"]) {
    const executedLogs = succeededReply();
    executedLogs.value.err = name;
    executedLogs.value.accounts = null;
    executedLogs.value.postBalances = [...executedLogs.value.preBalances];
    executedLogs.value.postBalances[0]! -= 5_100;
    const a = read(executedLogs);
    assert.equal(a.payer.deltaLamports, null, name + " with execution logs");
    assert.ok(a.reasons.some((reason) => reason.text === FEE_ONLY_EXECUTED), name);

    const positive = droppedReply();
    positive.value.err = name;
    positive.value.fee = 5_000;
    positive.value.logs = [];
    positive.value.unitsConsumed = 7;
    positive.value.postBalances = [...positive.value.preBalances];
    positive.value.postBalances[0]! -= 5_000;
    assert.equal(read(positive).payer.deltaLamports, null, name + " with positive consumption");

    const legit = droppedReply();
    legit.value.err = name;
    legit.value.fee = 5_000;
    legit.value.postBalances = [...legit.value.preBalances];
    legit.value.postBalances[0]! -= 5_000;
    assert.equal(read(legit).payer.deltaLamports, -5_000n, name + " legitimate");
  }
});

test("review B6: impossible balance lengths and rent indices publish no delta", () => {
  const short = failedReply();
  short.value.preBalances = short.value.preBalances.slice(0, 1);
  short.value.postBalances = short.value.postBalances.slice(0, 1);
  const shortRec = read(short, { instructions: FAILED_MESSAGE });
  assert.equal(shortRec.payer.deltaLamports, null);
  assert.ok(shortRec.reasons.some((reason) => reason.text === BALANCES_CARDINALITY));

  const long = rentReply();
  long.value.err = { InsufficientFundsForRent: { account_index: 256 } };
  while (long.value.preBalances.length < 257) {
    long.value.preBalances.push(1);
    long.value.postBalances.push(1);
  }
  assert.equal(read(long).payer.deltaLamports, null);

  const index256 = rentReply();
  index256.value.err = { InsufficientFundsForRent: { account_index: 256 } };
  assert.equal(read(index256).payer.deltaLamports, null);
});

test("review B7: a malformed unrelated account cannot hide a payer mismatch", () => {
  const lower = succeededReply();
  lower.value.accounts![0]!.lamports -= 1;
  const plain = read(lower);
  assert.equal(plain.payer.deltaLamports, null);
  assert.ok(plain.reasons.some((reason) => reason.text === PAYER_MISMATCH));
  const masked = succeededReply();
  masked.value.accounts![0]!.lamports -= 1;
  (masked.value.accounts![1] as { owner: unknown }).owner = 7;
  const maskedRec = read(masked);
  assert.equal(maskedRec.payer.deltaLamports, null);
  assert.ok(maskedRec.reasons.some((reason) => reason.text === PAYER_MISMATCH));
  assert.ok(maskedRec.reasons.some((reason) => reason.text === ACCOUNTS_UNREADABLE));
});

test("review B8: a logged custom error code that contradicts the reported code stops", () => {
  for (const code of [0, 2, 0xffff_ffff]) {
    const reply = changed(failedReply(), { err: { InstructionError: [3, { Custom: code }] } });
    const record = read(reply, { instructions: FAILED_MESSAGE });
    assert.equal(record.disposition, "stop", String(code));
    assert.equal(record.payer.deltaLamports, null, String(code));
    assert.ok(record.reasons.some((reason) => reason.text === CUSTOM_CODE_MISMATCH), String(code));
  }
  const matching = changed(failedReply(), { err: { InstructionError: [3, { Custom: 1 }] } });
  assert.equal(read(matching, { instructions: FAILED_MESSAGE }).disposition, "failed");
});
