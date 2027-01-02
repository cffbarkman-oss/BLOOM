// synthetic: true. Offline. The "key file" is a text canary, the CLI is a stand-in and the chain is a fake in memory.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test as register } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeBase58, isOnCurve } from "@bark/solana";
import { addRecord, admitDebit, checkChain, isPending, isTransactionError, latestRecord, NO_BUDGET, proveOutcome, readProof, readWalletPlan, sealRecord, spentBy,
  storeChain, storeProof, WALLET_TERMS, type WalletBudget, type WalletChain, type WalletDebit, type WalletEvidence, type WalletQuery } from "../src/devnet-wallet-binding.js";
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
interface Landed { signature: string; change: bigint; err?: unknown; paid?: boolean; slot?: number }
const CUSTOM = { InstructionError: [0, { Custom: 1 }] };
/** This devnet skipped its first 300 slots. Since then every slot has one block. */
const SKIPPED = 300;
/** `chain` at a later slot. Each new transaction starts from the balance that the one before it left. */
function extend({ balance, history }: WalletChain, list: readonly Landed[], slot: number): WalletChain {
  const added = list.map(({ signature, change, err = null, paid = false, slot: landed = slot }) =>
    ({ signature, slot: landed, err, paid, before: balance, after: balance += change }));
  return { slot, balance, history: [...history, ...added] };
}
/** The whole history, with one transaction every 100 slots from slot 1,000 on, as it is seen 50 slots after the last one. */
const snapshot = (list: readonly Landed[], slot = 950 + 100 * list.length) =>
  extend(NO_BUDGET.chain, list.map((one, at) => ({ slot: 1_000 + 100 * at, ...one })), slot);
/** What an honest reader answers about one reservation. */
function evidence(query: WalletQuery, chain: WalletChain): WalletEvidence {
  const row = chain.history.find(one => one.signature === query.signature);
  return { ...query, blockHeight: chain.slot - SKIPPED, slot: chain.slot, chain, ...query.signature === null ? {} : { statusSlot: chain.slot,
    status: row ? { slot: row.slot, confirmations: null, confirmationStatus: "finalized", err: row.err } : null } };
}
/** A debit of exactly `total`. With a priority fee it uses every cost there is. The devnet fake below quotes the network fee alone. */
const costing = (total: bigint, priorityFee = 0n) =>
  debit({ amount: total - 5_000n - priorityFee - 400_000n - 2_039_280n, priorityFee, tip: 400_000n, rent: 2_039_280n });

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
  const half = costing(SOL / 2n, 600_000n);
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
/** A reservation that is made right when the last stored snapshot was read. */
const reservation = (amount: bigint, change: object = {}) => ({ chain }: WalletBudget) => ({ kind: "reserved", message: sha256(String(amount)),
  blockHeight: chain.slot - SKIPPED, slot: chain.slot, amount: String(amount), networkFee: "5000", priorityFee: "0", tip: "0", rent: "0",
  chain: storeChain(chain), ...change });
const FUND: Landed = { signature: txid(1), change: 4n * SOL };
const OPENED = { kind: "opened", address: WALLET, plan: PLAN.sha256, chain: storeChain(snapshot([])) };
const FUNDED = { kind: "funded", chain: storeChain(snapshot([FUND])) };
const SIGNED = { kind: "signed", signature: txid(2) };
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
/** What the open reservation's own transactions did: they land 50 slots after it. Without any, its last block has just passed. */
const later = ({ chain }: WalletBudget, landed: readonly Landed[], wait = landed.length > 0 ? 100 : 151) =>
  extend(chain, landed.map(one => ({ slot: chain.slot + 50, ...one })), chain.slot + wait);
/** The settlement that these landed transactions prove. A reservation that did not land is settled right after its last block. */
const settled = (outcome: string, ...landed: Landed[]) => (budget: WalletBudget) =>
  ({ kind: "settled", outcome, proof: storeProof(evidence(budget.reserved.length > 0 ? queryOf(budget)
    : { reservation: "", wallet: WALLET, message: "", signature: null }, later(budget, landed))) });
const PAID: Landed = { signature: txid(2), change: -5_100n, paid: true }, FAILED: Landed = { ...PAID, change: -5_000n, err: CUSTOM };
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
    settled("executed", { ...PAID, signature: txid(3), change: -5_007n }));
  assert.equal(replay(both).reserved.length, 2);
  assert.throws(() => replay(splice(both, 2, 3)), corrupt);
  // Well sealed, but not the next step.
  for (const list of [[FUNDED], [OPENED, OPENED], [OPENED, reservation(1n)], [OPENED, FUNDED, FUNDED], [OPENED, FUNDED, SIGNED],
    [OPENED, FUNDED, reservation(1n), reservation(1n)], [OPENED, FUNDED, reservation(1n), SIGNED, SIGNED],
    [OPENED, FUNDED, { kind: "settled", outcome: "not-executed" }], [OPENED, FUNDED, reservation(1n), settled("executed")],
    [OPENED, FUNDED, reservation(1n), SIGNED, settled("unknown")], [{ ...OPENED, address: SYSTEM }], [{ kind: "reset" }],
    // The signature of an earlier transaction cannot stand for a later reservation, not even one of the same message.
    [OPENED, FUNDED, reservation(100n), SIGNED, settled("executed", PAID), reservation(100n), SIGNED],
    // A record without its snapshot, such as one of the earlier format, and a start that is not fresh or not funded.
    [{ ...OPENED, chain: undefined }], [{ ...OPENED, chain: FUNDED.chain }], [OPENED, { ...FUNDED, chain: undefined, signature: txid(1) }],
    [OPENED, { ...FUNDED, chain: OPENED.chain }],
    ...[{ amount: "-1" }, { tip: 0 }, { rent: undefined }, { message: "x" }, { chain: undefined }, { chain: OPENED.chain }, { blockHeight: undefined },
      { blockHeight: "750" }, { slot: undefined }, { slot: "1050" }, { blockHeight: 1_051 }, { slot: 1_051 }, { blockHeight: -1 }, { slot: 749 },
      // Slots 950, 1,000 and 1,050 hold blocks that the records name. So the height is at least 3 there. Read one slot earlier, that slot holds the third.
      { blockHeight: 0 }, { blockHeight: 2 }, { blockHeight: 2, slot: 1_049 }]
      .map(change => [OPENED, FUNDED, reservation(1n, change)]),
    // A snapshot is stored on its own only when it shows something new, never before the funding.
    [{ kind: "observed", chain: OPENED.chain }], [OPENED, { ...FUNDED, kind: "observed" }], [OPENED, FUNDED, { ...FUNDED, kind: "observed" }],
    [OPENED, FUNDED, { kind: "observed", chain: storeChain(snapshot([FUND], 2_000)) }], [OPENED, FUNDED, { kind: "observed" }]])
    assert.throws(() => replay(stored(...list)), corrupt, list.length + ": " + String(JSON.stringify(stored(...list).at(-1))));
  // A snapshot of the same slot or a later one is fine, and so is an older block height before a newer snapshot.
  for (const change of [{}, { chain: storeChain(snapshot([FUND], 1_060)) }, { blockHeight: 749, slot: 1_049 }, { blockHeight: 3 }, { blockHeight: 3, slot: 1_049 }])
    assert.equal(replay(stored(OPENED, FUNDED, reservation(1n, change))).reserved.length, 1);
  assert.throws(() => replay(stored({ ...OPENED, plan: sha256("another plan") })), refused(/Another plan already used this wallet/));
});

