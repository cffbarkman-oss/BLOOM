/**
 * Synthetic tests for the outcome observer ("Outcome unknown. Don't retry.", rehearsal D11).
 * Every reply comes from an in-memory node. Nothing here touches a network.
 *
 * The node keeps one bank per commitment level. Its processed and confirmed banks are always past
 * the last valid block height, so a read below finalized commitment would show up as a wrong
 * result. The numbers follow the recoveryVerdict test in
 * scripts/frontier/devnet-e2e-rehearsal.synthetic.test.mjs: last valid height 1000, finalized 1001.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { encodeBase58 } from "../src/base58.js";
import {
  MAX_WATCHED_ACCOUNTS,
  OutcomeReadError,
  observeOutcome,
  readBalanceSnapshot,
  type BalanceSnapshot,
  type OutcomeObservation,
  type OutcomeRead,
  type OutcomeReadMethod,
} from "../src/outcome-observer.js";

const LAST_VALID = 1000;
const EXPIRY_SLOT = 1200;
const SIGNATURE = encodeBase58(new Uint8Array(64).fill(7));
const PAYER = encodeBase58(new Uint8Array(32).fill(1));
const POOL = encodeBase58(new Uint8Array(32).fill(2));
const ABSENT = encodeBase58(new Uint8Array(32).fill(3));
const SYSTEM_OWNER = encodeBase58(new Uint8Array(32));
const NETWORK_FEE = 5_000;
const BEFORE: Record<string, number> = { [PAYER]: 5_000_000_000, [POOL]: 1_000_000_000 };
const FEE_PAID: Record<string, number> = { [PAYER]: 5_000_000_000 - NETWORK_FEE, [POOL]: 1_000_000_000 };
const BOUGHT: Record<string, number> = { [PAYER]: 4_899_995_000, [POOL]: 1_100_000_000 };
const FAILED = { InstructionError: [0, { Custom: 6001 }] };

type Level = "processed" | "confirmed" | "finalized";
type Bank = { slot: number; blockHeight: number };
type StatusReply = { slot: number; entry: unknown } | Error;
type AccountsReply = { slot: number; lamports: Record<string, number | null>; ignoresMinContextSlot?: boolean } | Error;
interface Chain {
  banks: Record<Level, Bank>;
  status: StatusReply;
  accounts: AccountsReply;
}
type Call = { method: OutcomeReadMethod; params: unknown };

const BANKS: Record<Level, Bank> = {
  processed: { slot: 1233, blockHeight: 1031 },
  confirmed: { slot: 1232, blockHeight: 1030 },
  finalized: { slot: EXPIRY_SLOT, blockHeight: 1001 },
};

function finalizedEntry(err: unknown) {
  return { slot: 990, confirmations: null, status: err === null ? { Ok: null } : { Err: err }, err, confirmationStatus: "finalized" };
}

const NOT_FOUND: StatusReply = { slot: 1205, entry: null };
const UNCHANGED: AccountsReply = { slot: 1210, lamports: BEFORE };
const CHAIN: Chain = { banks: BANKS, status: NOT_FOUND, accounts: UNCHANGED };

function account(lamports: number | null | undefined) {
  if (lamports === undefined) throw new Error("synthetic node: an address the test did not set up");
  // A real node sends rentEpoch u64::MAX for rent-exempt accounts, past any exact JavaScript number.
  return lamports === null ? null
    : { data: ["", "base64"], executable: false, lamports, owner: SYSTEM_OWNER, rentEpoch: 2 ** 64, space: 0 };
}

/** An in-memory node. `replies` overrides the result of a method with a raw value. */
function fakeNode(chain: Chain, replies: Partial<Record<OutcomeReadMethod, unknown>> = {}) {
  const calls: Call[] = [];
  const read: OutcomeRead = async (method, params) => {
    calls.push({ method, params: structuredClone(params) });
    if (Object.hasOwn(replies, method)) return replies[method];
    if (method === "getEpochInfo") {
      const level = (params[0] as { commitment?: unknown } | undefined)?.commitment;
      // Without a commitment a node answers at finalized, its default.
      const bank = level === "processed" || level === "confirmed" ? chain.banks[level] : chain.banks.finalized;
      return { absoluteSlot: bank.slot, blockHeight: bank.blockHeight, epoch: 2, slotIndex: 3, slotsInEpoch: 8192, transactionCount: 77 };
    }
    if (method === "getSignatureStatuses") {
      if (chain.status instanceof Error) throw chain.status;
      return { context: { slot: chain.status.slot }, value: [chain.status.entry] };
    }
    if (method === "getMultipleAccounts") {
      const accounts = chain.accounts;
      if (accounts instanceof Error) throw accounts;
      const [addresses, config] = params as [string[], { minContextSlot?: number }];
      if (config.minContextSlot !== undefined && accounts.slot < config.minContextSlot && accounts.ignoresMinContextSlot !== true) {
        throw new Error("synthetic node: minimum context slot has not been reached");
      }
      return { context: { slot: accounts.slot }, value: addresses.map(address => account(accounts.lamports[address])) };
    }
    throw new Error("synthetic node: the observer called a method outside its three reads");
  };
  return { read, calls };
}

