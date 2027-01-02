// synthetic: true. Offline. The "key file" is a text canary, the CLI is a stand-in and the chain is a fake in memory.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as register } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeBase58, isOnCurve } from "@bark/solana";
import { addRecord, admitDebit, checkChain, isPending, latestRecord, NO_BUDGET, proveOutcome, readProof, readWalletPlan, sealRecord, spentBy,
  storeProof, WALLET_TERMS, type WalletBudget, type WalletChain, type WalletDebit, type WalletEvidence, type WalletQuery } from "../src/devnet-wallet-binding.js";
import { generateTestSigner, isBoundDevnetWallet, openDevnetWallet, openDevnetWalletForTest, type DevnetWalletReader } from "../src/keys.js";

// This file also runs as the child process of a case. The child registers no test of its own.
const [, , chosen, root, racer] = process.argv;
const test: typeof register = chosen === undefined ? register : (() => undefined) as never;

// ---- Facts written down here, from the owner's limits and not from the source ----
const SOL = 1_000_000_000n;
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const OLD_WALLET = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
const SYSTEM = encodeBase58(new Uint8Array(32)); // the one denied address
const canary = "synthetic-canary-not-a-key";
const self = fileURLToPath(import.meta.url);
const repository = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));
const refused = (message: RegExp) => ({ name: "DevnetWalletRefused", message });
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
/** A stand-in transaction id: 64 bytes, different for each number. */
const txid = (n: number) => encodeBase58(new Uint8Array(64).fill(n));

const terms = (address: string | null, change: object = {}) => ({ address, genesisHash: DEVNET, singleUse: true,
  fundingLamports: 4_000_000_000, transactionCapLamports: 500_000_000, cumulativeCapLamports: 1_200_000_000,
  floorLamports: 2_000_000_000, priorityPlusTipCapLamports: 1_000_000, maxTransactions: 12, ...change });
const text = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const planText = (address: string | null, change: object = {}, rest: object = { steps: "the script checks the other members" }) =>
  text({ schema: "bark.devnet-e2e-plan.v2", wallet: terms(address, change), ...rest });
const read = (file: string) => readWalletPlan(Buffer.from(file));
const debit = (change: Partial<WalletDebit> = {}): WalletDebit =>
  ({ amount: 0n, networkFee: 5_000n, priorityFee: 0n, tip: 0n, rent: 0n, ...change });
interface Landed { signature: string; change: bigint; failed?: boolean; paid?: boolean }
/** Finalized transactions in order. Each starts from the balance that the one before it left. */
function snapshot(list: readonly Landed[], slot = 9_000): WalletChain {
  let balance = 0n;
  const history = list.map(({ signature, change, failed = false, paid = false }, at) =>
    ({ signature, slot: 100 + at, failed, paid, before: balance, after: balance += change }));
  return { slot, balance, history };
}
/** What an honest reader answers about one reservation. */
function evidence(query: WalletQuery, chain: WalletChain, blockHeight: number): WalletEvidence {
  const row = chain.history.find(one => one.signature === query.signature);
  return { ...query, blockHeight, slot: chain.slot, chain, ...query.signature === null ? {} : { statusSlot: chain.slot,
    status: row ? { slot: row.slot, confirmationStatus: "finalized", err: row.failed ? { InstructionError: [0, { Custom: 1 }] } : null } : null } };
}
/** A debit of exactly `total` that uses every cost there is. */
const costing = (total: bigint) =>
  debit({ amount: total - 5_000n - 600_000n - 400_000n - 2_039_280n, priorityFee: 600_000n, tip: 400_000n, rent: 2_039_280n });

// ---- The plan format ----

test("a v2 plan states the exact wallet terms, and its digest covers every byte", () => {
  const address = generateTestSigner().publicKey;
  const file = planText(address);
  assert.deepEqual(read(file), { sha256: sha256(file), address, limits: { funding: 4n * SOL, transaction: SOL / 2n,
    cumulative: 6n * SOL / 5n, floor: 2n * SOL, priorityPlusTip: SOL / 1000n, transactions: 12n } });
  assert.deepEqual({ ...WALLET_TERMS }, terms(null));
  assert.ok(Object.isFrozen(WALLET_TERMS));
  assert.equal(read(planText(null)).address, null);
  assert.notEqual(read(planText(address, {}, { steps: "changed" })).sha256, sha256(file));
  // The caller can change its bytes afterwards. What was read stays.
  const bytes = Buffer.from(file);
  const plan = readWalletPlan(bytes);
  bytes.fill(0);
  assert.equal(plan.address, address);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.limits));
});

test("a plan may be tighter than the owner limits, never looser by one lamport", () => {
  const address = generateTestSigner().publicKey;
  const accepts = (change: object) => read(planText(address, change));
  for (const [name, loosest, tighter, looser] of [
    ["transactionCapLamports", 500_000_000, 1, 500_000_001], ["cumulativeCapLamports", 1_200_000_000, 1, 1_200_000_001],
    ["floorLamports", 2_000_000_000, 4_000_000_000, 1_999_999_999], ["priorityPlusTipCapLamports", 1_000_000, 0, 1_000_001],
    ["maxTransactions", 12, 1, 13]] as const) {
    for (const value of [loosest, tighter]) accepts({ [name]: value });
    for (const value of [looser, -1, 1.5, String(loosest), null, true])
      assert.throws(() => accepts({ [name]: value }), refused(new RegExp("breaks an owner limit: " + name)), name + " " + value);
  }
  // The funding is one exact amount and has no tighter form.
  for (const value of [3_999_999_999, 4_000_000_001, 0, 5_000_000_000]) assert.throws(() => accepts({ fundingLamports: value }), refused(/fundingLamports/));
  // The earlier terms were 2 SOL of funding and a 0.5 SOL floor. Neither is accepted now, alone or together.
  for (const old of [{ fundingLamports: 2_000_000_000 }, { floorLamports: 500_000_000 }, { fundingLamports: 2_000_000_000, floorLamports: 500_000_000 }])
    assert.throws(() => accepts(old), refused(/breaks an owner limit: (?:funding|floor)Lamports/));
  // A floor above the funding could never be met.
  assert.throws(() => accepts({ floorLamports: 4_000_000_001 }), refused(/floorLamports/));
  assert.equal(accepts({ cumulativeCapLamports: 7 }).limits.cumulative, 7n);
});

test("a plan for another cluster, with unknown terms or a malformed address is refused", () => {
  const address = generateTestSigner().publicKey;
  for (const change of [{ genesisHash: MAINNET }, { genesisHash: TESTNET }, { genesisHash: null }, { singleUse: false }, { singleUse: 1 },
    { approvedBy: "someone" }, { maxTransactions: undefined }])
    assert.throws(() => read(planText(address, change)), refused(/lacks a term, adds one, or is for another cluster/), JSON.stringify(change));
  for (const wallet of [null, undefined, [], "wallet", {}])
    assert.throws(() => read(text({ schema: "bark.devnet-e2e-plan.v2", wallet })), refused(/lacks a term/));
  const offCurve = Array.from({ length: 255 }, (_, at) => new Uint8Array(32).fill(at + 1)).find(bytes => !isOnCurve(bytes))!;
  for (const bad of ["", "not an address", address.slice(0, -2), address + "1", address.replace(/^./, "0"), encodeBase58(offCurve),
    encodeBase58(new Uint8Array(31).fill(7)), encodeBase58(new Uint8Array(33).fill(7)), 5, [address], { address }, false])
    assert.throws(() => read(planText(bad as string)), refused(/malformed wallet address/), JSON.stringify(bad));
});

test("only the one canonical text of a plan is read", () => {
  const address = generateTestSigner().publicKey, other = generateTestSigner().publicKey;
  const file = planText(address);
  read(file);
  for (const changed of [file.trimEnd(), file + "\n", " " + file, "\ufeff" + file, file.replaceAll("\n", "\r\n"), JSON.stringify(JSON.parse(file)),
    // A second address: a reader sees the first and JSON.parse keeps the last.
    file.replace("\"address\": ", "\"address\": \"" + other + "\",\n    \"address\": "),
    file.replace("4000000000", "4e9"), file.replace("2000000000", "2000000000.0"), file.replace("v2", "v1"), file.replace("v2", "v3"),
    "null\n", "[]\n", "{}\n", "", "{"])
    assert.throws(() => read(changed), refused(/not a canonical bark\.devnet-e2e-plan\.v2 file|not JSON/), JSON.stringify(changed.slice(0, 90)));
});

// ---- The spending rules ----

const { limits } = read(planText(null));
const START = { balance: 4n * SOL, spent: 0n, transactions: 0n };