test("finalized history must be complete, with one funding, no top-up and no unrecorded spending", () => {
  const row = (signature: string, change: bigint, paid = false): Landed => ({ signature, change, paid });
  const fund = { ...FUND }, opened = replay(stored(OPENED));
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
    [row(txid(1), 2n * SOL), row(txid(3), 2n * SOL)], [row(txid(1), 1n)], [fund, row(txid(3), -5_000n)], [{ ...fund, paid: true }], [{ ...fund, err: CUSTOM }]])
    assert.throws(() => check(opened, ...wrong), once);
  for (const excess of [[row(txid(1), 4n * SOL + 1n)], [fund, row(txid(3), 1n)], [fund, row(txid(3), 4n * SOL)]])
    assert.throws(() => check(opened, ...excess), refused(/above the one funding of 4 SOL/));

  const after = (outcome: string, ...landed: Landed[]) => replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled(outcome, ...landed)));
  const executed = after("executed", PAID), failed = after("landed-failed", FAILED), never = after("not-executed");
  assert.equal(check(executed, fund, PAID).balance, 4n * SOL - 5_100n);
  assert.equal(check(failed, fund, FAILED).balance, 4n * SOL - 5_000n);
  assert.equal(checkChain(limits, never, snapshot([fund], never.chain.slot)).balance, 4n * SOL);
  // A later top-up is refused even while the balance stays below 4 SOL. So is a payment that nobody recorded.
  for (const more of [row(txid(3), 1n), row(txid(3), -1n), row(txid(3), 0n, true)]) assert.throws(() => check(executed, fund, PAID, more), once);
  assert.equal(check(executed, fund, PAID, row(txid(3), 0n)).balance, 4n * SOL - 5_100n);
  // It was proven not to have landed, and now it has.
  assert.throws(() => checkChain(limits, never, extend(never.chain, [PAID], never.chain.slot + 1)), refused(/outcome and the finalized history disagree/));
  const reserved = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED));
  for (const landed of [{ ...PAID, change: -5_101n }, { ...PAID, paid: false },
    // A transaction that failed takes its fees: not nothing, not more, and it never pays anything out.
    { ...FAILED, change: -5_001n }, { ...FAILED, change: 0n }, { ...FAILED, change: -1n, paid: false }])
    assert.throws(() => check(reserved, fund, landed), refused(/more than its reservation, or its balances contradict its status/));
});

test("what a stored snapshot proved stays proven: a later history repeats it and adds only later transactions", () => {
  const half = reservation(SOL / 2n - 5_000n), pays = (change: bigint): Landed => ({ ...PAID, change });
  const budget = replay(stored(OPENED, FUNDED, half, SIGNED, settled("executed", pays(-SOL / 2n))));
  assert.deepEqual([budget.chain.balance, budget.chain.slot], [7n * SOL / 2n, 1_150]);
  assert.deepEqual(checkChain(limits, budget, snapshot([FUND, pays(-SOL / 2n)], 1_151)).balance, 7n * SOL / 2n);
  const revised = refused(/^The finalized history contradicts the last stored one/), seen = (list: Landed[], slot = 2_000) => () => checkChain(limits, budget, snapshot(list, slot));
  // The case of the review: the payment of 0.5 SOL took only its fee in a later answer. Each history below is coherent in itself.
  assert.throws(seen([FUND, pays(-5_000n)]), revised);
  const paid = pays(-SOL / 2n), stranger: Landed = { signature: txid(9), change: 0n };
  for (const [label, list] of Object.entries({ "one lamport less": [FUND, pays(1n - SOL / 2n)], "another slot": [FUND, { ...paid, slot: 1_101 }], "the funding in another slot": [{ ...FUND, slot: 999 }, paid],
    "a failure": [FUND, { ...paid, change: -5_000n, err: CUSTOM }], "another signature": [FUND, { ...paid, signature: txid(8) }], "gone": [FUND], "all gone": [], "another payer": [FUND, { ...paid, paid: false }],
    "a transaction in between": [FUND, { ...stranger, slot: 1_050 }, { ...paid, slot: 1_100 }], "one of the last stored slot": [FUND, paid, { ...stranger, slot: 1_150 }] }))
    assert.throws(seen(list), revised, label);
  assert.equal(seen([FUND, paid, { ...stranger, slot: 1_151 }])().balance, 7n * SOL / 2n);
  assert.throws(seen([FUND, paid], 1_149), refused(/older than the last stored one/));
  // The error itself is part of what was proven. The same holds before any outcome: for the funding and for a reservation.
  const failed = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, settled("landed-failed", FAILED)));
  assert.equal(checkChain(limits, failed, snapshot([FUND, { ...FAILED, err: structuredClone(CUSTOM) }])).balance, 4n * SOL - 5_000n);
  assert.throws(() => checkChain(limits, failed, snapshot([FUND, { ...FAILED, err: { InstructionError: [0, { Custom: 2 }] } }])), revised);
  for (const list of [[OPENED, FUNDED], [OPENED, FUNDED, half]]) {
    for (const change of [{ slot: 1_001 }, { slot: 999 }]) assert.throws(() => checkChain(limits, replay(stored(...list)), snapshot([{ ...FUND, ...change }], 2_000)), revised);
    assert.throws(() => checkChain(limits, replay(stored(...list)), snapshot([FUND], 1_049)), refused(/older than the last stored one/));
  }
  // A wallet that was recorded as fresh at a slot cannot have been funded before it.
  assert.throws(() => checkChain(limits, replay(stored(OPENED)), snapshot([{ ...FUND, slot: 950 }])), revised);

  // A record made from such a history is no budget either, at the next reservation and at its settlement.
  const before = [OPENED, FUNDED, half, SIGNED, settled("executed", paid)], other = storeChain(snapshot([FUND, pays(-5_000n)], 1_200));
  const next = { kind: "signed", signature: txid(3) }, corrupt = refused(/missing, corrupt or out of order/);
  assert.throws(() => replay(stored(...before, reservation(1n, { chain: other }))), corrupt);
  const lands = { ...PAID, signature: txid(3), change: -5_001n };
  assert.equal(replay(stored(...before, reservation(1n), next, settled("executed", lands))).chain.balance, 7n * SOL / 2n - 5_001n);
  assert.throws(() => replay(stored(...before, reservation(1n), next, budget => {
    const query = queryOf(budget), chain = snapshot([FUND, pays(-5_000n), lands]);
    return { kind: "settled", outcome: "executed", proof: storeProof(evidence(query, chain)) };
  })), corrupt);
});

test("historical balances must run from zero to the finalized balance without a gap", () => {
  const opened = replay(stored(OPENED)), spent = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED));
  const whole = snapshot([FUND, PAID]), [funding, payment] = whole.history as [WalletChain["history"][number], WalletChain["history"][number]];
  assert.equal(checkChain(limits, spent, whole).balance, 4n * SOL - 5_100n);
  const incomplete = refused(/history is incomplete or disagrees with the balance/);
  assert.equal(whole.slot, 1_150);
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
  const high = [funding, { ...payment, signature: txid(3), paid: false, after: 4n * SOL + 1n }, { ...payment, slot: 1_102, before: 4n * SOL + 1n }];
  assert.throws(() => checkChain(limits, spent, { ...whole, history: high }), refused(/is, or once was, above the one funding of 4 SOL/));
  const drained = [funding, { ...payment, after: -1n }, { ...payment, signature: txid(3), slot: 1_102, before: -1n }];
  gap("a negative balance", { ...whole, history: drained });
  for (const [name, values] of Object.entries({ before: [undefined, null, 4_000_000_000, "4000000000", -1n], after: [undefined, null, 3_999_994_900, "1", -1n],
    signature: [undefined, null, "x", txid(1), encodeBase58(new Uint8Array(32).fill(2))], slot: [undefined, null, "1100", -1, 1.5, 999, 1_151, NaN],
    err: [undefined, false, 0, "", "no such name", {}, [], ["InstructionError"], { InstructionError: null }, { InstructionError: undefined }, { InstructionError: false }, { AccountInUse: 1, AccountLoadedTwice: 1 }, { "": 1 }],
    paid: [undefined, null, 1] }))
    for (const value of values) gap(name + " " + String(value), { ...whole, history: [funding, { ...payment, [name]: value }] });
  for (const change of [{ balance: undefined }, { balance: 3_999_994_900 }, { balance: null }, { slot: undefined }, { slot: -1 }, { slot: 1.5 }, { slot: 1_099 }])
    gap(JSON.stringify(change), { ...whole, ...change });
  gap("one transaction listed twice", { ...whole, history: [funding, { ...payment, after: payment.before }, { ...payment, slot: 1_102 }] });
});