function snapshot(slot = 1100, lamports: Record<string, number> = BEFORE): BalanceSnapshot {
  return { slot, balances: [PAYER, POOL].map(address => ({ address, lamports: lamports[address]! })) };
}

const EPOCH_INFO: Call = { method: "getEpochInfo", params: [{ commitment: "finalized" }] };
const STATUSES: Call = { method: "getSignatureStatuses", params: [[SIGNATURE], { searchTransactionHistory: true }] };
function balancesCall(minContextSlot?: number, addresses = [PAYER, POOL]): Call {
  const config = { commitment: "finalized", encoding: "base64", dataSlice: { offset: 0, length: 0 } };
  return { method: "getMultipleAccounts", params: [addresses, minContextSlot === undefined ? config : { ...config, minContextSlot }] };
}

/** The destructured parameter names of recoveryVerdict, read from the rehearsal script's syntax tree. */
function verdictInputNames(): string[] {
  const path = fileURLToPath(new URL("../../../../scripts/frontier/devnet-e2e-rehearsal.mjs", import.meta.url));
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found = file.statements.filter((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "recoveryVerdict");
  assert.equal(found.length, 1, "one recoveryVerdict declaration");
  const declaration = found[0]!;
  assert.ok(declaration.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword), "recoveryVerdict is exported");
  assert.equal(declaration.parameters.length, 1, "recoveryVerdict takes one object");
  const pattern = declaration.parameters[0]!.name;
  assert.ok(ts.isObjectBindingPattern(pattern), "its parameter is destructured");
  return pattern.elements.map(element => {
    assert.ok(element.dotDotDotToken === undefined && element.propertyName === undefined && element.initializer === undefined);
    assert.ok(ts.isIdentifier(element.name));
    return element.name.text;
  });
}

const VERDICT_INPUT = verdictInputNames();

/** Exactly the input shape of recoveryVerdict, and frozen, whatever its values. */
function assertVerdictInput(observation: OutcomeObservation): void {
  assert.deepEqual(Object.keys(observation).sort(), [...VERDICT_INPUT].sort());
  assert.ok(Object.isFrozen(observation));
}

async function observe(chain: Chain = CHAIN, from: BalanceSnapshot = snapshot()) {
  const node = fakeNode(chain);
  const observation = await observeOutcome(node.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: from });
  assertVerdictInput(observation);
  return { observation, calls: node.calls };
}

const NOT_EXECUTED_SHAPE = { lastValidBlockHeight: LAST_VALID, finalizedBlockHeight: 1001, signatureStatus: null, balancesChanged: false };

test("observation fields are exactly the destructured parameters of recoveryVerdict", async () => {
  assert.deepEqual([...VERDICT_INPUT].sort(), ["balancesChanged", "finalizedBlockHeight", "lastValidBlockHeight", "signatureStatus"]);
  const shapes = [
    (await observe()).observation,
    (await observe({ ...CHAIN, banks: { ...BANKS, finalized: { slot: EXPIRY_SLOT, blockHeight: 1000 } } })).observation,
    (await observe({ ...CHAIN, status: { slot: 1199, entry: null } })).observation,
  ];
  // Every key is present even when its proof is missing: undefined, never dropped.
  assert.deepEqual(shapes.map(shape => Object.keys(shape).length), [4, 4, 4]);
});