test("each limit admits its exact value and refuses one lamport more", () => {
  const half = costing(SOL / 2n);
  assert.equal(half.amount + half.networkFee + half.priorityFee + half.tip + half.rent, SOL / 2n);
  assert.deepEqual(admitDebit(limits, START, half), { balance: 7n * SOL / 2n, spent: SOL / 2n, transactions: 1n });
  // Each cost counts: one more lamport in any of them is over the limit.
  for (const name of ["amount", "networkFee", "priorityFee", "tip", "rent"] as const)
    assert.throws(() => admitDebit(limits, START, { ...half, [name]: half[name] + 1n }),
      refused(/^(?:One transaction would exceed|The priority fee plus tip)/), name);
  // Spending everything allowed leaves 2.8 SOL, above the floor.
  const last = { balance: 33n * SOL / 10n, spent: 7n * SOL / 10n, transactions: 11n };
  assert.deepEqual(admitDebit(limits, last, half), { balance: 28n * SOL / 10n, spent: 6n * SOL / 5n, transactions: 12n });
  assert.throws(() => admitDebit(limits, { ...last, spent: last.spent + 1n }, half), refused(/cumulative spending limit/));
  assert.throws(() => admitDebit(limits, { ...last, transactions: 12n }, debit()), refused(/no transaction left/));
  // A debit may leave exactly 2 SOL, never one lamport less.
  assert.equal(admitDebit(limits, { ...START, balance: 5n * SOL / 2n }, half).balance, 2n * SOL);
  assert.equal(admitDebit(limits, { ...START, balance: 2n * SOL + 5_000n }, debit()).balance, 2n * SOL);
  for (const [balance, cost] of [[5n * SOL / 2n - 1n, half], [2n * SOL + 4_999n, debit()], [2n * SOL, debit()], [SOL, half], [0n, debit()]] as const)
    assert.throws(() => admitDebit(limits, { ...START, balance }, cost), refused(/below the plan's floor/), String(balance));
  assert.throws(() => admitDebit(limits, { ...START, balance: 4n * SOL + 1n }, debit()), refused(/above the one funding of 4 SOL/));
  admitDebit(limits, START, debit({ priorityFee: 999_999n, tip: 1n }));
  for (const fee of [{ priorityFee: 1_000_001n }, { tip: 1_000_001n }, { priorityFee: 500_001n, tip: 500_000n }])
    assert.throws(() => admitDebit(limits, START, debit(fee)), refused(/priority fee plus tip/));
});

test("a missing, negative or rounded amount is refused, and an unknown network fee is never zero", () => {
  for (const name of ["amount", "networkFee", "priorityFee", "tip", "rent"] as const)
    for (const value of [undefined, null, 1, "1", -1n, NaN])
      assert.throws(() => admitDebit(limits, START, { ...debit(), [name]: value } as WalletDebit), refused(/not in whole lamports/), name);
  for (const name of ["balance", "spent", "transactions"] as const)
    for (const value of [undefined, 1, -1n]) assert.throws(() => admitDebit(limits, { ...START, [name]: value } as typeof START, debit()), refused(/not in whole lamports/));
  assert.throws(() => admitDebit(limits, START, debit({ networkFee: 0n })), refused(/network fee is unknown/));
});

test("the spending rules agree with an independent oracle at the edges", () => {
  let seed = 0x5eedn, admitted = 0, denied = 0;
  const near = (...anchors: bigint[]) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
    const value = anchors[Number((seed >> 20n) % BigInt(anchors.length))]! + (seed >> 40n) % 3n - 1n;
    return value < 0n ? 0n : value;
  };
  for (let round = 0; round < 4000; round++) {
    const cost = debit({ amount: near(0n, SOL / 5n, SOL / 2n - 5_000n), priorityFee: near(0n, 500_000n), tip: near(0n, 500_000n), rent: near(0n) });
    const total = cost.amount + cost.networkFee + cost.priorityFee + cost.tip + cost.rent;
    const at = { spent: near(0n, 7n * SOL / 10n, 6n * SOL / 5n - total), balance: near(4n * SOL, 2n * SOL + total), transactions: near(0n, 11n) };
    const allowed = total <= SOL / 2n && cost.priorityFee + cost.tip <= 1_000_000n && at.spent + total <= 1_200_000_000n
      && at.balance <= 4n * SOL && at.balance - total >= 2n * SOL && at.transactions < 12n;
    if (allowed) { assert.equal(admitDebit(limits, at, cost).spent, at.spent + total); admitted++; }
    else { assert.throws(() => admitDebit(limits, at, cost), { name: "DevnetWalletRefused" }); denied++; }
  }
  assert.ok(admitted > 300 && denied > 300, admitted + " admitted, " + denied + " refused");
});

// ---- The budget records ----

const WALLET = generateTestSigner().publicKey;
const PLAN = read(planText(WALLET));
const LAST = 1_150; // The last block height of every reservation here.
const reservation = (amount: bigint, message = sha256(String(amount))) =>
  ({ kind: "reserved", message, lastBlockHeight: LAST, amount: String(amount), networkFee: "5000", priorityFee: "0", tip: "0", rent: "0" });
const OPENED = { kind: "opened", address: WALLET, plan: PLAN.sha256 }, FUNDED = { kind: "funded", signature: txid(1) };
const SIGNED = { kind: "signed", signature: txid(2) };
const FUND: Landed = { signature: txid(1), change: 4n * SOL };
/** The stored texts of these records, each sealed after its predecessor. A function makes its record from the budget before it. */
function stored(...list: (object | ((budget: WalletBudget) => object))[]): string[] {
  let seal = "", budget = NO_BUDGET;
  return list.map(one => {
    const sealed = sealRecord(seal, typeof one === "function" ? one(budget) : one);
    seal = sealed.slice(-65, -1);
    // A list may be out of turn on purpose. Then no later record needs the budget.
    try { budget = addRecord(budget, PLAN, sealed); } catch { /* replay() refuses it */ }
    return sealed;
  });
}
const queryOf = ({ reserved }: WalletBudget): WalletQuery => {
  const { id, message, signature } = reserved.at(-1)!;
  return { reservation: id, wallet: WALLET, message, signature };
};
/** The settlement that these landed transactions prove. A reservation that did not land is settled right after its last block. */
const settled = (outcome: string, ...landed: Landed[]) => (budget: WalletBudget) =>
  ({ kind: "settled", outcome, proof: storeProof(evidence(queryOf(budget), snapshot([FUND, ...landed]), LAST + 1)) });
const PAID: Landed = { signature: txid(2), change: -5_100n, paid: true }, FAILED: Landed = { ...PAID, change: -5_000n, failed: true };
/** A copy of `list` with `put` in place of `drop` entries at `at`. */
const splice = (list: readonly string[], at: number, drop: number, ...put: string[]) => [...list.slice(0, at), ...put, ...list.slice(at + drop)];
const replay = (texts: readonly string[]) => texts.reduce((budget, one) => addRecord(budget, PLAN, one), NO_BUDGET);

test("a reservation counts in full whatever its outcome, and an open one is pending", () => {
  const before = [OPENED, FUNDED, reservation(100n)];
  for (const [rest, pending] of [[[], true], [[SIGNED], true], [[SIGNED, settled("executed", PAID)], false],
    [[SIGNED, settled("landed-failed", FAILED)], false], [[SIGNED, settled("not-executed")], false],
    [[settled("not-executed")], false]] as const) {
    const budget = replay(stored(...before, ...rest));
    assert.deepEqual([spentBy(budget), isPending(budget), budget.reserved.length, budget.funding], [5_100n, pending, 1, txid(1)]);
  }
});

test("a changed, dropped, repeated or reordered record is refused, and so is a step out of turn", () => {
  const texts = stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("executed", PAID), reservation(7n));
  assert.equal(replay(texts).records, 6);
  const corrupt = refused(/missing, corrupt or out of order/);
  for (const [at, one] of texts.entries()) {
    for (let byte = 0; byte < one.length; byte++) {
      const changed = Buffer.from(one);
      changed[byte]! ^= 1;
      assert.throws(() => replay(splice(texts, at, 1, changed.toString("latin1"))), corrupt, at + ":" + byte);
    }
    for (const torn of ["", one.slice(0, -1), one.slice(0, 20), one + "\n"]) assert.throws(() => replay(splice(texts, at, 1, torn)), corrupt);
    if (at < texts.length - 1) assert.throws(() => replay(splice(texts, at, 1)), corrupt);
    assert.throws(() => replay(splice(texts, at, 0, one)), corrupt);
  }
  // A whole transaction cut out, with every other file left as it was: the steps still fit, and only the seal shows it.
  const second = { kind: "signed", signature: txid(3) };
  const both = stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("executed", PAID), reservation(7n), second,
    settled("executed", PAID, { ...PAID, signature: txid(3), change: -5_007n }));
  assert.equal(replay(both).reserved.length, 2);
  assert.throws(() => replay(splice(both, 2, 3)), corrupt);
  // Well sealed, but not the next step.
  for (const list of [[FUNDED], [OPENED, OPENED], [OPENED, reservation(1n)], [OPENED, FUNDED, FUNDED], [OPENED, FUNDED, SIGNED],
    [OPENED, FUNDED, reservation(1n), reservation(1n)], [OPENED, FUNDED, reservation(1n), SIGNED, SIGNED],
    [OPENED, FUNDED, { kind: "settled", outcome: "not-executed" }], [OPENED, FUNDED, reservation(1n), settled("executed")],
    [OPENED, FUNDED, reservation(1n), SIGNED, settled("unknown")], [{ ...OPENED, address: SYSTEM }], [{ kind: "reset" }],
    // The signature of an earlier transaction cannot stand for a later reservation, not even one of the same message.
    [OPENED, FUNDED, reservation(100n), SIGNED, settled("executed", PAID), reservation(100n), SIGNED],
    [OPENED, FUNDED, { ...reservation(1n), lastBlockHeight: undefined }], [OPENED, FUNDED, { ...reservation(1n), lastBlockHeight: "1150" }],
    [OPENED, { ...FUNDED, signature: "x" }], [OPENED, FUNDED, { ...reservation(1n), amount: "-1" }], [OPENED, FUNDED, { ...reservation(1n), tip: 0 }],
    [OPENED, FUNDED, { ...reservation(1n), rent: undefined }], [OPENED, FUNDED, { ...reservation(1n), message: "x" }]])
    assert.throws(() => replay(stored(...list)), corrupt, JSON.stringify(list.at(-1)));
  assert.throws(() => replay(stored({ ...OPENED, plan: sha256("another plan") })), refused(/Another plan already used this wallet/));
});