test("an outcome is proven only by finalized evidence about exactly the open reservation", () => {
  // Reserved at slot 1,050, which has the block height 750. So its last block height is 900, in slot 1,200.
  const signed = replay(stored(OPENED, FUNDED, reservation(100n), SIGNED)), query = queryOf(signed);
  const prove = (landed: Landed[], change: object = {}, budget = signed, wait?: number) =>
    proveOutcome(PLAN, budget, { ...evidence(queryOf(budget), later(budget, landed, wait)), ...change });
  // A finalized status is final at any time. An absent transaction is proven only above its last block.
  for (const wait of [50, 150, 151, 5_000]) {
    assert.equal(prove([PAID], {}, signed, wait), "executed");
    assert.equal(prove([FAILED], {}, signed, wait), "landed-failed");
  }
  assert.equal(prove([]), "not-executed");
  const unsigned = replay(stored(OPENED, FUNDED, reservation(100n)));
  assert.equal(prove([], {}, unsigned), "not-executed");
  for (const budget of [signed, unsigned]) for (const wait of [0, 149, 150])
    assert.throws(() => prove([], {}, budget, wait), refused(/^Outcome unknown\. Don't retry\. The transaction can still land$/), String(wait));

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
    assert.throws(() => proveOutcome(PLAN, budget, evidence(query, snapshot([FUND], 5_000))), refused(about));

  const status = { slot: 1_100, confirmations: null, confirmationStatus: "finalized", err: null };
  for (const landed of [[], [PAID]]) {
    // Not read, read from an older slot, or not finalized.
    for (const change of [{ status: undefined }, { statusSlot: undefined }, { statusSlot: null }, { statusSlot: 1_149 }]) stays(/status of its signature was not read/, landed, change);
    for (const change of [{ confirmationStatus: "processed" }, { confirmationStatus: "confirmed" }, { confirmationStatus: undefined }, { err: undefined }, { err: false },
      // The RPC counts confirmations only until a transaction is final.
      { confirmations: -1 }, { confirmations: 0 }, { confirmations: 31 }, { confirmations: undefined }, { confirmations: "null" }, { confirmations: false },
      { err: "" }, { err: {} }, { err: [CUSTOM] }, { err: { InstructionError: false } }]) stays(/status is not finalized, or it does not say whether it failed/, landed, { status: { ...status, ...change } });
    for (const change of [{ blockHeight: undefined }, { blockHeight: null }, { blockHeight: "9999" }, { blockHeight: 1e9 + 0.5 }, { blockHeight: NaN }, { slot: undefined }])
      stays(/block height is missing|status of its signature was not read/, landed, change);
  }
  // The balances must be at least as new as the block height, or the transaction could have landed in between.
  stays(/newer than the balances/, [], { slot: 1_202, statusSlot: 1_202 });
  // The status and the balances contradict each other.
  const disagree = /status and the finalized balances disagree/;
  stays(disagree, [], { status });
  stays(disagree, [PAID], { status: null });
  stays(disagree, [FAILED], { status });
  stays(disagree, [PAID], { status: { ...status, err: "AccountInUse" } });
  stays(disagree, [PAID], { status: { ...status, slot: 1_101 } });
  // Both say that it failed, each with another error.
  for (const err of ["AccountInUse", { InstructionError: [0, { Custom: 2 }] }, { InstructionError: [1, { Custom: 1 }] }]) stays(disagree, [FAILED], { status: { ...status, err } });
  stays(/history is incomplete/, [], { chain: { ...snapshot([FUND], 1_201), balance: 4n * SOL - 5_100n } });
  stays(/history is incomplete/, [PAID], { chain: { ...snapshot([FUND, PAID]), balance: 4n * SOL } });
  // The case of the review: status, list and transaction all agree on an error that Solana does not have. It proves no failure.
  for (const err of [{ InstructionError: false }, { InstructionError: [0] }, "Failed"]) stays(/history is incomplete/, [{ ...FAILED, err }], {});
  // Without a stored signature, a payment of this wallet that nobody recorded may be this very message, whatever it moved.
  for (const change of [-5_100n, 0n]) stays(/unrecorded spending/, [{ ...PAID, change }], {}, unsigned);
});

test("heights, statuses and balances must fit one order of events, or nothing is proven", () => {
  const list = [OPENED, FUNDED, reservation(100n), SIGNED], signed = replay(stored(...list));
  assert.deepEqual([signed.chain.slot, signed.height, signed.reserved[0]!.lastBlockHeight], [1_050, { blockHeight: 750, slot: 1_050 }, 900]);
  const honest = (landed: Landed[], wait: number) => evidence(queryOf(signed), later(signed, landed, wait));
  const stays = (reason: RegExp, found: WalletEvidence, outcome: string) => {
    assert.throws(() => proveOutcome(PLAN, signed, found), refused(reason));
    // It is no better as a stored proof.
    assert.throws(() => replay(stored(...list, { kind: "settled", outcome, proof: storeProof(found) })), refused(/missing, corrupt or out of order/));
  };
  // Each slot holds one block at most. So 151 blocks after slot 1,050 need slot 1,201, and no height is above its slot.
  const impossible = /^Outcome unknown\. Don't retry\. The block height is older than the reservation, or impossible for its slot$/;
  assert.equal(proveOutcome(PLAN, signed, { ...honest([], 151), blockHeight: 901 }), "not-executed");
  assert.equal(proveOutcome(PLAN, signed, { ...honest([], 5_000), blockHeight: 901 }), "not-executed", "slots without a block");
  for (const [wait, blockHeight] of [[150, 901], [0, 901], [0, 1_050], [151, 902], [151, 1_201], [151, 9_999], [5_000, 5_751]] as const)
    stays(impossible, { ...honest([], wait), blockHeight }, "not-executed");
  for (const blockHeight of [749, 0]) stays(impossible, { ...honest([PAID], 100), blockHeight }, "executed");
  // The case of the review: the payment is in a block of slot 1,100, and the height was read in the block of slot 1,150. So it grew by two at least.
  for (const blockHeight of [750, 751]) stays(impossible, { ...honest([PAID], 100), blockHeight }, "executed");
  assert.equal(proveOutcome(PLAN, signed, { ...honest([PAID], 100), blockHeight: 752 }), "executed");
  // Every other transaction that names the wallet shows a block too. Two in one slot show one, and those after the height was read do not count.
  const strangers = (...slots: number[]) => slots.map((slot, at): Landed => ({ signature: txid(20 + at), change: 0n, slot }));
  const among = [...strangers(1_060, 1_060, 1_070), PAID].map(row => ({ slot: 1_100, ...row }));
  stays(impossible, { ...honest(among, 100), blockHeight: 753 }, "executed");
  assert.equal(proveOutcome(PLAN, signed, { ...honest(among, 100), blockHeight: 754 }), "executed");
  const after = honest([PAID, ...strangers(1_160, 1_170)], 200);
  assert.equal(proveOutcome(PLAN, signed, { ...after, blockHeight: 752, slot: 1_150, statusSlot: 1_150 }), "executed");
  // A snapshot that was stored since the reservation also came from a block.
  const sighting = [...list, (budget: WalletBudget) => ({ kind: "observed", chain: storeChain(later(budget, strangers(1_060), 20)) })], sighted = replay(stored(...sighting));
  const next = (blockHeight: number) => () => proveOutcome(PLAN, sighted, { ...evidence(queryOf(sighted), extend(sighted.chain, [{ ...PAID, slot: 1_100 }], 1_150)), blockHeight });
  assert.throws(next(753), refused(impossible));
  assert.equal(next(754)(), "executed");
  // A height from before the reservation says nothing about it, whatever the balances say.
  stays(impossible, { ...honest([], 200), slot: 1_049 }, "not-executed");
  // The same where the balances of the reservation are newer than its height: the evidence must be newer than both.
  const apart = replay(stored(OPENED, FUNDED, reservation(100n, { blockHeight: 740, slot: 1_040 }), SIGNED));
  const seen = (slot: number) => proveOutcome(PLAN, apart, { ...evidence(queryOf(apart), later(apart, [PAID])), blockHeight: slot - SKIPPED, slot });
  assert.equal(seen(1_050), "executed");
  assert.throws(() => seen(1_049), refused(impossible));

  // The case of the review: a status that was read before the slot in which it says that the transaction landed.
  const landed = { ...PAID, slot: 1_150 }, found = honest([landed], 200);
  const at = (slot: number, statusSlot: number) => ({ ...found, blockHeight: slot - SKIPPED, slot, statusSlot });
  assert.equal(proveOutcome(PLAN, signed, at(1_100, 1_150)), "executed");
  stays(/^Outcome unknown\. Don't retry\. Its status was read before the slot in which it landed$/, at(1_100, 1_149), "executed");

  // A message lands at the latest in the block after its limit, here in slot 1,201. The height read before or after it shows that.
  const late = /^Outcome unknown\. Don't retry\. It landed after its last block, which is impossible$/;
  const lands = (slot: number, wait: number, change: object = {}) => ({ ...honest([{ ...PAID, slot }], wait), ...change });
  for (const wait of [151, 400]) assert.equal(proveOutcome(PLAN, signed, lands(1_201, wait)), "executed");
  stays(late, lands(1_202, 152), "executed");
  stays(late, lands(1_202, 400), "executed");
  // The height was already above the limit, and the transaction still shows up in a later slot.
  const passed = { blockHeight: 901, slot: 1_201 };
  stays(late, lands(1_202, 400, passed), "executed");
  assert.equal(proveOutcome(PLAN, signed, lands(1_202, 400, { blockHeight: 900, slot: 1_200 })), "executed", "the slot after the limit had no block");
  // Here the heights leave room: 300 slots without a block may follow the payment. But 151 blocks with other transactions came before it, and its own is one more.
  const crowd = (count: number) => {
    const rows = Array.from({ length: count }, (_, at): Landed => ({ signature: encodeBase58(new Uint8Array(64).fill(3).fill(at + 1, 0, 1)), change: 0n, slot: 1_051 + at }));
    return { ...honest([...rows, { ...PAID, slot: 1_210 }], 500), blockHeight: 950 };
  };
  assert.equal(proveOutcome(PLAN, signed, crowd(150)), "executed");
  stays(late, crowd(151), "executed");

  // The next reservation continues the height of the last proof too.
  const first = [...list, settled("executed", PAID)], { height, chain } = replay(stored(...first));
  assert.deepEqual([height, chain.slot], [{ blockHeight: 850, slot: 1_150 }, 1_150]);
  for (const change of [{ blockHeight: 849 }, { blockHeight: 851 }, { blockHeight: 849, slot: 1_149 }])
    assert.throws(() => replay(stored(...first, reservation(7n, change))), refused(/missing, corrupt or out of order/), JSON.stringify(change));
});

test("an error counts only in a form that Solana has, with its own kind of details", () => {
  const failing = (cause: unknown, index: unknown = 0) => ({ InstructionError: [index, cause] });
  for (const err of ["AccountInUse", "ProgramAccountNotFound", "CommitCancelled", failing("GenericError"), failing("BorshIoError"), failing({ BorshIoError: "Unknown" }), failing("InvalidSeeds", 255),
    CUSTOM, failing({ Custom: 0 }), failing({ Custom: 4_294_967_295 }), { DuplicateInstruction: 255 }, { InsufficientFundsForRent: { account_index: 0 } },
    { ProgramExecutionTemporarilyRestricted: { account_index: 255 } }]) assert.equal(isTransactionError(err), true, JSON.stringify(err));
  for (const err of [undefined, null, false, 0, 1, "", "accountInUse", "AccountInUse ", "SomethingNew", "InstructionError", "DuplicateInstruction", "InsufficientFundsForRent", "GenericError", "toString",
    [], ["AccountInUse"], {}, { AccountInUse: null }, { AccountInUse: [] }, { SomethingNew: 1 }, { InstructionError: false }, { InstructionError: true }, { InstructionError: null }, { InstructionError: "GenericError" },
    { InstructionError: {} }, { InstructionError: { 0: 0, 1: "GenericError", length: 2 } }, { InstructionError: [] }, { InstructionError: [0] }, { InstructionError: [0, "GenericError", 1] },
    { ...CUSTOM, AccountInUse: 1 }, failing("GenericError", 256), failing("GenericError", -1), failing("GenericError", 0.5), failing("GenericError", "0"), failing("GenericError", null),
    failing("SomethingNew"), failing("Custom"), failing("AccountInUse"), failing(null), failing(false), failing(6_000), failing({}), failing([]), failing({ Custom: null }), failing({ Custom: "1" }), failing({ Custom: -1 }),
    failing({ Custom: 1.5 }), failing({ Custom: 4_294_967_296 }), failing({ Custom: 1, BorshIoError: "" }), failing({ GenericError: 1 }), failing({ GenericError: "text" }), failing({ BorshIoError: 1 }), { DuplicateInstruction: 256 }, { DuplicateInstruction: null },
    { DuplicateInstruction: [1] }, ...["InsufficientFundsForRent", "ProgramExecutionTemporarilyRestricted"].flatMap(name =>
      [null, 1, {}, [1], { account_index: 256 }, { account_index: -1 }, { account_index: "1" }, { accountIndex: 1 }, { account_index: 1, more: 1 }].map(details => ({ [name]: details })))])
    assert.equal(isTransactionError(err), false, JSON.stringify(err));
});

test("what was seen as finalized before an outcome was proven is kept in the budget records", () => {
  // The case of the review: the payment showed up while its reservation was open. A later answer has neither the payment nor a status.
  const list = [OPENED, FUNDED, reservation(SOL / 2n - 5_000n), SIGNED], paid: Landed = { ...PAID, change: -6_000n };
  const observed = (...landed: Landed[]) => (budget: WalletBudget) => ({ kind: "observed", chain: storeChain(later(budget, landed)) });
  const seen = replay(stored(...list, observed(paid))), corrupt = refused(/missing, corrupt or out of order/);
  assert.deepEqual([seen.chain.balance, isPending(seen), spentBy(seen), seen.records], [3_999_994_000n, true, SOL / 2n, 5]);
  const gone = evidence(queryOf(seen), snapshot([FUND], 2_000));
  assert.equal(proveOutcome(PLAN, replay(stored(...list)), { ...gone, reservation: queryOf(seen).reservation }), "not-executed", "without the record nothing contradicts it");
  for (const history of [snapshot([FUND], 2_000), snapshot([FUND, { ...paid, change: -5_999n }], 2_000), snapshot([FUND, { ...paid, slot: 1_099 }], 2_000), snapshot([FUND, { ...paid, change: -5_000n, err: CUSTOM }], 2_000)]) {
    const proof = evidence(queryOf(seen), history), outcome = proof.status ? proof.status.err ? "landed-failed" : "executed" : "not-executed";
    assert.throws(() => proveOutcome(PLAN, seen, proof), refused(/^Outcome unknown\. Don't retry\. The finalized history contradicts the last stored one/));
    assert.throws(() => replay(stored(...list, observed(paid), { kind: "settled", outcome, proof: storeProof(proof) })), corrupt);
  }
  // A snapshot that is stored on its own continues the one before it as well, and it is checked like every other.
  const more: Landed = { signature: txid(9), change: 0n, slot: 1_500 };
  for (const landed of [[FUND, { ...paid, change: -5_999n }, more], [FUND, more, { ...more, signature: txid(8) }], [FUND, paid, { ...more, change: 1n }], [FUND, paid, { ...more, paid: true }]])
    assert.throws(() => replay(stored(...list, observed(paid), { kind: "observed", chain: storeChain(snapshot(landed, 2_000)) })), corrupt);
  // The same payment still settles it. So does a further look at a later transaction in between.
  const settles = (...more: Landed[]) => replay(stored(...list, observed(paid), ...more.map(row => observed(row)), (budget: WalletBudget) =>
    ({ kind: "settled", outcome: "executed", proof: storeProof(evidence(queryOf(budget), extend(budget.chain, [], 3_000))) })));
  for (const budget of [settles(), settles({ signature: txid(9), change: 0n })]) assert.deepEqual([isPending(budget), budget.reserved[0]!.outcome, spentBy(budget)], [false, "executed", SOL / 2n]);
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
    change(proof => { proof.blockHeight -= 1; }, "not-executed"), change(proof => { delete proof.status; }, "not-executed"),
    change(proof => { proof.reservation = sha256("another"); }, "executed", PAID), change(proof => { proof.wallet = SYSTEM; }, "executed", PAID),
    change(proof => { proof.status.confirmationStatus = "confirmed"; }, "executed", PAID), change(proof => { delete proof.status.err; }, "executed", PAID),
    change(proof => { proof.chain.history[1].before = "1"; }, "executed", PAID), change(proof => { proof.chain.balance = 3_999_994_900; }, "executed", PAID),
    change(proof => { proof.chain.balance = "-1"; }, "executed", PAID), change(proof => { proof.chain.history.pop(); }, "executed", PAID),
    change(proof => { delete proof.chain; }, "executed", PAID), change(proof => { proof.status.confirmations = -1; }, "executed", PAID),
    change(proof => { delete proof.status.confirmations; }, "executed", PAID), change(proof => { proof.blockHeight = 750; }, "executed", PAID),
    change(proof => { for (const one of [proof.status, proof.chain.history[1]]) one.err = { InstructionError: false }; }, "landed-failed", FAILED)])
    assert.throws(() => replay(stored(...before, record)), corrupt);
  // Stored evidence reads back as the same evidence. A number that JSON cannot hold is refused, because it would become null.
  const proof = evidence(queryOf(replay(stored(...before))), snapshot([FUND, FAILED]));
  assert.deepEqual(readProof(storeProof(proof)), proof);
  for (const number of [NaN, Infinity, 1.5, 2 ** 53]) assert.throws(() => storeProof({ ...proof, status: number as never, statusSlot: number }), refused(/not exact/));
});

// ---- The opened wallet. Each case runs in its own process, because the key path comes from that process's environment ----

/** One finalized devnet, in memory. It starts at slot 950, and every slot from now on has one block. */
class FakeChain implements DevnetWalletReader {
  genesis: unknown = DEVNET;
  history: Landed[] = [];
  reads = 0;
  slot = 950;
  constructor(...changes: bigint[]) { for (const [at, change] of changes.entries()) this.land({ signature: txid(at + 1), change }); }
  land(row: Landed) { this.wait(1); this.history.push({ slot: this.slot, ...row }); }
  wait(blocks: number) { this.slot += blocks; }
  async getGenesisHash() { this.reads++; if (this.genesis === undefined) throw Error("endpoint credential"); return this.genesis as string; }
  async readWallet() { return snapshot(this.history, this.slot); }
  async readBlockhash(_blockhash: string) { return { valid: true, blockHeight: this.slot - SKIPPED, slot: this.slot }; }
  async readFee(_message: Uint8Array, _minimum: number) { return 5_000n; }
  async readOutcome(query: WalletQuery) { return evidence(query, await this.readWallet()); }
}
/** So many blocks after its reservation a message still has a chance to land. One block more and it has none. */
const LIFE = 150;
function place(root: string) {
  const signer = generateTestSigner();
  const bin = join(root, "bin"), keys = join(root, "keys"), home = join(root, "home"), budgets = join(home, "budgets"), heads = join(root, "states"), path = join(keys, "wallet.json"), ran = join(root, "ran");
  for (const at of [bin, keys, home, heads]) mkdirSync(at, { mode: 0o700 });
  writeFileSync(path, canary, { mode: 0o600 });
  const prints = (address: string) => writeFileSync(join(bin, "solana-keygen"), `#!/bin/sh\necho x >> '${ran}'\necho '${address}'\n`, { mode: 0o700 });
  prints(signer.publicKey);
  const file = planText(signer.publicKey), store = join(budgets, signer.publicKey);
  const latest = join(heads, signer.publicKey + ".json");
  const open = (chain: DevnetWalletReader, plan = file, approved: string | null = sha256(plan), at = path, states = heads) =>
    openDevnetWalletForTest(Buffer.from(plan), at, chain, bin, approved, budgets, states);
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
    chain.land({ signature: encodeBase58(signature), change, err: outcome === "landed-failed" ? CUSTOM : null, paid: true });
    assert.equal(await wallet.settle(id), outcome);
  };
  /** Keeps both places of the budget, or the home directory alone, as they are at this moment. Each call of the returned function puts them back. */
  let copies = 0;
  const keep = (...places: string[]) => {
    const copy = join(root, "copy-" + copies++), kept = places.length > 0 ? places : [home, heads];
    mkdirSync(copy, { mode: 0o700 });
    execFileSync("cp", ["-a", ...kept, copy]);
    return () => {
      for (const one of kept) rmSync(one, { recursive: true, force: true });
      execFileSync("cp", ["-a", ...kept.map(one => join(copy, basename(one))), root]);
    };
  };
  /** Every file of the budget with its content. */
  const contents = () => [budgets, heads].flatMap(one => existsSync(one) ? readdirSync(one, { recursive: true, withFileTypes: true }) : [])
    .map(entry => join(entry.parentPath, entry.name)).sort().map(one => [one, lstatSync(one).isFile() ? readFileSync(one, "utf8") : "directory"]);
  return { signer, prints, keys, path, home, budgets, store, heads, latest, file, open, keyUses, message, spend, keep, contents };
}
function publicBytes(address: string): Uint8Array {
  let value = 0n;
  for (const char of address) value = value * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char));
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
const open2 = async (at: ReturnType<typeof place>, chain: FakeChain) => {
  await at.open(chain);
  chain.land(FUND);
  return at.open(chain);
};
const STOPPED = refused(/^Outcome unknown\. Don't retry\./);
/** One of the two places does not fit the other, or is itself broken. */
const LOST = refused(/^The (?:wallet budget (?:is missing, corrupt or not private|is missing, corrupt or out of order|and the record of its latest state disagree)|directory for the latest state of the budget is missing)/);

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
    assert.deepEqual([existsSync(at.budgets), readdirSync(at.heads)], [false, []], "a refused wallet gets no budget");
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
      chain.land({ signature: txid(8), change: topUp });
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
    chain.land(FUND);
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
    chain.land({ signature: encodeBase58(signature), change: -SOL / 2n, paid: true });
    assert.equal(await wallet.settle(id), "executed");
    await assert.rejects(wallet.settle(id), refused(/names no open reservation/), "settled once");

    // Never signed. It settles one block after its last one. It still counts.
    const second = await wallet.reserve(at.message(2), debit());
    for (const blocks of [0, LIFE - 1, 1]) { chain.wait(blocks); await assert.rejects(wallet.settle(second), refused(/can still land/)); }
    chain.wait(1);
    assert.equal(await (await at.open(chain)).settle(second), "not-executed");
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n + 5_000n, transactions: 2, pending: false, reservation: null });
    await assert.rejects(wallet.reserve(at.message(3, generateTestSigner()), debit()), refused(/another fee payer/));
  },

  async "a reservation needs a message whose last block height is known"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), asked: string[] = [];
    const before = at.contents(), { slot } = chain, honest = await chain.readBlockhash("");
    const answers = (change: object) => { chain.readBlockhash = async () => ({ ...honest, ...change }); };
    for (const change of [{ valid: false }, { valid: null }, { valid: "true" }, { blockHeight: undefined }, { blockHeight: -1 }, { blockHeight: 1.5 }, { blockHeight: "651" },
      { slot: undefined }, { slot: -1 }, { slot: "951" }]) {
      answers(change);
      await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/has no known last block height/), JSON.stringify(change));
    }
    // More blocks than slots, then balances older than the height.
    answers({ blockHeight: slot + 1 });
    await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/block height is impossible for its slot/));
    // Slots 950 and 951 hold blocks that the budget names, so a height of 1 is too low.
    answers({ blockHeight: 1 });
    await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/block height is impossible for its slot/));
    answers({ slot: slot + 1 });
    await assert.rejects(wallet.reserve(at.message(1), debit()), refused(/^The finalized history is older than the block height$/));
    chain.readBlockhash = async blockhash => { asked.push(blockhash); throw Error("endpoint credential"); };
    await assert.rejects(wallet.reserve(at.message(7), debit()), refused(/^The blockhash could not be checked$/));
    assert.deepEqual(asked, [encodeBase58(new Uint8Array(32).fill(7))], "the blockhash is read from the message itself");
    const cut = at.message(7).slice(0, 4 + 64 + 31), long = at.message(7);
    long[3] = 128;
    for (const bytes of [cut, long]) await assert.rejects(wallet.reserve(bytes, debit()), refused(/no readable blockhash/));
    assert.deepEqual(at.contents(), before, "nothing was stored");
  },

  async "the wallet's own reader states the fee of the exact message, and another fee reserves nothing"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), before = at.contents(), asked: [string, number][] = [];
    const quotes = (reply: unknown) => { chain.readFee = async (message, minimum) => { asked.push([sha256(message), minimum]); if (reply === undefined) throw Error("endpoint credential"); return reply as bigint; }; };
    const another = refused(/^The network and priority fee are not what devnet quotes for this message$/), cost = (networkFee: bigint, priorityFee = 0n) => debit({ amount: SOL / 2n - 5_000n, networkFee, priorityFee });
    // The case of the review: the claimed fee keeps the debit within 0.5 SOL, and the real one does not.
    quotes(5_000n);
    for (const debits of [debit({ amount: 499_999_999n, networkFee: 1n }), debit({ amount: 499_995_001n, networkFee: 4_999n }), cost(4_999n), debit({ networkFee: 5_001n }), debit({ priorityFee: 1n }), debit({ networkFee: 4_999n, tip: 1n })])
      await assert.rejects(wallet.reserve(at.message(1), debits), another);
    for (const reply of [null, 5_000, "5000", 0n, -5_000n]) { quotes(reply); await assert.rejects(wallet.reserve(at.message(1), cost(5_000n)), another, String(reply)); }
    quotes(undefined);
    await assert.rejects(wallet.reserve(at.message(1), cost(5_000n)), refused(/^The fee of the message could not be read$/));
    // A quote of 0 cannot make an unknown fee free.
    quotes(0n);
    await assert.rejects(wallet.reserve(at.message(1), debit({ networkFee: 0n })), refused(/network fee is unknown/));
    assert.deepEqual(at.contents(), before, "nothing was stored");
    assert.deepEqual(asked, asked.map(() => [sha256(at.message(1)), chain.slot]), "the quote is for the reserved message, no older than its block height");
    // The quote covers the priority fee. Exactly 0.5 SOL with the quoted fee is accepted, and one lamport more is not.
    quotes(605_000n);
    await assert.rejects(wallet.reserve(at.message(1), costing(SOL / 2n + 1n, 600_000n)), refused(/One transaction would exceed/));
    await at.spend(wallet, chain, 1, costing(SOL / 2n, 600_000n), -SOL / 2n);
    quotes(5_000n);
    await assert.rejects(wallet.reserve(at.message(2), costing(SOL / 2n, 600_000n)), another);
    await wallet.reserve(at.message(2), cost(5_000n));
    assert.equal(wallet.budget().spent, SOL);
  },

  async "a reservation is good for its key only while both places hold it, open and unsigned"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    assert.throws(() => wallet.requireReserved("", at.message(1)), refused(/names no open reservation/));
    const id = await wallet.reserve(at.message(1), debit()), before = at.contents(), restore = at.keep();
    wallet.requireReserved(id, at.message(1));
    assert.throws(() => wallet.requireReserved(sha256("another"), at.message(1)), refused(/names no open reservation/));
    assert.throws(() => wallet.requireReserved(id, at.message(2)), refused(/is for another message, or it was signed already/));
    for (const lost of [join(at.store, "002.json"), at.latest, at.store]) {
      rmSync(lost, { recursive: true });
      assert.throws(() => wallet.requireReserved(id, at.message(1)), LOST, lost);
      restore();
    }
    wallet.requireReserved(id, at.message(1));
    assert.deepEqual(at.contents(), before, "the check stores nothing");
    wallet.signed(id, at.message(1), at.signer.sign(at.message(1)));
    assert.throws(() => wallet.requireReserved(id, at.message(1)), refused(/is for another message, or it was signed already/));
  },

  async "only finalized evidence from the wallet's own reader settles its one open reservation"(root) {
    const at = place(root), chain = new FakeChain();
    let wallet = await open2(at, chain);
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n)), signature = at.signer.sign(at.message(1));
    wallet.signed(id, at.message(1), signature);
    const landed: Landed = { signature: encodeBase58(signature), change: -SOL / 2n, paid: true, slot: chain.slot + 1 };
    const before = at.contents(), honest = chain.readOutcome;
    const stays = async (label: string, reason: object, run: () => Promise<unknown> = () => wallet.settle(id)) => {
      await assert.rejects(run, reason, label);
      assert.deepEqual(at.contents(), before, label);
      assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true, reservation: id }, label);
    };
    // The message has expired, so honest evidence exists. A caller's word is still no evidence, whatever else it passes.
    const reserved = chain.slot, fund = chain.history[0]!;
    chain.wait(LIFE + 1);
    const settle = wallet.settle as (...words: unknown[]) => Promise<unknown>;
    for (const words of [["not-executed"], ["executed"], ["landed-failed"], [], [null], [""], [sha256("another")], [{ id }],
      ["not-executed", { blockHeight: 9_999, signatureStatus: null }]])
      await stays("the verdict " + JSON.stringify(words), refused(/An outcome is never taken from the caller/), () => settle(...words));

    const status = { slot: landed.slot!, confirmations: null, confirmationStatus: "finalized", err: null }, restore = at.keep();
    for (const [label, change, history = []] of [
      ["another reservation", { reservation: sha256("another") }], ["another wallet", { wallet: SYSTEM }], ["another message", { message: sha256("another") }],
      ["another signature", { signature: txid(7) }], ["the message before its last block", { blockHeight: reserved + LIFE - SKIPPED - 1 }],
      ["at its last block", { blockHeight: reserved + LIFE - SKIPPED }], ["a height that is impossible for its slot", { slot: reserved + LIFE }],
      ["a height from before the reservation", { slot: reserved - 1 }], ["a status from before the landing", { slot: reserved, blockHeight: reserved - SKIPPED, statusSlot: reserved }, [landed]],
      ["no block height", { blockHeight: undefined }], ["a payment of another wallet", { wallet: SYSTEM }, [landed]], ["no status", { status: undefined }], ["an older status", { statusSlot: chain.slot - 1 }],
      ["processed", { status: { ...status, confirmationStatus: "processed" } }, [landed]], ["confirmed", { status: { ...status, confirmationStatus: "confirmed" } }, [landed]],
      ["a count of confirmations below zero", { status: { ...status, confirmations: -1 } }, [landed]], ["a count beside finalized", { status: { ...status, confirmations: 12 } }, [landed]],
      ["an error without its details", { status: { ...status, err: { InstructionError: false } } }, [{ ...landed, change: -5_000n, err: { InstructionError: false } }]],
      ["a height that did not grow", { slot: reserved + 1, blockHeight: reserved - SKIPPED }, [landed]],
      ["no err", { status: { slot: landed.slot, confirmations: null, confirmationStatus: "finalized" } }, [landed]], ["another error", { status: { ...status, err: "AccountInUse" } }, [{ ...landed, change: -5_000n, err: CUSTOM }]], ["a status without a balance change", { status }],
      ["a balance change without a status", { status: null }, [landed]], ["no balances", { chain: undefined }],
      ["a balance that does not add up", { chain: { ...await chain.readWallet(), balance: 1n } }], ["an unsafe number", { blockHeight: NaN }],
      ["another funding slot", { chain: snapshot([{ ...fund, slot: fund.slot! - 1 }], chain.slot) }]] as [string, object, Landed[]?][]) {
      chain.history = [fund, ...history];
      chain.readOutcome = async query => ({ ...await honest.call(chain, query), ...change });
      if (history.length === 0 || label === "an error without its details" || label === "a payment of another wallet") {
        await stays(label, STOPPED);
        if (history.length === 0) await assert.rejects(wallet.reserve(at.message(2), debit()), STOPPED, label);
        continue;
      }
      // A finalized payment was seen. It proves nothing yet, and it stays: without it the next answer does not count.
      await assert.rejects(wallet.settle(id), STOPPED, label);
      assert.deepEqual([at.contents().length, wallet.budget()], [before.length + 1, { funded: true, spent: SOL / 2n, transactions: 1, pending: true, reservation: id }], label);
      chain.history = [fund];
      chain.readOutcome = honest;
      for (const one of [wallet, { settle: () => at.open(chain) }]) await assert.rejects(one.settle(id), refused(/The finalized history contradicts the last stored one/), label);
      restore();
      // The same object remembers what it saw. Only a new process takes the files as they were before.
      assert.throws(() => wallet.budget(), LOST, label);
      wallet = await at.open(chain);
    }
    chain.history = [fund];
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
      snapshot([fund], reserved + LIFE + 1)));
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
    chain.wait(LIFE + 1);
    during(() => other.signed(first, at.message(1), at.signer.sign(at.message(1))));
    await assert.rejects(wallet.settle(first), refused(/^Outcome unknown\. Don't retry\. The evidence is not about the open reservation$/));
    assert.equal(wallet.budget().reservation, first);
    // Another process settles it and reserves the next one. The late evidence must not settle that one.
    let second = "";
    during(async () => { await other.settle(first); second = await other.reserve(at.message(2), debit()); });
    await assert.rejects(wallet.settle(first), refused(/names no open reservation/));
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n + 5_000n, transactions: 2, pending: true, reservation: second });
  },

  async "a history that revises a proven payment is refused on opening, reservation and settlement"(root) {
    // The case of the review, under a plan whose floor is 3.3 SOL: 3.5 SOL are left, and a later answer says 3.999995 SOL.
    const at = place(root), chain = new FakeChain(), plan = planText(at.signer.publicKey, { floorLamports: 3_300_000_000 });
    await at.open(chain, plan);
    chain.land(FUND);
    const wallet = await at.open(chain, plan), revised = refused(/^The finalized history contradicts the last stored one/);
    await at.spend(wallet, chain, 1, costing(SOL / 2n), -SOL / 2n);
    const honest = [...chain.history], before = at.contents();
    const revise = () => { chain.history = chain.history.map((row, index) => index === 1 ? { ...row, change: -5_000n } : row); };
    await assert.rejects(wallet.reserve(at.message(2), costing(SOL / 5n + 1n)), refused(/below the plan's floor/));
    revise();
    assert.equal((await chain.readWallet()).balance, 4n * SOL - 5_000n);
    await assert.rejects(wallet.reserve(at.message(2), costing(SOL / 5n + 1n)), revised);
    await assert.rejects(at.open(chain, plan), revised);
    // Without that payment the same history is refused as well.
    chain.history = honest.slice(0, 1);
    for (const run of [() => wallet.reserve(at.message(2), debit()), () => at.open(chain, plan)]) await assert.rejects(run, revised);
    assert.deepEqual(at.contents(), before, "nothing was stored");

    chain.history = honest;
    const id = await wallet.reserve(at.message(2), costing(SOL / 5n)), signature = at.signer.sign(at.message(2));
    wallet.signed(id, at.message(2), signature);
    chain.land({ signature: encodeBase58(signature), change: -SOL / 5n, paid: true });
    const landed = chain.history;
    revise();
    await assert.rejects(wallet.settle(id), refused(/^Outcome unknown\. Don't retry\. The finalized history contradicts the last stored one/));
    await assert.rejects(at.open(chain, plan), revised);
    assert.equal(wallet.budget().reservation, id);
    chain.history = landed;
    assert.equal(await wallet.settle(id), "executed");
  },

  async "a payment that was seen on opening stays, whatever the next answer and the next process see"(root) {
    const at = place(root), chain = new FakeChain();
    let wallet = await open2(at, chain);
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n)), signature = at.signer.sign(at.message(1));
    wallet.signed(id, at.message(1), signature);
    const signed = at.keep(), { slot } = chain, fund = chain.history[0]!, paid: Landed = { signature: encodeBase58(signature), change: -6_000n, paid: true };
    // The case of the review: a new process sees the payment while the outcome is open. Then the payment is gone, and the message has expired.
    const uses: [string, () => Promise<unknown>][] = [["opening", () => at.open(chain)], ["a reservation", () => wallet.reserve(at.message(2), debit())]];
    for (const [label, see] of uses) {
      signed();
      Object.assign(chain, { history: [fund], slot });
      wallet = await at.open(chain);
      const whole = at.contents();
      chain.land(paid);
      if (label === "opening") assert.equal((await at.open(chain)).opened.balance, 3_999_994_000n);
      else await assert.rejects(see, STOPPED);
      const kept = at.contents();
      assert.deepEqual([kept.length, JSON.parse(String(kept.find(([name]) => String(name).endsWith("004.json"))![1]).split("\n", 1)[0]!).kind], [whole.length + 1, "observed"], label);
      chain.land({ signature: txid(9), change: 0n });
      chain.history.pop();
      await at.open(chain);
      assert.deepEqual(at.contents(), kept, "nothing new, so nothing more is stored");
      const honest = chain.history;
      chain.wait(LIFE + 1);
      for (const history of [[fund], [fund, { ...honest[1]!, change: -5_000n }], [fund, { ...honest[1]!, slot: honest[1]!.slot! + 1 }]]) {
        chain.history = history;
        const revised = /The finalized history contradicts the last stored one/;
        for (const one of [wallet, wallet]) await assert.rejects(one.settle(id), refused(revised), label);
        for (const [, run] of uses) await assert.rejects(run, refused(revised), label);
        assert.deepEqual([at.contents(), wallet.budget().reservation], [kept, id], label);
      }
      chain.history = honest;
      assert.equal(await (await at.open(chain)).settle(id), "executed", label);
      assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: false, reservation: null }, label);
    }
  },

  async "an old copy of the home directory brings no budget back, and the latest state must lie outside it"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), funded = at.keep(at.home), both = at.keep();
    const id = await wallet.reserve(at.message(1), costing(SOL / 2n));
    // The case of the review: everything in the home directory is as it was before the reservation, and the records fit together.
    const before = at.contents();
    for (let round = 0; round < 2; round++) {
      funded();
      await assert.rejects(at.open(chain), refused(/the record of its latest state disagree/));
      for (const use of [() => wallet.budget(), () => wallet.requireReserved(id, at.message(1)), () => wallet.signed(id, at.message(1), at.signer.sign(at.message(1)))]) assert.throws(use, LOST);
      await assert.rejects(wallet.reserve(at.message(2), debit()), LOST);
    }
    assert.equal(at.contents().length, before.length - 1, "nothing was repaired");
    // With both places put back another process may even make the budget as long as it was. A wallet that is open notices the swap.
    both();
    const other = await at.open(chain);
    await other.reserve(at.message(2), debit());
    assert.equal(at.contents().length, before.length);
    assert.throws(() => wallet.budget(), LOST);
    assert.equal(other.budget().spent, 5_000n);

    // A directory that one restore of the home directory would reach, or that others can change, is refused before the key is used. So is none at all.
    const uses = at.keyUses(), misplaced = refused(/^The directory for the latest state of the budget is missing, not private or inside the home directory/), all = at.contents();
    const inside = join(at.home, "states"), linked = join(root, "linked"), file = join(root, "file");
    mkdirSync(inside, { mode: 0o700 });
    symlinkSync(at.heads, linked);
    writeFileSync(file, "", { mode: 0o700 });
    for (const states of [inside, at.home, linked, file, join(root, "absent"), join(at.home, "..", "states", "..", "home", "states"), join(repository, "docs")])
      await assert.rejects(at.open(chain, at.file, undefined, at.path, states), misplaced, states);
    for (const mode of [0o750, 0o770, 0o701, 0o777, 0o1700, 0o500]) { chmodSync(at.heads, mode); await assert.rejects(at.open(chain), misplaced, mode.toString(8)); }
    chmodSync(at.heads, 0o700);
    assert.deepEqual([at.keyUses(), at.contents()], [uses, all]);
    await at.open(chain);
  },

  async "the balance and the budget of an opened wallet belong together, and any later change is noticed"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    const fresh = { funded: true, spent: 0n, transactions: 0, pending: false, reservation: null };
    assert.deepEqual(wallet.opened, { balance: 4n * SOL, slot: 951, budget: fresh });
    assert.ok(Object.isFrozen(wallet.opened) && Object.isFrozen(wallet.opened.budget));
    wallet.requireUnchanged();
    const changed = refused(/^The wallet budget changed after the wallet was opened/), other = await at.open(chain);
    // Another process reserves, and later settles. The balance of 4 SOL never belongs to the 0.5 SOL spent by then.
    const id = await other.reserve(at.message(1), costing(SOL / 2n));
    for (const one of [wallet, other]) assert.throws(() => one.requireUnchanged(), changed);
    const signature = at.signer.sign(at.message(1));
    other.signed(id, at.message(1), signature);
    chain.land({ signature: encodeBase58(signature), change: -SOL / 2n, paid: true });
    await other.settle(id);
    assert.throws(() => wallet.requireUnchanged(), changed);
    assert.deepEqual([wallet.opened.balance, wallet.opened.budget, wallet.budget().spent], [4n * SOL, fresh, SOL / 2n]);
    const again = await at.open(chain);
    again.requireUnchanged();
    assert.deepEqual([again.opened.balance, again.opened.budget.spent], [7n * SOL / 2n, SOL / 2n]);
    // Lost records are no "unchanged" budget either.
    rmSync(at.latest);
    assert.throws(() => again.requireUnchanged(), LOST);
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
    chain.land(FUND);
    wallet = await at.open(chain);
    // With both places gone nothing local is left to compare. The funding in the finalized history still refuses a new start.
    const restore = at.keep();
    for (const one of [at.budgets, at.latest]) rmSync(one, { recursive: true });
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
    chain.wait(LIFE + 1);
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
    rmSync(at.budgets, { recursive: true });
    for (const name of readdirSync(at.heads)) rmSync(join(at.heads, name));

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
  const at = { bin: join(root!, "bin"), budgets: join(root!, "home", "budgets"), heads: join(root!, "states"), path: join(root!, "keys", "wallet.json") };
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
    const wallet = await openDevnetWalletForTest(Buffer.from(file), at.path, new FakeChain(4n * SOL), at.bin, sha256(file), at.budgets, at.heads);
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
    await assert.rejects(openDevnetWallet(bytes, "/unused"), { message: "Devnet profile required" });
    const keys = new URL("../src/keys.js", import.meta.url).href;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { openDevnetWallet, openDevnetWalletForTest } = await import(process.argv[1]);
      const plan = Buffer.from(process.argv[2]), digest = process.argv[3], touched = [];
      const reader = new Proxy({}, { get(_, name) { touched.push(name); } });
      const reason = async run => { try { await run(); return "opened"; } catch (error) { return error.message; } };
      globalThis.fetch = () => { touched.push("fetch"); throw Error("no network"); };
      console.log(JSON.stringify([await reason(() => openDevnetWallet(plan, "/unused")),
        await reason(() => openDevnetWallet(plan, "/unused", reader)),
        await reason(() => openDevnetWallet(plan, "/unused", undefined)),
        await reason(() => openDevnetWallet(plan, "/unused", reader, "/bin", digest, "/tmp")),
        await reason(() => openDevnetWalletForTest(plan, "/unused", reader, "/bin", digest, "/tmp", "/tmp")), touched.length]));`,
    keys, bytes.toString(), sha256(bytes)], { encoding: "utf8", timeout: 60_000, env: { BARK_FRONTIER_PROFILE: "devnet" } });
    assert.equal(child.status, 0, child.stderr);
    // The fixed place of the latest state lies outside every home directory, and the setup in the document makes exactly that one.
    const source = readFileSync(join(repository, "packages", "frontier-gates", "src", "keys.ts"), "utf8"), places = [...source.matchAll(/^const LATEST_STATES = "(.*)";$/gm)].map(one => one[1]!);
    assert.deepEqual(places, ["/var/lib/bark-devnet-wallets"]);
    assert.ok(readFileSync(join(repository, "docs", "frontier", "devnet-signer.md"), "utf8").includes("-g \"$(id -gn)\" " + places[0] + "\n"));
    const substitute = "The wallet reads finalized evidence itself. Another reader is not accepted";
    assert.deepEqual(JSON.parse(child.stdout), ["The wallet plan is not the one the owner approved", substitute, substitute, substitute, "Test profile required", 0]);
  });
}