test("executed: a finalized status with err null and moved balances, each read at finalized", async () => {
  const { observation, calls } = await observe({ ...CHAIN, status: { slot: 1205, entry: finalizedEntry(null) }, accounts: { slot: 1210, lamports: BOUGHT } });
  assert.deepEqual(observation, {
    lastValidBlockHeight: LAST_VALID, finalizedBlockHeight: 1001,
    signatureStatus: { slot: 990, confirmations: null, confirmationStatus: "finalized", err: null },
    balancesChanged: true,
  });
  assert.deepEqual(calls, [EPOCH_INFO, STATUSES, balancesCall(EXPIRY_SLOT)]);
  // The entry is copied and frozen. The deprecated `status` member is not carried over.
  assert.ok(Object.isFrozen(observation.signatureStatus));
  assert.equal(Object.hasOwn(observation.signatureStatus!, "status"), false);
});

test("landed failure: the transaction error stays on the status and the fee alone moves the payer", async () => {
  const { observation, calls } = await observe({ ...CHAIN, status: { slot: 1205, entry: finalizedEntry(FAILED) }, accounts: { slot: 1210, lamports: FEE_PAID } });
  assert.deepEqual(observation, {
    lastValidBlockHeight: LAST_VALID, finalizedBlockHeight: 1001,
    signatureStatus: { slot: 990, confirmations: null, confirmationStatus: "finalized", err: FAILED },
    balancesChanged: true,
  });
  assert.deepEqual(calls, [EPOCH_INFO, STATUSES, balancesCall(EXPIRY_SLOT)]);
  // A one-lamport move counts as a change: the comparison is exact.
  const moved = await observe({ ...CHAIN, status: { slot: 1205, entry: finalizedEntry(FAILED) }, accounts: { slot: 1210, lamports: { ...BEFORE, [POOL]: 1_000_000_001 } } });
  assert.equal(moved.observation.balancesChanged, true);
});

test("not executed needs all three: expiry, a null status from the expiry bank on, unchanged balances", async () => {
  // The snapshot comes from the same module before the drill. It is compared after expiry.
  const before = fakeNode({ ...CHAIN, accounts: { slot: 1100, lamports: BEFORE } });
  const taken = await readBalanceSnapshot(before.read, [PAYER, POOL]);
  assert.deepEqual(before.calls, [balancesCall(undefined)]);
  const { observation, calls } = await observe(CHAIN, taken);
  assert.deepEqual(observation, NOT_EXECUTED_SHAPE);
  assert.deepEqual(calls, [EPOCH_INFO, STATUSES, balancesCall(EXPIRY_SLOT)]);
  // The expiry bank itself is the earliest bank that may answer.
  const atExpiry = await observe({ ...CHAIN, status: { slot: EXPIRY_SLOT, entry: null }, accounts: { slot: EXPIRY_SLOT, lamports: BEFORE } });
  assert.deepEqual(atExpiry.observation, NOT_EXECUTED_SHAPE);
});

test("status and balances that disagree come back as observed, which recoveryVerdict stops as S5", async () => {
  // Not found after expiry, yet the balances moved: recoveryVerdict stops (S5) to notify Charlie.
  const lost = await observe({ ...CHAIN, accounts: { slot: 1210, lamports: BOUGHT } });
  assert.deepEqual(lost.observation, { ...NOT_EXECUTED_SHAPE, balancesChanged: true });
  // The reverse: finalized on-chain, yet no watched balance moved. Also a disagreement, also S5.
  const quiet = await observe({ ...CHAIN, status: { slot: 1205, entry: finalizedEntry(null) } });
  assert.equal(quiet.observation.balancesChanged, false);
  assert.deepEqual(quiet.observation.signatureStatus, { slot: 990, confirmations: null, confirmationStatus: "finalized", err: null });
});