test("finalized history must be complete, with one funding, no top-up and no unrecorded spending", () => {
  const row = (signature: string, change: bigint, paid = false): Landed => ({ signature, change, paid });
  const fund = FUND, opened = replay(stored(OPENED));
  const check = (budget: WalletBudget, ...list: Landed[]) => {
    const { balance, funding } = checkChain(limits, budget, snapshot(list));
    return { balance, funding };
  };
  assert.deepEqual(check(NO_BUDGET), { balance: 0n, funding: null });
  assert.deepEqual(check(opened), { balance: 0n, funding: null });
  assert.deepEqual(check(opened, fund), { balance: 4n * SOL, funding: txid(1) });
  // A row without a lamport change is no funding, but it ends freshness.
  for (const used of [row(txid(9), 0n), fund]) assert.throws(() => check(NO_BUDGET, used), refused(/not fresh, or its budget is missing/));
  // Afterwards anyone may name the wallet. Before the funding, or paid by the wallet itself, such a row is refused.
  assert.deepEqual(check(opened, fund, row(txid(9), 0n)).funding, txid(1));
  const once = refused(/exactly one funding of 4 SOL/);
  for (const wrong of [[row(txid(9), 0n)], [row(txid(9), 0n), fund], [fund, row(txid(9), 0n, true)], [row(txid(1), 4n * SOL - 1n)], [row(txid(1), 2n * SOL)],
    [row(txid(1), 2n * SOL), row(txid(3), 2n * SOL)], [row(txid(1), 1n)], [fund, row(txid(3), -5_000n)], [{ ...fund, paid: true }], [{ ...fund, failed: true }]])
    assert.throws(() => check(opened, ...wrong), once);
  for (const excess of [[row(txid(1), 4n * SOL + 1n)], [fund, row(txid(3), 1n)], [fund, row(txid(3), 4n * SOL)]])
    assert.throws(() => check(opened, ...excess), refused(/above the one funding of 4 SOL/));

  const after = (outcome: string, ...landed: Landed[]) => replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled(outcome, ...landed)));
  const executed = after("executed", PAID), failed = after("landed-failed", FAILED), never = after("not-executed");
  assert.equal(check(executed, fund, PAID).balance, 4n * SOL - 5_100n);
  assert.equal(check(failed, fund, FAILED).balance, 4n * SOL - 5_000n);
  assert.equal(check(never, fund).balance, 4n * SOL);
  // A later top-up is refused even while the balance stays below 4 SOL. So are an empty history and another funding.
  assert.throws(() => check(executed, fund, PAID, row(txid(3), 1n)), once);
  assert.throws(() => check(executed, row(txid(3), 4n * SOL), PAID), once);
  assert.throws(() => check(executed), once);
  for (const [budget, ...list] of [[executed, fund], [failed, fund], [never, fund, PAID], [executed, fund, FAILED], [failed, fund, PAID]] as const)
    assert.throws(() => check(budget, ...list), refused(/outcome and the finalized history disagree/));
  const more = refused(/more than its reservation, or its balances contradict its status/);
  for (const [budget, landed] of [[executed, { ...PAID, change: -5_101n }], [executed, { ...PAID, paid: false }],
    // A transaction that failed takes its fees: not nothing, not more, and it never pays anything out.
    [failed, { ...FAILED, change: -5_001n }], [failed, { ...FAILED, change: 0n }], [failed, { ...FAILED, change: -1n, paid: false }]] as const)
    assert.throws(() => check(budget, fund, landed), more);
});

test("historical balances must run from zero to the finalized balance without a gap", () => {
  const opened = replay(stored(OPENED)), spent = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED));
  const whole = snapshot([FUND, PAID]), [funding, payment] = whole.history as [WalletChain["history"][number], WalletChain["history"][number]];
  assert.equal(checkChain(limits, spent, whole).balance, 4n * SOL - 5_100n);
  const incomplete = refused(/history is incomplete or disagrees with the balance/);
  const gap = (label: string, chain: unknown, budget = spent) => assert.throws(() => checkChain(limits, budget, chain as WalletChain), incomplete, label);
  // The review case: the net change is 4 SOL, and the wallet held 5 SOL before it.
  const shifted = { ...funding, before: 5n * SOL, after: 9n * SOL };
  gap("funding from 5 to 9 SOL", { ...whole, balance: 4n * SOL, history: [shifted] }, opened);
  gap("funding from 5 to 9 SOL, balance 9", { ...whole, balance: 9n * SOL, history: [shifted] }, opened);
  gap("funding from one lamport", { ...whole, balance: 4n * SOL, history: [{ ...funding, before: 1n }] }, opened);
  // The net changes still add up to the balance. Only the second transaction starts elsewhere.
  for (const off of [1n, -1n]) gap("a break between two rows", { ...whole, history: [funding, { ...payment, before: payment.before + off, after: payment.after + off }] });
  gap("a wrong final balance", { ...whole, balance: whole.balance + 1n });
  gap("a wrong order", { ...whole, history: [payment, funding] });
  // More than the funding in between, and back below it at the end.
  const high = [funding, { ...payment, signature: txid(3), paid: false, after: 4n * SOL + 1n }, { ...payment, slot: 102, before: 4n * SOL + 1n }];
  assert.throws(() => checkChain(limits, spent, { ...whole, history: high }), refused(/is, or once was, above the one funding of 4 SOL/));
  const drained = [funding, { ...payment, after: -1n }, { ...payment, signature: txid(3), slot: 102, before: -1n }];
  gap("a negative balance", { ...whole, history: drained });
  for (const [name, values] of Object.entries({ before: [undefined, null, 4_000_000_000, "4000000000", -1n], after: [undefined, null, 3_999_994_900, "1", -1n],
    signature: [undefined, null, "x", txid(1), encodeBase58(new Uint8Array(32).fill(2))], slot: [undefined, null, "101", -1, 1.5, 99, 9_001, NaN],
    failed: [undefined, null, 0, "false"], paid: [undefined, null, 1] }))
    for (const value of values) gap(name + " " + String(value), { ...whole, history: [funding, { ...payment, [name]: value }] });
  for (const change of [{ balance: undefined }, { balance: 3_999_994_900 }, { balance: null }, { slot: undefined }, { slot: -1 }, { slot: 1.5 }, { slot: 100 }])
    gap(JSON.stringify(change), { ...whole, ...change });
  gap("one transaction listed twice", { ...whole, history: [funding, { ...payment, after: payment.before }, { ...payment, slot: 102 }] });
});

test("an outcome is proven only by finalized evidence about exactly the open reservation", () => {
  const signed = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED)), query = queryOf(signed);
  const prove = (landed: Landed[], change: object = {}, budget = signed, height = LAST + 1) =>
    proveOutcome(PLAN, budget, { ...evidence(queryOf(budget), snapshot([FUND, ...landed]), height), ...change });
  // A finalized status is final at any block height. An absent transaction is proven only above its last block.
  for (const height of [0, LAST, LAST + 1]) {
    assert.equal(prove([PAID], {}, signed, height), "executed");
    assert.equal(prove([FAILED], {}, signed, height), "landed-failed");
  }
  assert.equal(prove([]), "not-executed");
  const unsigned = replay(stored(OPENED, FUNDED, reservation(100n)));
  assert.equal(prove([], {}, unsigned), "not-executed");
  for (const budget of [signed, unsigned]) for (const height of [0, LAST - 1, LAST])
    assert.throws(() => prove([], {}, budget, height), refused(/^Outcome unknown\. Don't retry\. The transaction can still land$/), String(height));

  const stays = (reason: RegExp, landed: Landed[], change: object, budget = signed) => {
    assert.throws(() => prove(landed, change, budget), refused(reason), JSON.stringify(change, (_key, value: unknown) => String(value)));
    assert.throws(() => prove(landed, change, budget), refused(/^Outcome unknown\. Don't retry\. /));
  };
  // Another reservation, an earlier one, one of the same message, and another wallet, message or signature.
  const again = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("not-executed"), reservation(100n)));
  const [first, second] = again.reserved;
  assert.deepEqual([first!.message, first!.total], [second!.message, second!.total]);
  assert.notEqual(first!.id, second!.id);
  const about = /The evidence is not about the open reservation/;
  for (const change of [{ reservation: sha256("another") }, { reservation: undefined }, { wallet: SYSTEM }, { message: sha256("another") },
    { signature: txid(3) }, { signature: null }, { signature: undefined }]) for (const landed of [[], [PAID]]) stays(about, landed, change);
  stays(about, [], { reservation: first!.id }, again);
  stays(about, [], { signature: first!.signature }, again);
  for (const budget of [replay(stored(OPENED, FUNDED)), replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("not-executed")))])
    assert.throws(() => proveOutcome(PLAN, budget, evidence(query, snapshot([FUND]), LAST + 1)), refused(about));

  const status = { slot: 101, confirmationStatus: "finalized", err: null };
  for (const landed of [[], [PAID]]) {
    // Not read, read from an older slot, or not finalized.
    for (const change of [{ status: undefined }, { statusSlot: undefined }, { statusSlot: null }, { statusSlot: 8_999 }]) stays(/status of its signature was not read/, landed, change);
    for (const change of [{ confirmationStatus: "processed" }, { confirmationStatus: "confirmed" }, { confirmationStatus: undefined }, { err: undefined }])
      stays(/status is not finalized, or it does not say whether it failed/, landed, { status: { ...status, ...change } });
    for (const change of [{ blockHeight: undefined }, { blockHeight: null }, { blockHeight: "9999" }, { blockHeight: 1e9 + 0.5 }, { blockHeight: NaN }, { slot: undefined }])
      stays(/block height is missing|status of its signature was not read/, landed, change);
  }
  // The balances must be at least as new as the block height, or the transaction could have landed in between.
  stays(/newer than the balances/, [], { slot: 9_001, statusSlot: 9_001 });
  // The status and the balances contradict each other.
  const disagree = /status and the finalized balances disagree/;
  stays(disagree, [], { status });
  stays(disagree, [PAID], { status: null });
  stays(disagree, [FAILED], { status });
  stays(disagree, [PAID], { status: { ...status, err: "AccountInUse" } });
  stays(disagree, [PAID], { status: { ...status, slot: 102 } });
  stays(/history is incomplete/, [], { chain: { ...snapshot([FUND]), balance: 4n * SOL - 5_100n } });
  stays(/history is incomplete/, [PAID], { chain: { ...snapshot([FUND, PAID]), balance: 4n * SOL } });
  // Without a stored signature, a payment of this wallet that nobody recorded may be this very message, whatever it moved.
  for (const change of [-5_100n, 0n]) stays(/unrecorded spending/, [{ ...PAID, change }], {}, unsigned);
  // A failed read never goes back in time.
  const later = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("executed", PAID), reservation(7n)));
  assert.equal(later.slot, 9_000);
  assert.throws(() => checkChain(limits, later, snapshot([FUND, PAID], 8_999)), refused(/older than the last proven outcome/));
});

test("a stored settlement without valid proof is refused on replay", () => {
  const before = [OPENED, FUNDED, reservation(100n), SIGNED], corrupt = refused(/missing, corrupt or out of order/);
  const honest = replay(stored(...before, settled("executed", PAID)));
  assert.deepEqual([honest.reserved[0]!.outcome, spentBy(honest), isPending(honest)], ["executed", 5_100n, false]);
  // The form that an earlier version stored, and every weaker proof, well sealed.
  const change = (edit: (proof: Record<string, any>) => void, outcome = "executed", ...landed: Landed[]) => (budget: WalletBudget) => {
    const record = settled(outcome, ...landed)(budget) as { proof: Record<string, any> };
    edit(record.proof);
    return record;
  };
  for (const record of [{ kind: "settled", outcome: "executed" }, { kind: "settled", outcome: "not-executed" }, { kind: "settled", outcome: "not-executed", proof: null },
    { kind: "settled", outcome: "not-executed", proof: {} }, settled("not-executed", PAID), settled("executed"), settled("landed-failed", PAID),
    change(proof => { proof.blockHeight = LAST; }, "not-executed"), change(proof => { delete proof.status; }, "not-executed"),
    change(proof => { proof.reservation = sha256("another"); }, "executed", PAID), change(proof => { proof.wallet = SYSTEM; }, "executed", PAID),
    change(proof => { proof.status.confirmationStatus = "confirmed"; }, "executed", PAID), change(proof => { delete proof.status.err; }, "executed", PAID),
    change(proof => { proof.chain.history[1].before = "1"; }, "executed", PAID), change(proof => { proof.chain.balance = 3_999_994_900; }, "executed", PAID),
    change(proof => { proof.chain.balance = "-1"; }, "executed", PAID), change(proof => { proof.chain.history.pop(); }, "executed", PAID),
    change(proof => { delete proof.chain; }, "executed", PAID)])
    assert.throws(() => replay(stored(...before, record)), corrupt);
  // Stored evidence reads back as the same evidence. A number that JSON cannot hold is refused, because it would become null.
  const proof = evidence(queryOf(replay(stored(...before))), snapshot([FUND, PAID]), 5);
  assert.deepEqual(readProof(storeProof(proof)), proof);
  for (const number of [NaN, Infinity, 1.5, 2 ** 53]) assert.throws(() => storeProof({ ...proof, status: number as never, statusSlot: number }), refused(/not exact/));
});

// ---- The opened wallet. Each case runs in its own process, because the key path comes from that process's environment ----