test("expiry alone never yields the not-executed shape: a missing proof rejects or stays undefined", async () => {
  // A failed read rejects with the caller's own error, unchanged, and nothing after it is read.
  const statusDown = new Error("synthetic transport: status read failed");
  const failedStatus = fakeNode({ ...CHAIN, status: statusDown });
  await assert.rejects(observeOutcome(failedStatus.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot() }),
    (error: unknown) => error === statusDown);
  assert.deepEqual(failedStatus.calls, [EPOCH_INFO, STATUSES]);
  const balancesDown = new Error("synthetic transport: balance read failed");
  const failedBalances = fakeNode({ ...CHAIN, accounts: balancesDown });
  await assert.rejects(observeOutcome(failedBalances.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot() }),
    (error: unknown) => error === balancesDown);
  // A node behind the expiry bank refuses the minimum context slot: a failed read as well.
  const behind = fakeNode({ ...CHAIN, accounts: { slot: 1199, lamports: BEFORE } });
  await assert.rejects(observeOutcome(behind.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot() }),
    /minimum context slot has not been reached/);

  // A null status from an older bank may predate the landing: it is unknown.
  const staleStatus = await observe({ ...CHAIN, status: { slot: 1199, entry: null } });
  assert.deepEqual(staleStatus.observation, { ...NOT_EXECUTED_SHAPE, signatureStatus: undefined });
  // Balances from an older bank (the node ignored minContextSlot) are unknown.
  const staleBalances = await observe({ ...CHAIN, accounts: { slot: 1199, lamports: BEFORE, ignoresMinContextSlot: true } });
  assert.deepEqual(staleBalances.observation, { ...NOT_EXECUTED_SHAPE, balancesChanged: undefined });
  // A snapshot from the expiry bank or later may already hold the landing: unknown, and not read.
  for (const slot of [EXPIRY_SLOT, 1300]) {
    const late = await observe(CHAIN, snapshot(slot));
    assert.deepEqual(late.observation, { ...NOT_EXECUTED_SHAPE, balancesChanged: undefined });
    assert.deepEqual(late.calls, [EPOCH_INFO, STATUSES]);
  }
});

test("unfinalized height: processed and confirmed heights past the last valid height never count", async () => {
  // The processed (1031) and confirmed (1030) banks are past 1000. The finalized one is not.
  for (const blockHeight of [999, 1000]) {
    const { observation, calls } = await observe({ ...CHAIN, banks: { ...BANKS, finalized: { slot: EXPIRY_SLOT, blockHeight } } });
    assert.deepEqual(observation, {
      lastValidBlockHeight: LAST_VALID, finalizedBlockHeight: blockHeight, signatureStatus: undefined, balancesChanged: undefined,
    });
    // It can still land. No status or balance is read, so none can stand in for a proof.
    assert.deepEqual(calls, [EPOCH_INFO]);
  }
});