/** One finalized devnet, in memory. */
class FakeChain implements DevnetWalletReader {
  genesis: unknown = DEVNET;
  history: Landed[] = [];
  reads = 0;
  slot = 9_000;
  height = 1_000;
  valid: unknown = true;
  constructor(...changes: bigint[]) { this.history = changes.map((change, at) => ({ signature: txid(at + 1), change })); }
  async getGenesisHash() { this.reads++; if (this.genesis === undefined) throw Error("endpoint credential"); return this.genesis as string; }
  async readWallet() { return snapshot(this.history, this.slot); }
  async readBlockhash(_blockhash: string) { return { valid: this.valid as boolean, blockHeight: this.height }; }
  async readOutcome(query: WalletQuery) { return evidence(query, await this.readWallet(), this.height); }
}
/** The last block height of a message that is reserved at the height where a FakeChain starts. */
const LIMIT = 1_150;
function place(root: string) {
  const signer = generateTestSigner();
  const bin = join(root, "bin"), keys = join(root, "keys"), budgets = join(root, "budgets"), path = join(keys, "wallet.json"), ran = join(root, "ran");
  for (const at of [bin, keys]) mkdirSync(at, { mode: 0o700 });
  writeFileSync(path, canary, { mode: 0o600 });
  const prints = (address: string) => writeFileSync(join(bin, "solana-keygen"), `#!/bin/sh\necho x >> '${ran}'\necho '${address}'\n`, { mode: 0o700 });
  prints(signer.publicKey);
  const file = planText(signer.publicKey), store = join(budgets, signer.publicKey);
  const heads = budgets + "-latest", latest = join(heads, signer.publicKey + ".json");
  const open = (chain: DevnetWalletReader, plan = file, approved: string | null = sha256(plan), at = path) =>
    openDevnetWalletForTest(Buffer.from(plan), at, chain, bin, approved, budgets);
  /** Starts of the stand-in CLI. No other program is ever handed the key file. */
  const keyUses = () => existsSync(ran) ? readFileSync(ran, "utf8").length / 2 : 0;
  /** A legacy message of this wallet. Each number gives another message. */
  const message = (n: number, payer = signer) => Uint8Array.from([1, 0, 1, 2, ...Buffer.from(publicBytes(payer.publicKey)), ...new Uint8Array(32), ...new Uint8Array(32).fill(n), 0]);
  /** Reserves, signs and lands one transaction of this cost. */
  const spend = async (wallet: Awaited<ReturnType<typeof open>>, chain: FakeChain, n: number, cost: WalletDebit, change: bigint,
    outcome: "executed" | "landed-failed" = "executed") => {
    const id = await wallet.reserve(message(n), cost);
    const signature = signer.sign(message(n));
    wallet.signed(id, message(n), signature);
    chain.history.push({ signature: encodeBase58(signature), change, failed: outcome === "landed-failed", paid: true });
    assert.equal(await wallet.settle(id), outcome);
  };
  /** Keeps both places of the budget as they are now. Each call of the returned function puts them back. */
  let copies = 0;
  const keep = () => {
    const copy = join(root, "copy-" + copies++);
    mkdirSync(copy, { mode: 0o700 });
    execFileSync("cp", ["-a", budgets, heads, copy]);
    return () => {
      for (const one of [budgets, heads]) rmSync(one, { recursive: true, force: true });
      execFileSync("cp", ["-a", join(copy, "budgets"), join(copy, "budgets-latest"), root]);
    };
  };
  /** Every file of the budget with its content. */
  const contents = () => [budgets, heads].flatMap(one => existsSync(one) ? readdirSync(one, { recursive: true, withFileTypes: true }) : [])
    .map(entry => join(entry.parentPath, entry.name)).sort().map(one => [one, lstatSync(one).isFile() ? readFileSync(one, "utf8") : "directory"]);
  return { signer, prints, keys, path, budgets, store, heads, latest, file, open, keyUses, message, spend, keep, contents };
}
function publicBytes(address: string): Uint8Array {
  let value = 0n;
  for (const char of address) value = value * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char));
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
const open2 = async (at: ReturnType<typeof place>, chain: FakeChain) => {
  await at.open(chain);
  chain.history.push(FUND);
  return at.open(chain);
};
const STOPPED = refused(/^Outcome unknown\. Don't retry\./);
/** One of the two places does not fit the other, or is itself broken. */
const LOST = refused(/^The wallet budget (?:is missing, corrupt or not private|is missing, corrupt or out of order|and the record of its latest state disagree)/);

const cases: Record<string, (root: string) => Promise<void>> = {
  async "an approved plan binds its fresh wallet, and every other plan is refused before key use"(root) {
    const at = place(root), chain = new FakeChain();
    const other = generateTestSigner().publicKey;
    for (const [plan, approved, reason] of [
      [at.file, null, /not the one the owner approved/], [at.file, sha256("another"), /not the one the owner approved/],
      [at.file, sha256(at.file).toUpperCase(), /not the one the owner approved/],
      [planText(at.signer.publicKey, {}, { steps: "changed" }), sha256(at.file), /not the one the owner approved/],
      [planText(other), sha256(at.file), /not the one the owner approved/],
      [planText(null), undefined, /names no wallet, or one that is denied/], [planText(OLD_WALLET), undefined, /names no wallet, or one that is denied/],
      [planText(SYSTEM), undefined, /names no wallet, or one that is denied/], [planText("x"), undefined, /malformed wallet address/],
      [at.file.replace("v2", "v1"), undefined, /not a canonical/]] as const)
      await assert.rejects(at.open(chain, plan, approved), refused(reason));
    assert.deepEqual([at.keyUses(), chain.reads, existsSync(at.budgets)], [0, 0, false]);

    const wallet = await at.open(chain);
    assert.deepEqual([wallet.address, at.keyUses()], [at.signer.publicKey, 1]);
    assert.deepEqual(wallet.budget(), { funded: false, spent: 0n, transactions: 0, pending: false, reservation: null });
    await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/not funded yet/));
    for (const fake of [{ ...wallet }, new Proxy(wallet, {}), Object.create(wallet), null, undefined, "wallet"]) assert.equal(isBoundDevnetWallet(fake), false);
    assert.equal(isBoundDevnetWallet(wallet), true);
    // The approved plan of another wallet does not open this key. That wallet gets no budget either.
    await assert.rejects(at.open(chain, planText(other)), { message: "Devnet signer refused" });
    assert.deepEqual(readdirSync(at.budgets), [at.signer.publicKey]);
  },

  async "the key must be a 600 file in a 700 directory, and all older file checks hold"(root) {
    const at = place(root), chain = new FakeChain();
    const refuses = async (path = at.path) => {
      const before = at.keyUses();
      await assert.rejects(at.open(chain, at.file, undefined, path), { message: "Devnet signer refused" });
      assert.equal(at.keyUses(), before, "the CLI was handed a refused key file");
    };
    for (const mode of [0o400, 0o640, 0o604, 0o660, 0o700, 0o644]) { chmodSync(at.path, mode); await refuses(); }
    chmodSync(at.path, 0o600);
    for (const mode of [0o750, 0o705, 0o755, 0o1700, 0o770]) { chmodSync(at.keys, mode); await refuses(); }
    chmodSync(at.keys, 0o700);
    await refuses(at.path + ".missing");
    await refuses(join(at.keys, ".", "..", "keys", "other.json"));
    linkSync(at.path, join(at.keys, "twin"));
    await refuses();
    rmSync(join(at.keys, "twin"));
    renameSync(at.path, join(at.keys, "real"));
    symlinkSync(join(at.keys, "real"), at.path);
    await refuses();
    rmSync(at.path);
    renameSync(join(at.keys, "real"), at.path);
    at.prints(generateTestSigner().publicKey);
    await assert.rejects(at.open(chain), { message: "Devnet signer refused" });
    assert.equal(existsSync(at.budgets), false);
    at.prints(at.signer.publicKey);
    await at.open(chain);
  },

  async "mainnet, testnet and an unavailable genesis are refused before key use and each reservation"(root) {
    const at = place(root), chain = new FakeChain();
    const denied = { name: "ClusterNotAllowed" };
    for (const genesis of [MAINNET, TESTNET, "", null, undefined]) { chain.genesis = genesis; await assert.rejects(at.open(chain), denied); }
    assert.deepEqual([at.keyUses(), existsSync(at.budgets)], [0, false]);
    chain.genesis = DEVNET;
    const wallet = await open2(at, chain);
    for (const genesis of [MAINNET, undefined]) { chain.genesis = genesis; await assert.rejects(wallet.reserve(at.message(1), debit()), denied); }
    assert.equal(wallet.budget().transactions, 0);
    // A history that cannot be read is unknown, never empty. Its error text stays private.
    chain.genesis = DEVNET;
    chain.readWallet = async () => { throw Error("endpoint credential"); };
    await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/^The finalized wallet history is unavailable$/));
  },

  async "a wallet with history and no budget is not fresh, and only one funding of 4 SOL is accepted"(root) {
    const at = place(root);
    for (const used of [new FakeChain(4n * SOL), new FakeChain(0n), new FakeChain(SOL, -SOL)])
      await assert.rejects(at.open(used), refused(/not fresh, or its budget is missing/));
    assert.deepEqual([existsSync(at.budgets), existsSync(at.heads)], [false, false], "a refused wallet gets no budget");
    await at.open(new FakeChain());
    for (const [chain, reason] of [[new FakeChain(4n * SOL - 1n), /exactly one funding/], [new FakeChain(2n * SOL), /exactly one funding of 4 SOL/],
      [new FakeChain(2n * SOL, 2n * SOL), /exactly one funding/], [new FakeChain(4n * SOL + 1n), /above the one funding/],
      [new FakeChain(4n * SOL, 4n * SOL), /above the one funding/]] as const)
      await assert.rejects(at.open(chain), refused(reason));
    const chain = new FakeChain(4n * SOL), wallet = await at.open(chain);
    assert.equal(wallet.budget().funded, true);
    await at.spend(wallet, chain, 1, costing(SOL / 2n), -SOL / 2n);
    // The balance has room again. A top-up or a second funding stays refused, even after restarting.
    for (const topUp of [1n, SOL / 2n]) {
      chain.history.push({ signature: txid(8), change: topUp });
      await assert.rejects(wallet.reserve(at.message(2), debit()), refused(/a top-up, another amount and unrecorded spending are all refused/));
      await assert.rejects(at.open(chain), refused(/top-up/));
      chain.history.pop();
    }
    await wallet.reserve(at.message(2), debit());
  },

  async "0.5 SOL per transaction and 1.2 SOL in total are accepted exactly; one lamport more is refused"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    await assert.rejects(wallet.reserve(at.message(1), costing(SOL / 2n + 1n)), refused(/One transaction would exceed/));
    assert.equal(wallet.budget().transactions, 0, "a refused debit stores nothing");
    await at.spend(wallet, chain, 1, costing(SOL / 2n), -SOL / 2n);
    // Proceeds fill the wallet up again. They free no budget.
    await at.spend(wallet, chain, 2, costing(SOL / 2n), SOL / 2n);
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL, transactions: 2, pending: false, reservation: null });
    await assert.rejects(wallet.reserve(at.message(3), costing(SOL / 5n + 1n)), refused(/cumulative spending limit/));
    await at.spend(wallet, chain, 3, costing(SOL / 5n), -SOL / 5n);
    assert.equal(wallet.budget().spent, 6n * SOL / 5n);
    await assert.rejects(wallet.reserve(at.message(4), debit({ networkFee: 1n })), refused(/cumulative spending limit/));
  },

  async "a debit that would leave less than the floor is refused and stores nothing"(root) {
    // The caps alone keep 2.8 SOL in the wallet. A plan with a higher floor shows that the opened wallet enforces it.
    const at = place(root), chain = new FakeChain(), plan = planText(at.signer.publicKey, { floorLamports: 3_500_000_000 });
    await at.open(chain, plan);
    chain.history.push({ signature: txid(1), change: 4n * SOL });
    const wallet = await at.open(chain, plan);
    await at.spend(wallet, chain, 1, costing(2n * SOL / 5n), -2n * SOL / 5n);
    const below = refused(/below the plan's floor/), before = readdirSync(at.store);
    for (const one of [wallet, await at.open(chain, plan)]) await assert.rejects(one.reserve(at.message(2), costing(SOL / 10n + 1n)), below);
    assert.deepEqual([readdirSync(at.store), wallet.budget().transactions], [before, 1]);
    await at.spend(wallet, chain, 2, costing(SOL / 10n), -SOL / 10n);
    assert.equal((await chain.readWallet()).balance, 7n * SOL / 2n);
    await assert.rejects(wallet.reserve(at.message(3), debit({ networkFee: 1n })), below);
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 2, pending: false, reservation: null });
  },

  async "a restart keeps the budget, failed transactions count, and the thirteenth transaction is refused"(root) {
    const at = place(root), chain = new FakeChain();
    await open2(at, chain);
    for (let n = 1; n <= 12; n++) // Each round opens the wallet again, as a new process and a new run id do.
      await at.spend(await at.open(chain), chain, n, costing(SOL / 10n), n % 2 ? -5_000n : -SOL / 10n, n % 2 ? "landed-failed" : "executed");
    const wallet = await at.open(chain);
    assert.deepEqual(wallet.budget(), { funded: true, spent: 6n * SOL / 5n, transactions: 12, pending: false, reservation: null });
    await assert.rejects(wallet.reserve(at.message(13), debit()), refused(/no transaction left/));
    for (const one of [...readdirSync(at.store).map(name => join(at.store, name)), at.latest]) assert.equal(lstatSync(one).mode & 0o7777, 0o600);
    for (const one of [at.budgets, at.store, at.heads]) assert.equal(lstatSync(one).mode & 0o7777, 0o700);
    assert.deepEqual(readdirSync(at.heads), [at.signer.publicKey + ".json"]);
    // Another approved plan, for example with tighter limits, cannot take the wallet over.
    await assert.rejects(at.open(chain, planText(at.signer.publicKey, { maxTransactions: 11 })), refused(/Another plan already used this wallet/));
  },

  async "an unknown outcome keeps its reservation and stops the wallet until it is proven"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n));
    for (const one of [wallet, await at.open(chain)]) {
      assert.deepEqual(one.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true, reservation: id });
      await assert.rejects(one.reserve(at.message(2), debit()), STOPPED);
      await assert.rejects(one.settle(id), refused(/The transaction can still land/), "nothing stored a signature, but one may have left");
    }
    const signature = at.signer.sign(at.message(1)), wrong = refused(/not this wallet's for the reserved message/);
    assert.throws(() => wallet.signed(id, at.message(2), at.signer.sign(at.message(2))), wrong);
    assert.throws(() => wallet.signed(id, at.message(1), at.signer.sign(at.message(2))), wrong);
    assert.throws(() => wallet.signed(id, at.message(1), new Uint8Array(64)), wrong);
    assert.throws(() => wallet.signed(sha256("another"), at.message(1), signature), refused(/names no open reservation/));
    wallet.signed(id, at.message(1), signature);
    await assert.rejects(wallet.reserve(at.message(2), debit()), STOPPED);
    // It landed. Only the finalized history of the wallet's own reader shows that.
    await assert.rejects(wallet.settle(id), refused(/The transaction can still land/));
    chain.history.push({ signature: encodeBase58(signature), change: -SOL / 2n, paid: true });
    assert.equal(await wallet.settle(id), "executed");
    await assert.rejects(wallet.settle(id), refused(/names no open reservation/), "settled once");

    // Never signed. It settles one block after its last one. It still counts.
    const second = await wallet.reserve(at.message(2), debit());
    for (const height of [1_000, LIMIT - 1, LIMIT]) { chain.height = height; await assert.rejects(wallet.settle(second), refused(/can still land/)); }
    chain.height = LIMIT + 1;
    assert.equal(await (await at.open(chain)).settle(second), "not-executed");
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n + 5_000n, transactions: 2, pending: false, reservation: null });
    await assert.rejects(wallet.reserve(at.message(3, generateTestSigner()), debit()), refused(/another fee payer/));
  },

  async "a reservation needs a message whose last block height is known"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), asked: string[] = [];
    const before = at.contents();
    for (const [valid, height] of [[false, 1_000], [null, 1_000], ["true", 1_000], [true, undefined], [true, -1], [true, 1.5], [true, "1000"]] as const) {
      Object.assign(chain, { valid, height });
      await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/has no known last block height/), String(valid) + " " + String(height));
    }
    Object.assign(chain, { valid: true, height: 1_000 });
    chain.readBlockhash = async blockhash => { asked.push(blockhash); throw Error("endpoint credential"); };
    await assert.rejects(wallet.reserve(at.message(7), debit()), refused(/^The blockhash could not be checked$/));
    assert.deepEqual(asked, [encodeBase58(new Uint8Array(32).fill(7))], "the blockhash is read from the message itself");
    const cut = at.message(7).slice(0, 4 + 64 + 31), long = at.message(7);
    long[3] = 128;
    for (const bytes of [cut, long]) await assert.rejects(wallet.reserve(bytes, debit()), refused(/no readable blockhash/));
    assert.deepEqual(at.contents(), before, "nothing was stored");
  },

  async "only finalized evidence from the wallet's own reader settles its one open reservation"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n)), signature = at.signer.sign(at.message(1));
    wallet.signed(id, at.message(1), signature);
    const landed: Landed = { signature: encodeBase58(signature), change: -SOL / 2n, paid: true };
    const before = at.contents(), honest = chain.readOutcome;
    const stays = async (label: string, reason: object, run: () => Promise<unknown> = () => wallet.settle(id)) => {
      await assert.rejects(run, reason, label);
      assert.deepEqual(at.contents(), before, label);
      assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true, reservation: id }, label);
    };
    // The message has expired, so honest evidence exists. A caller's word is still no evidence, whatever else it passes.
    chain.height = LIMIT + 1;
    const settle = wallet.settle as (...words: unknown[]) => Promise<unknown>;
    for (const words of [["not-executed"], ["executed"], ["landed-failed"], [], [null], [""], [sha256("another")], [{ id }],
      ["not-executed", { blockHeight: 9_999, signatureStatus: null }]])
      await stays("the verdict " + JSON.stringify(words), refused(/An outcome is never taken from the caller/), () => settle(...words));

    const status = { slot: 101, confirmationStatus: "finalized", err: null };
    for (const [label, change, history = []] of [
      ["another reservation", { reservation: sha256("another") }], ["another wallet", { wallet: SYSTEM }], ["another message", { message: sha256("another") }],
      ["another signature", { signature: txid(7) }], ["the message before its last block", { blockHeight: LIMIT - 1 }], ["at its last block", { blockHeight: LIMIT }],
      ["no block height", { blockHeight: undefined }], ["no status", { status: undefined }], ["an older status", { statusSlot: 8_999 }],
      ["processed", { status: { ...status, confirmationStatus: "processed" } }, [landed]], ["confirmed", { status: { ...status, confirmationStatus: "confirmed" } }, [landed]],
      ["no err", { status: { slot: 101, confirmationStatus: "finalized" } }, [landed]], ["a status without a balance change", { status }],
      ["a balance change without a status", { status: null }, [landed]], ["no balances", { chain: undefined }],
      ["a balance that does not add up", { chain: { ...snapshot([FUND]), balance: 1n } }], ["an unsafe number", { blockHeight: NaN }]] as [string, object, Landed[]?][]) {
      chain.history = [FUND, ...history];
      chain.readOutcome = async query => ({ ...await honest.call(chain, query), ...change });
      await stays(label, STOPPED);
      if (history.length === 0) await assert.rejects(wallet.reserve(at.message(2), debit()), STOPPED, label);
    }
    chain.history = [FUND];
    for (const reply of [async () => { throw Error("endpoint credential"); }, async () => undefined, async () => null, async () => "not-executed"]) {
      chain.readOutcome = reply as never;
      await stays("a failed reader", refused(/^Outcome unknown\. Don't retry\. The finalized evidence is unavailable$/));
    }
    // Another cluster, before the read and in the middle of it.
    chain.genesis = MAINNET;
    await stays("mainnet", { name: "ClusterNotAllowed" });
    chain.genesis = DEVNET;
    chain.readOutcome = async query => { const found = await honest.call(chain, query); chain.genesis = TESTNET; return found; };
    await stays("a cluster that changes", { name: "ClusterNotAllowed" });
    chain.genesis = DEVNET;
    for (const one of [wallet, await at.open(chain)]) await assert.rejects(one.reserve(at.message(2), debit()), STOPPED);

    // The honest answer settles exactly this reservation. Its budget stays spent after a restart.
    chain.readOutcome = honest;
    assert.equal(await wallet.settle(id), "not-executed");
    const proof = (JSON.parse(readFileSync(join(at.store, "004.json"), "utf8").split("\n", 1)[0]!) as { proof: object }).proof;
    assert.deepEqual(readProof(proof), evidence({ reservation: id, wallet: wallet.address, message: sha256(at.message(1)), signature: encodeBase58(signature) },
      snapshot([FUND]), LIMIT + 1));
    for (const one of [wallet, await at.open(chain)])
      assert.deepEqual(one.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: false, reservation: null });
    // The same message again is another reservation. Neither the old identifier nor the old signature serves it.
    const again = await wallet.reserve(at.message(1), debit());
    assert.notEqual(again, id);
    await assert.rejects(wallet.settle(id), refused(/names no open reservation/));
    assert.throws(() => wallet.signed(id, at.message(1), signature), refused(/names no open reservation/));
    assert.throws(() => wallet.signed(again, at.message(1), signature), { name: "DevnetWalletRefused" });
    assert.equal(wallet.budget().reservation, again);
  },

  async "a budget that changes during the read decides, not the budget before it"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), other = await at.open(chain);
    const honest = chain.readOutcome;
    const during = (run: () => unknown) => {
      chain.readOutcome = async query => { chain.readOutcome = honest; const found = await honest.call(chain, query); await run(); return found; };
    };
    // Another process stores the signature while this one proves that nothing was signed.
    const first = await wallet.reserve(at.message(1), costing(SOL / 2n));
    chain.height = LIMIT + 1;
    during(() => other.signed(first, at.message(1), at.signer.sign(at.message(1))));
    await assert.rejects(wallet.settle(first), refused(/^Outcome unknown\. Don't retry\. The evidence is not about the open reservation$/));
    assert.equal(wallet.budget().reservation, first);
    // Another process settles it and reserves the next one. The late evidence must not settle that one.
    let second = "";
    during(async () => { await other.settle(first); second = await other.reserve(at.message(2), debit()); });
    await assert.rejects(wallet.settle(first), refused(/names no open reservation/));
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n + 5_000n, transactions: 2, pending: true, reservation: second });
  },

  async "losing any recorded budget data stops the wallet, before and after its funding"(root) {
    const at = place(root), chain = new FakeChain();
    let wallet = await at.open(chain), id = "";
    const signature = at.signer.sign(at.message(1)), record = (index: number) => join(at.store, "00" + index + ".json");
    /** Every use is refused, twice, and nothing is repaired. Then the kept files come back and are accepted. */
    const refuses = async (label: string, lose: () => void) => {
      const restore = at.keep(), whole = wallet.budget();
      lose();
      const left = at.contents();
      for (let round = 0; round < 2; round++) {
        await assert.rejects(at.open(chain), LOST, label);
        assert.throws(() => wallet.budget(), LOST, label);
        await assert.rejects(wallet.reserve(at.message(2), debit()), LOST, label);
        assert.throws(() => wallet.signed(id, at.message(1), signature), LOST, label);
        await assert.rejects(wallet.settle(id), LOST, label);
      }
      assert.deepEqual(at.contents(), left, label);
      restore();
      for (const one of [wallet, await at.open(chain)]) assert.deepEqual(one.budget(), whole, label);
    };
    const places = async (when: string) => {
      const kept = readFileSync(at.latest, "utf8");
      await refuses(when + ": the wallet's budget", () => rmSync(at.store, { recursive: true }));
      await refuses(when + ": an emptied budget", () => { for (const name of readdirSync(at.store)) rmSync(join(at.store, name)); });
      await refuses(when + ": an emptied budget beside a latest state of nothing", () => {
        for (const name of readdirSync(at.store)) rmSync(join(at.store, name));
        writeFileSync(at.latest, latestRecord(at.signer.publicKey, NO_BUDGET));
      });
      await refuses(when + ": all budgets", () => rmSync(at.budgets, { recursive: true }));
      await refuses(when + ": the latest state", () => rmSync(at.latest));
      await refuses(when + ": a budget of the earlier format", () => rmSync(at.heads, { recursive: true }));
      for (const bad of ["", "{}\n", kept.trimEnd(), kept + "\n", kept.replace("\"records\":", "\"records\":1"), kept.replace(/"seal":"./, "\"seal\":\"x"),
        kept.replace(at.signer.publicKey, SYSTEM)])
        await refuses(when + ": a corrupt latest state " + bad.slice(0, 90), () => writeFileSync(at.latest, bad));
    };
    await places("before the funding");
    chain.history.push(FUND);
    wallet = await at.open(chain);
    // With both places gone nothing local is left to compare. The funding in the finalized history still refuses a new start.
    const restore = at.keep();
    for (const one of [at.budgets, at.heads]) rmSync(one, { recursive: true });
    for (let round = 0; round < 2; round++) await assert.rejects(at.open(chain), refused(/not fresh, or its budget is missing/));
    assert.throws(() => wallet.budget(), LOST);
    assert.deepEqual(at.contents(), []);
    restore();
    const older = readFileSync(at.latest, "utf8");
    await places("after the funding");

    // The case of the review: 0.5 SOL is reserved and has not landed. Without the last record nothing looked spent.
    id = await wallet.reserve(at.message(1), costing(SOL / 2n));
    await refuses("the last reservation", () => rmSync(record(2)));
    wallet.signed(id, at.message(1), signature);
    await refuses("the last signature", () => rmSync(record(3)));
    await refuses("the last two records", () => { for (const index of [2, 3]) rmSync(record(index)); });
    chain.height = LIMIT + 1;
    const open = at.keep();
    assert.equal(await wallet.settle(id), "not-executed");
    // Old copies of both places fit each other. The wallet that is open remembers more.
    const settledAll = at.keep();
    open();
    assert.throws(() => wallet.budget(), LOST);
    await assert.rejects(wallet.settle(id), LOST);
    settledAll();
    await refuses("the last settlement", () => rmSync(record(4)));
    await refuses("the last transaction", () => { for (const index of [2, 3, 4]) rmSync(record(index)); });
    await refuses("an older latest state", () => writeFileSync(at.latest, older));
    assert.deepEqual((await at.open(chain)).budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: false, reservation: null });
  },

  async "a failure between the two writes leaves nothing to sign with"(root) {
    const at = place(root), chain = new FakeChain(), { fsyncSync, openSync, renameSync } = fs;
    const patch = (change: object) => { Object.assign(fs, { fsyncSync, openSync, renameSync }, change); syncBuiltinESMExports(); };
    const fails = (path: string) => ({ openSync: (at: string, ...rest: [string]) => { if (at === path) throw Error("disk"); return openSync(at, ...rest); } });
    // A wallet whose very first write was cut short is never taken for a new one.
    patch({ renameSync() { throw Error("disk"); } });
    await assert.rejects(at.open(chain), refused(/could not be recorded/));
    patch({});
    for (let round = 0; round < 2; round++) await assert.rejects(at.open(chain), LOST);
    for (const one of [at.budgets, at.heads]) rmSync(one, { recursive: true });

    const wallet = await open2(at, chain), other = await at.open(chain), fresh = at.keep();
    for (const broken of [fails(at.store), fails(at.latest + ".next"), { renameSync() { throw Error("disk"); } }]) {
      patch(broken);
      await assert.rejects(wallet.reserve(at.message(1), costing(SOL / 2n)), refused(/could not be recorded/));
      patch({});
      assert.equal(existsSync(join(at.store, "002.json")), true, "the reservation is kept, and only its second half is missing");
      for (const one of [wallet, other]) {
        assert.throws(() => one.budget(), LOST);
        await assert.rejects(one.reserve(at.message(2), debit()), LOST);
      }
      for (let round = 0; round < 2; round++) await assert.rejects(at.open(chain), LOST);
      fresh();
    }
    // Both halves are written and only the last sync fails. The caller gets no identifier, and the reservation stays open.
    patch(fails(at.heads));
    await assert.rejects(wallet.reserve(at.message(1), costing(SOL / 2n)), refused(/could not be recorded/));
    patch({});
    const { spent, pending } = (await at.open(chain)).budget();
    assert.deepEqual([spent, pending], [SOL / 2n, true]);
    await assert.rejects(other.reserve(at.message(2), debit()), STOPPED);
    fresh();

    // While one writer is between its two writes, another signer cannot use either the old or the new state.
    // The record is on disk before the latest state names it, and both are before the caller gets the identifier.
    const order: string[] = [];
    patch({ fsyncSync(fd: number) { order.push(realpathSync("/proc/self/fd/" + fd)); fsyncSync(fd); }, renameSync(from: string, to: string) {
      order.push("rename");
      assert.throws(() => other.budget(), LOST);
      assert.throws(() => other.signed(sha256("any"), at.message(1), at.signer.sign(at.message(1))), LOST);
      renameSync(from, to);
    } });
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n));
    patch({});
    assert.deepEqual(order, [join(at.store, "002.json"), at.store, at.latest + ".next", "rename", at.heads]);
    assert.equal(other.budget().reservation, id);
  },

  async "of many concurrent reservations exactly one is stored"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), second = await at.open(chain);
    const results = await Promise.allSettled([wallet, second, wallet, second].map((one, n) => one.reserve(at.message(n), costing(SOL / 2n))));
    assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected", "rejected", "rejected"]);
    for (const result of results) if (result.status === "rejected") assert.equal(result.reason.name, "DevnetWalletRefused");
    const [stored] = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    for (const one of [wallet, second]) assert.deepEqual(one.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true, reservation: stored });
  },

  async "separate processes cannot reserve the same budget twice"(root) {
    const at = place(root), chain = new FakeChain();
    await open2(at, chain);
    const racers = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>(done => {
      spawn(process.execPath, [self, "race", root, at.signer.publicKey], { stdio: "ignore",
        env: { BARK_FRONTIER_PROFILE: "test", BARK_DEVNET_KEYPAIR: at.path } }).on("close", done);
    })));
    assert.deepEqual(racers.sort(), [0, 7, 7, 7]);
    assert.equal(readdirSync(at.store).length, 3);
    // The winner's reservation is whole in both places. No racer that lost took a record away or left half of one.
    const { spent, transactions, pending } = (await at.open(chain)).budget();
    assert.deepEqual([spent, transactions, pending, readdirSync(at.heads).length], [SOL / 2n, 1, true, 1]);
  },

  async "a started wallet is refused when its budget is missing, changed or exposed"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    await at.spend(wallet, chain, 1, costing(SOL / 2n), -SOL / 2n);
    const names = readdirSync(at.store).sort();
    assert.deepEqual(names, ["000.json", "001.json", "002.json", "003.json", "004.json"]);
    const refuses = async (label: string) => {
      await assert.rejects(at.open(chain), LOST, label);
      await assert.rejects(wallet.reserve(at.message(2), debit()), LOST, label);
    };
    for (const name of names) {
      const file = join(at.store, name), kept = readFileSync(file, "utf8");
      rmSync(file);
      await refuses("missing " + name);
      for (const bad of ["", kept.slice(0, 30), kept.replace(/[0-9]/, digit => digit === "1" ? "2" : "1")]) {
        writeFileSync(file, bad, { mode: 0o600 });
        await refuses("changed " + name);
      }
      rmSync(file);
      symlinkSync(at.path, file);
      await refuses("linked " + name);
      rmSync(file);
      writeFileSync(file, kept, { mode: 0o600 });
      chmodSync(file, 0o666);
      await refuses("writable " + name);
      chmodSync(file, 0o600);
    }
    writeFileSync(join(at.store, "notes.txt"), "");
    await refuses("an unknown file");
    rmSync(join(at.store, "notes.txt"));
    const kept = readFileSync(at.latest, "utf8");
    chmodSync(at.latest, 0o622);
    await refuses("a writable record of the latest state");
    rmSync(at.latest);
    writeFileSync(join(root, "elsewhere"), kept, { mode: 0o600 });
    symlinkSync(join(root, "elsewhere"), at.latest);
    await refuses("a linked record of the latest state");
    rmSync(at.latest);
    writeFileSync(at.latest, kept, { mode: 0o600 });
    await wallet.reserve(at.message(2), debit());
  },
};

/** The first directory on the way up that others can change. The signer refuses such a place. */
function untrusted(start: string): string | undefined {
  for (let at = start; ; at = dirname(at)) {
    const stat = lstatSync(at);
    if (stat.uid !== 0 && stat.uid !== process.getuid!() || (stat.mode & 0o022) !== 0 && (stat.mode & 0o1000) === 0) return at;
    if (at === dirname(at)) return undefined;
  }
}

if (chosen === "race") {
  // One reservation by a separate process, for the concurrency case. Exit 0 stored, 7 refused.
  const at = { bin: join(root!, "bin"), budgets: join(root!, "budgets"), path: join(root!, "keys", "wallet.json") };
  const file = planText(racer!), { openSync } = fs, deadline = Date.now() + 20_000;
  // A barrier: all four racers have admitted their debit before any of them creates the record.
  fs.openSync = (path, ...rest) => {
    if (String(path).endsWith("002.json")) {
      writeFileSync(join(root!, "ready-" + process.pid), "");
      while (readdirSync(root!).filter(name => name.startsWith("ready-")).length < 4 && Date.now() < deadline)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    return openSync(path, ...rest);
  };
  syncBuiltinESMExports();
  try {
    const wallet = await openDevnetWalletForTest(Buffer.from(file), at.path, new FakeChain(4n * SOL), at.bin, sha256(file), at.budgets);
    await wallet.reserve(Uint8Array.from([1, 0, 1, 2, ...publicBytes(racer!), ...new Uint8Array(65)]), costing(SOL / 2n));
  } catch (error) {
    // On a busy host the stand-in CLI may time out. Then that racer stores nothing either.
    process.exitCode = (error as Error).name === "DevnetWalletRefused" || (error as Error).message === "Devnet signer refused" ? 7 : 1;
  }
} else if (chosen !== undefined) await cases[chosen]!(root!);
else {
  const base = [realpathSync(tmpdir()), "/tmp"].find(at => untrusted(at) === undefined);
  for (const name of Object.keys(cases)) test(name, t => {
    if (base === undefined) {
      assert.ok(process.env.GITHUB_ACTIONS === undefined, "no temporary directory here is safe from other users");
      t.skip("no temporary directory here is safe from other users");
      return;
    }
    const at = realpathSync(mkdtempSync(join(base, "bark-wallet-binding-")));
    t.after(() => rmSync(at, { recursive: true, force: true }));
    const child = spawnSync(process.execPath, [self, name, at],
      { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "test", BARK_DEVNET_KEYPAIR: join(at, "keys", "wallet.json") } });
    assert.equal(child.status, 0, child.stderr);
    assert.ok(!(child.stdout + child.stderr).includes(canary));
  });

  test("the devnet entry point reads its approval from the script alone; none is recorded", async () => {
    const script = readFileSync(join(repository, "scripts", "frontier", "devnet-e2e-rehearsal.mjs"), "utf8");
    assert.deepEqual(script.match(/^export const APPROVED_PLAN_SHA256 = .*$/gm), ["export const APPROVED_PLAN_SHA256 = null;"]);
    const bytes = Buffer.from(planText(generateTestSigner().publicKey));
    await assert.rejects(openDevnetWallet(bytes, "/unused", new FakeChain()), { message: "Devnet profile required" });
    const keys = new URL("../src/keys.js", import.meta.url).href;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { openDevnetWallet, openDevnetWalletForTest } = await import(process.argv[1]);
      const plan = Buffer.from(process.argv[2]), digest = process.argv[3], touched = [];
      const reader = new Proxy({}, { get(_, name) { touched.push(name); } });
      const reason = async run => { try { await run(); return "opened"; } catch (error) { return error.message; } };
      console.log(JSON.stringify([await reason(() => openDevnetWallet(plan, "/unused", reader)),
        await reason(() => openDevnetWallet(plan, "/unused", reader, "/bin", digest, "/tmp")),
        await reason(() => openDevnetWalletForTest(plan, "/unused", reader, "/bin", digest, "/tmp")), touched.length]));`,
    keys, bytes.toString(), sha256(bytes)], { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "devnet" } });
    assert.equal(child.status, 0, child.stderr);
    const unapproved = "The wallet plan is not the one the owner approved";
    assert.deepEqual(JSON.parse(child.stdout), [unapproved, unapproved, "Test profile required", 0]);
  });
}