test("sweep: the not-executed shape appears only when expiry, status and balances are all proven", async () => {
  const statuses: Array<[string, StatusReply]> = [
    ["null from a later bank", NOT_FOUND],
    ["null from the expiry bank", { slot: EXPIRY_SLOT, entry: null }],
    ["null from an older bank", { slot: 1199, entry: null }],
    ["finalized without error", { slot: 1205, entry: finalizedEntry(null) }],
    ["finalized with an error", { slot: 1205, entry: finalizedEntry(FAILED) }],
    ["confirmed only", { slot: 1205, entry: { slot: 1195, confirmations: 4, err: null, confirmationStatus: "confirmed" } }],
    ["status read failed", new Error("synthetic transport: status")],
  ];
  const balances: Array<[string, AccountsReply]> = [
    ["unchanged at a later bank", UNCHANGED],
    ["unchanged at the expiry bank", { slot: EXPIRY_SLOT, lamports: BEFORE }],
    ["fee paid", { slot: 1210, lamports: FEE_PAID }],
    ["unchanged at an older bank", { slot: 1199, lamports: BEFORE, ignoresMinContextSlot: true }],
    ["older bank refuses", { slot: 1199, lamports: BEFORE }],
    ["balance read failed", new Error("synthetic transport: balances")],
  ];
  let notExecuted = 0;
  let cases = 0;
  for (const blockHeight of [999, 1000, 1001]) {
    for (const [statusName, status] of statuses) {
      for (const [balanceName, accounts] of balances) {
        for (const snapshotSlot of [1100, EXPIRY_SLOT]) {
          cases += 1;
          const label = [blockHeight, statusName, balanceName, "snapshot " + snapshotSlot].join(" / ");
          const node = fakeNode({ banks: { ...BANKS, finalized: { slot: EXPIRY_SLOT, blockHeight } }, status, accounts });
          const run = observeOutcome(node.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot(snapshotSlot) });
          if (blockHeight <= LAST_VALID) {
            assert.deepEqual(await run, { lastValidBlockHeight: LAST_VALID, finalizedBlockHeight: blockHeight, signatureStatus: undefined, balancesChanged: undefined }, label);
            assert.deepEqual(node.calls, [EPOCH_INFO], label);
            continue;
          }
          if (status instanceof Error) {
            await assert.rejects(run, (error: unknown) => error === status, label);
            continue;
          }
          const readsBalances = snapshotSlot < EXPIRY_SLOT;
          if (readsBalances && (accounts instanceof Error || (accounts.slot < EXPIRY_SLOT && accounts.ignoresMinContextSlot !== true))) {
            await assert.rejects(run, label);
            continue;
          }
          const observation = await run;
          assertVerdictInput(observation);
          const statusProven = status.entry !== null || status.slot >= EXPIRY_SLOT;
          const balancesProven = readsBalances && !(accounts instanceof Error) && accounts.slot >= EXPIRY_SLOT;
          if (!statusProven) assert.equal(observation.signatureStatus, undefined, label);
          if (!balancesProven) assert.equal(observation.balancesChanged, undefined, label);
          const shapedNotExecuted = observation.signatureStatus === null && observation.balancesChanged === false;
          assert.equal(shapedNotExecuted, status.entry === null && statusProven && balancesProven && balanceName.startsWith("unchanged"), label);
          if (shapedNotExecuted) {
            notExecuted += 1;
            assert.deepEqual(observation, NOT_EXECUTED_SHAPE, label);
            assert.deepEqual(node.calls, [EPOCH_INFO, STATUSES, balancesCall(EXPIRY_SLOT)], label);
          }
        }
      }
    }
  }
  assert.equal(cases, 3 * 7 * 6 * 2);
  // Two fresh null statuses times two fresh unchanged reads, each with an older snapshot.
  assert.equal(notExecuted, 4);
});

test("malformed replies throw OutcomeReadError for their method and are never read as empty", async () => {
  const expired = (replies: Partial<Record<OutcomeReadMethod, unknown>>) => fakeNode(CHAIN, replies);
  const malformed: Array<[OutcomeReadMethod, unknown]> = [
    ["getEpochInfo", null], ["getEpochInfo", 1001], ["getEpochInfo", []], ["getEpochInfo", {}],
    ["getEpochInfo", { absoluteSlot: 1200 }], ["getEpochInfo", { blockHeight: 1001 }],
    ["getEpochInfo", { absoluteSlot: "1200", blockHeight: 1001 }], ["getEpochInfo", { absoluteSlot: 1200, blockHeight: -1 }],
    ["getEpochInfo", { absoluteSlot: 1200, blockHeight: 1001.5 }], ["getEpochInfo", { absoluteSlot: 2 ** 53, blockHeight: 1001 }],
    // Swapped fields would make a slot look like a height far past the limit.
    ["getEpochInfo", { absoluteSlot: 1001, blockHeight: 1200 }],
    ["getSignatureStatuses", null], ["getSignatureStatuses", []], ["getSignatureStatuses", { value: [null] }],
    ["getSignatureStatuses", { context: {}, value: [null] }], ["getSignatureStatuses", { context: { slot: -1 }, value: [null] }],
    ["getSignatureStatuses", { context: { slot: 1205 } }], ["getSignatureStatuses", { context: { slot: 1205 }, value: [] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [null, null] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: null }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: ["finalized"] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [[990]] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ confirmations: null, err: null, confirmationStatus: "finalized" }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, confirmations: -1, err: null, confirmationStatus: "confirmed" }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, err: null, confirmationStatus: "rooted" }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, err: null, confirmationStatus: 2 }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, err: 7, confirmationStatus: "finalized" }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, err: true, confirmationStatus: "finalized" }] }],
    ["getSignatureStatuses", { context: { slot: 1205 }, value: [{ slot: 990, err: [0, "Custom"], confirmationStatus: "finalized" }] }],
    ["getMultipleAccounts", null], ["getMultipleAccounts", {}], ["getMultipleAccounts", { value: [null, null] }],
    ["getMultipleAccounts", { context: { slot: "1210" }, value: [null, null] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: null }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [null] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [null, null, null] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), "account"] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), [5]] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), {}] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), { lamports: -1 }] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), { lamports: 1.5 }] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), { lamports: "5" }] }],
    ["getMultipleAccounts", { context: { slot: 1210 }, value: [account(5), { lamports: 2 ** 53 }] }],
  ];
  for (const [method, reply] of malformed) {
    const node = expired({ [method]: reply });
    await assert.rejects(observeOutcome(node.read, { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot() }),
      (error: unknown) => error instanceof OutcomeReadError && error.method === method && error.name === "OutcomeReadError"
        && error.message.endsWith("the proof is unavailable, never empty"),
      method + " " + JSON.stringify(reply));
  }
  // Well-formed variants are accepted: a named error, absent optional fields, the largest safe balance.
  const named = await observe({ ...CHAIN, status: { slot: 1205, entry: { slot: 990, err: "InsufficientFundsForRent" } }, accounts: { slot: 1210, lamports: FEE_PAID } });
  assert.deepEqual(named.observation.signatureStatus, { slot: 990, confirmations: null, confirmationStatus: null, err: "InsufficientFundsForRent" });
  const largest = await observe({ ...CHAIN, accounts: { slot: 1210, lamports: { ...BEFORE, [POOL]: Number.MAX_SAFE_INTEGER } } },
    snapshot(1100, { ...BEFORE, [POOL]: Number.MAX_SAFE_INTEGER }));
  assert.equal(largest.observation.balancesChanged, false);
  // A status without an err field keeps it absent, so recoveryVerdict never assumes success.
  const silent = await observe({ ...CHAIN, status: { slot: 1205, entry: { slot: 990, confirmations: null, confirmationStatus: "finalized" } } });
  assert.equal(Object.hasOwn(silent.observation.signatureStatus!, "err"), false);
});

test("input that is not well formed is refused before any read", async () => {
  const good = { signature: SIGNATURE, lastValidBlockHeight: LAST_VALID, snapshot: snapshot() };
  const many = Array.from({ length: MAX_WATCHED_ACCOUNTS + 1 }, (_, at) => ({ address: encodeBase58(Uint8Array.of(...new Uint8Array(31), at + 1)), lamports: 1 }));
  const refused: unknown[] = [
    undefined, null, "attempt", { ...good, signature: undefined }, { ...good, signature: 7 }, { ...good, signature: "" },
    { ...good, signature: PAYER }, { ...good, signature: encodeBase58(new Uint8Array(65).fill(7)) },
    { ...good, signature: "0" + SIGNATURE.slice(1) }, { ...good, signature: "2".repeat(200) },
    { ...good, lastValidBlockHeight: -1 }, { ...good, lastValidBlockHeight: 1000.5 }, { ...good, lastValidBlockHeight: "1000" },
    { ...good, lastValidBlockHeight: 2 ** 53 }, { ...good, lastValidBlockHeight: Number.NaN }, { ...good, lastValidBlockHeight: 1000n },
    { ...good, snapshot: undefined }, { ...good, snapshot: { slot: 1100 } }, { ...good, snapshot: { ...snapshot(), slot: -1 } },
    { ...good, snapshot: { slot: 1100, balances: [] } }, { ...good, snapshot: { slot: 1100, balances: many } },
    { ...good, snapshot: { slot: 1100, balances: [{ address: PAYER, lamports: 1 }, { address: PAYER, lamports: 1 }] } },
    { ...good, snapshot: { slot: 1100, balances: [{ address: "not an address", lamports: 1 }] } },
    { ...good, snapshot: { slot: 1100, balances: [null] } },
    ...[-1, 1.5, "5", 5n, 2 ** 53, undefined].map(lamports => ({ ...good, snapshot: { slot: 1100, balances: [{ address: PAYER, lamports }] } })),
  ];
  for (const attempt of refused) {
    const node = fakeNode(CHAIN);
    await assert.rejects(observeOutcome(node.read, attempt as never), TypeError, String(attempt));
    assert.deepEqual(node.calls, []);
  }
  await assert.rejects(observeOutcome(undefined as never, good), TypeError);
  // A caller's snapshot is copied: changing it after the call starts changes nothing.
  const mutable = snapshot();
  const node = fakeNode(CHAIN);
  const pending = observeOutcome(node.read, { ...good, snapshot: mutable });
  (mutable.balances as Array<{ address: string; lamports: number }>)[0]!.lamports = 1;
  assert.deepEqual(await pending, NOT_EXECUTED_SHAPE);
  // Each snapshot entry is read once. A list whose first entry changes on a second read has no effect.
  let firstReads = 0;
  const flipping = new Proxy([...snapshot().balances], {
    get(target, key, receiver) {
      if (key !== "0") return Reflect.get(target, key, receiver) as unknown;
      firstReads += 1;
      return firstReads === 1 ? target[0] : { address: PAYER, lamports: 1 };
    },
  });
  const once = fakeNode(CHAIN);
  assert.deepEqual(await observeOutcome(once.read, { ...good, snapshot: { slot: 1100, balances: flipping } }), NOT_EXECUTED_SHAPE);
  assert.equal(firstReads, 1);
});

test("readBalanceSnapshot reads one finalized bank; a missing account holds 0 lamports", async () => {
  const node = fakeNode({ ...CHAIN, accounts: { slot: 1100, lamports: { ...BEFORE, [ABSENT]: null } } });
  const taken = await readBalanceSnapshot(node.read, [PAYER, POOL, ABSENT]);
  assert.deepEqual(taken, {
    slot: 1100,
    balances: [{ address: PAYER, lamports: 5_000_000_000 }, { address: POOL, lamports: 1_000_000_000 }, { address: ABSENT, lamports: 0 }],
  });
  assert.ok(Object.isFrozen(taken) && Object.isFrozen(taken.balances) && Object.isFrozen(taken.balances[0]));
  assert.deepEqual(node.calls, [balancesCall(undefined, [PAYER, POOL, ABSENT])]);
  for (const addresses of [[], [PAYER, PAYER], ["x"], Array.from({ length: MAX_WATCHED_ACCOUNTS + 1 }, () => PAYER), "addresses"]) {
    const refused = fakeNode(CHAIN);
    await assert.rejects(readBalanceSnapshot(refused.read, addresses as never), TypeError);
    assert.deepEqual(refused.calls, []);
  }
  await assert.rejects(readBalanceSnapshot(undefined as never, [PAYER]), TypeError);
  const broken = fakeNode(CHAIN, { getMultipleAccounts: { context: { slot: 1100 }, value: [{ lamports: -5 }] } });
  await assert.rejects(readBalanceSnapshot(broken.read, [PAYER]), OutcomeReadError);
});

test("no send capability: neither the module nor its imports name a send method", () => {
  const forbidden = /sendTransaction|sendRawTransaction|sendAndConfirm|requestAirdrop|simulateTransaction/;
  const source = readFileSync(fileURLToPath(new URL("../../src/outcome-observer.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(source, /sendTransaction/);
  assert.doesNotMatch(source, forbidden);
  // The compiled module and every module it loads, through relative imports.
  const seen: string[] = [];
  const outside: string[] = [];
  const walk = (url: URL): void => {
    if (seen.includes(url.href)) return;
    seen.push(url.href);
    const text = readFileSync(fileURLToPath(url), "utf8");
    assert.doesNotMatch(text, forbidden, url.pathname);
    for (const match of text.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      if (match[1]!.startsWith(".")) walk(new URL(match[1]!, url));
      else outside.push(match[1]!);
    }
  };
  walk(new URL("../src/outcome-observer.js", import.meta.url));
  assert.deepEqual(seen.map(href => href.slice(href.lastIndexOf("/") + 1)).sort(), ["base58.js", "outcome-observer.js", "read-transport-error.js"]);
  assert.deepEqual(outside, []);
});
