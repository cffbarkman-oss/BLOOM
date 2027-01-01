// synthetic: true. Offline. The "key file" is a text canary, the CLI is a stand-in and the chain is a fake in memory.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as register } from "node:test";
import { fileURLToPath } from "node:url";
import { encodeBase58, isOnCurve } from "@bark/solana";
import { addRecord, admitDebit, checkChain, isPending, NO_BUDGET, readWalletPlan, sealRecord, spentBy, WALLET_TERMS,
  type WalletBudget, type WalletDebit } from "../src/devnet-wallet-binding.js";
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
const PLAN = sha256("plan");
const reservation = (amount: bigint, message = sha256(String(amount))) =>
  ({ kind: "reserved", message, amount: String(amount), networkFee: "5000", priorityFee: "0", tip: "0", rent: "0" });
const OPENED = { kind: "opened", address: WALLET, plan: PLAN }, FUNDED = { kind: "funded", signature: txid(1) };
const SIGNED = { kind: "signed", signature: txid(2) };
/** The stored texts of these records, each sealed after its predecessor. */
function stored(...list: object[]): string[] {
  let seal = "";
  return list.map(record => {
    const sealed = sealRecord(seal, record);
    seal = sealed.slice(-65, -1);
    return sealed;
  });
}
/** A copy of `list` with `put` in place of `drop` entries at `at`. */
const splice = (list: readonly string[], at: number, drop: number, ...put: string[]) => [...list.slice(0, at), ...put, ...list.slice(at + drop)];
const replay = (texts: readonly string[]) => texts.reduce((budget, one) => addRecord(budget, WALLET, PLAN, one), NO_BUDGET);

test("a reservation counts in full whatever its outcome, and an open one is pending", () => {
  const before = [OPENED, FUNDED, reservation(100n)];
  for (const [rest, pending] of [[[], true], [[SIGNED], true], [[SIGNED, { kind: "settled", outcome: "executed" }], false],
    [[SIGNED, { kind: "settled", outcome: "landed-failed" }], false], [[SIGNED, { kind: "settled", outcome: "not-executed" }], false],
    [[{ kind: "settled", outcome: "not-executed" }], false]] as const) {
    const budget = replay(stored(...before, ...rest));
    assert.deepEqual([spentBy(budget), isPending(budget), budget.reserved.length, budget.funding], [5_100n, pending, 1, txid(1)]);
  }
});

test("a changed, dropped, repeated or reordered record is refused, and so is a step out of turn", () => {
  const texts = stored(OPENED, FUNDED, reservation(100n), SIGNED, { kind: "settled", outcome: "executed" }, reservation(7n));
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
  const settled = { kind: "settled", outcome: "executed" }, second = { kind: "signed", signature: txid(3) };
  const both = stored(OPENED, FUNDED, reservation(100n), SIGNED, settled, reservation(7n), second, settled);
  assert.equal(replay(both).reserved.length, 2);
  assert.throws(() => replay(splice(both, 2, 3)), corrupt);
  // Well sealed, but not the next step.
  for (const list of [[FUNDED], [OPENED, OPENED], [OPENED, reservation(1n)], [OPENED, FUNDED, FUNDED], [OPENED, FUNDED, SIGNED],
    [OPENED, FUNDED, reservation(1n), reservation(1n)], [OPENED, FUNDED, reservation(1n), SIGNED, SIGNED],
    [OPENED, FUNDED, { kind: "settled", outcome: "not-executed" }], [OPENED, FUNDED, reservation(1n), { kind: "settled", outcome: "executed" }],
    [OPENED, FUNDED, reservation(1n), SIGNED, { kind: "settled", outcome: "unknown" }], [{ ...OPENED, address: SYSTEM }], [{ kind: "reset" }],
    [OPENED, { ...FUNDED, signature: "x" }], [OPENED, FUNDED, { ...reservation(1n), amount: "-1" }], [OPENED, FUNDED, { ...reservation(1n), tip: 0 }],
    [OPENED, FUNDED, { ...reservation(1n), rent: undefined }], [OPENED, FUNDED, { ...reservation(1n), message: "x" }]])
    assert.throws(() => replay(stored(...list)), corrupt, JSON.stringify(list.at(-1)));
  assert.throws(() => replay(stored({ ...OPENED, plan: sha256("another plan") })), refused(/Another plan already used this wallet/));
});

test("finalized history must be complete, with one funding, no top-up and no unrecorded spending", () => {
  const row = (signature: string, change: bigint) => ({ signature, change });
  const chain = (...history: { signature: string; change: bigint }[]) =>
    ({ history, balance: history.reduce((sum, { change }) => sum + change, 0n) });
  const fund = row(txid(1), 4n * SOL), opened = replay(stored(OPENED));
  const check = (budget: WalletBudget, facts: Parameters<typeof checkChain>[2]) => checkChain(limits, budget, facts);
  assert.deepEqual(check(NO_BUDGET, chain()), { balance: 0n, funding: null });
  assert.deepEqual(check(opened, chain()), { balance: 0n, funding: null });
  assert.deepEqual(check(opened, chain(fund)), { balance: 4n * SOL, funding: txid(1) });
  // A row without a lamport change is no funding, but it ends freshness.
  assert.throws(() => check(NO_BUDGET, chain(row(txid(9), 0n))), refused(/not fresh, or its budget is missing/));
  assert.throws(() => check(NO_BUDGET, chain(fund)), refused(/not fresh, or its budget is missing/));
  assert.deepEqual(check(opened, chain(fund, row(txid(9), 0n))).funding, txid(1));
  const once = refused(/exactly one funding of 4 SOL/);
  for (const wrong of [chain(row(txid(1), 4n * SOL - 1n)), chain(row(txid(1), 2n * SOL)), chain(row(txid(1), 2n * SOL), row(txid(3), 2n * SOL)), chain(row(txid(1), 1n)),
    chain(fund, row(txid(3), -5_000n))]) assert.throws(() => check(opened, wrong), once);
  for (const excess of [chain(row(txid(1), 4n * SOL + 1n)), chain(fund, row(txid(3), 1n)), chain(fund, row(txid(3), 4n * SOL))])
    assert.throws(() => check(opened, excess), refused(/above the one funding of 4 SOL/));

  const settled = (outcome: string) => replay(stored(OPENED, FUNDED, reservation(100n), SIGNED, { kind: "settled", outcome }));
  const spent = row(txid(2), -5_100n);
  assert.equal(check(settled("executed"), chain(fund, spent)).balance, 4n * SOL - 5_100n);
  assert.equal(check(settled("landed-failed"), chain(fund, row(txid(2), -5_000n))).balance, 4n * SOL - 5_000n);
  assert.equal(check(settled("not-executed"), chain(fund)).balance, 4n * SOL);
  // A later top-up is refused even while the balance stays below 4 SOL.
  assert.throws(() => check(settled("executed"), chain(fund, spent, row(txid(3), 1n))), once);
  assert.throws(() => check(settled("executed"), chain(row(txid(3), 4n * SOL), spent)), once);
  for (const [outcome, facts] of [["executed", chain(fund)], ["landed-failed", chain(fund)], ["not-executed", chain(fund, spent)]] as const)
    assert.throws(() => check(settled(outcome), facts), refused(/outcome and the finalized history disagree/), outcome);
  assert.throws(() => check(settled("executed"), chain(fund, row(txid(2), -5_101n))), refused(/more than its reservation/));
  for (const broken of [{ ...chain(fund), balance: 4n * SOL - 1n }, { ...chain(), balance: 4n * SOL }, { ...chain(fund), balance: 4_000_000_000 },
    { balance: 4n * SOL, history: [{ signature: txid(1), change: 4_000_000_000 }] }, { balance: 4n * SOL, history: [row("x", 4n * SOL)] }])
    assert.throws(() => check(opened, broken as never), refused(/history is incomplete or disagrees/));
});

// ---- The opened wallet. Each case runs in its own process, because the key path comes from that process's environment ----

/** One finalized devnet, in memory. */
class FakeChain implements DevnetWalletReader {
  genesis: unknown = DEVNET;
  history: { signature: string; change: bigint }[] = [];
  reads = 0;
  constructor(...changes: bigint[]) { this.history = changes.map((change, at) => ({ signature: txid(at + 1), change })); }
  async getGenesisHash() { this.reads++; if (this.genesis === undefined) throw Error("endpoint credential"); return this.genesis as string; }
  async readWallet() { return { balance: this.history.reduce((sum, row) => sum + row.change, 0n), history: [...this.history] }; }
}
function place(root: string) {
  const signer = generateTestSigner();
  const bin = join(root, "bin"), keys = join(root, "keys"), budgets = join(root, "budgets"), path = join(keys, "wallet.json"), ran = join(root, "ran");
  for (const at of [bin, keys]) mkdirSync(at, { mode: 0o700 });
  writeFileSync(path, canary, { mode: 0o600 });
  const prints = (address: string) => writeFileSync(join(bin, "solana-keygen"), `#!/bin/sh\necho x >> '${ran}'\necho '${address}'\n`, { mode: 0o700 });
  prints(signer.publicKey);
  const file = planText(signer.publicKey), store = join(budgets, signer.publicKey);
  const open = (chain: DevnetWalletReader, plan = file, approved: string | null = sha256(plan), at = path) =>
    openDevnetWalletForTest(Buffer.from(plan), at, chain, bin, approved, budgets);
  /** Starts of the stand-in CLI. No other program is ever handed the key file. */
  const keyUses = () => existsSync(ran) ? readFileSync(ran, "utf8").length / 2 : 0;
  /** A legacy message of this wallet. Each number gives another message. */
  const message = (n: number, payer = signer) => Uint8Array.from([1, 0, 1, 2, ...Buffer.from(publicBytes(payer.publicKey)), ...new Uint8Array(32), ...new Uint8Array(32).fill(n), 0]);
  /** Reserves, signs and lands one transaction of this cost. */
  const spend = async (wallet: Awaited<ReturnType<typeof open>>, chain: FakeChain, n: number, cost: WalletDebit, change: bigint,
    outcome: "executed" | "landed-failed" = "executed") => {
    await wallet.reserve(message(n), cost);
    const signature = signer.sign(message(n));
    wallet.signed(message(n), signature);
    chain.history.push({ signature: encodeBase58(signature), change });
    wallet.settle(outcome);
  };
  return { signer, prints, keys, path, budgets, store, file, open, keyUses, message, spend };
}
function publicBytes(address: string): Uint8Array {
  let value = 0n;
  for (const char of address) value = value * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char));
  return Buffer.from(value.toString(16).padStart(64, "0"), "hex");
}
const open2 = async (at: ReturnType<typeof place>, chain: FakeChain) => {
  await at.open(chain);
  chain.history.push({ signature: txid(1), change: 4n * SOL });
  return at.open(chain);
};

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
    assert.deepEqual(wallet.budget(), { funded: false, spent: 0n, transactions: 0, pending: false });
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
    assert.deepEqual(readdirSync(at.store), []);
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
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL, transactions: 2, pending: false });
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
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 2, pending: false });
  },

  async "a restart keeps the budget, failed transactions count, and the thirteenth transaction is refused"(root) {
    const at = place(root), chain = new FakeChain();
    await open2(at, chain);
    for (let n = 1; n <= 12; n++) // Each round opens the wallet again, as a new process and a new run id do.
      await at.spend(await at.open(chain), chain, n, costing(SOL / 10n), n % 2 ? -5_000n : -SOL / 10n, n % 2 ? "landed-failed" : "executed");
    const wallet = await at.open(chain);
    assert.deepEqual(wallet.budget(), { funded: true, spent: 6n * SOL / 5n, transactions: 12, pending: false });
    await assert.rejects(wallet.reserve(at.message(13), debit()), refused(/no transaction left/));
    for (const name of readdirSync(at.store)) assert.equal(lstatSync(join(at.store, name)).mode & 0o7777, 0o600);
    assert.equal(lstatSync(at.store).mode & 0o7777, 0o700);
    // Another approved plan, for example with tighter limits, cannot take the wallet over.
    await assert.rejects(at.open(chain, planText(at.signer.publicKey, { maxTransactions: 11 })), refused(/Another plan already used this wallet/));
  },

  async "an unknown outcome keeps its reservation and stops the wallet until it is proven"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    const stopped = refused(/^Outcome unknown\. Don't retry\./);
    await wallet.reserve(at.message(1), costing(SOL / 2n));
    for (const one of [wallet, await at.open(chain)]) {
      assert.deepEqual(one.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true });
      await assert.rejects(one.reserve(at.message(2), debit()), stopped);
      assert.throws(() => one.settle("executed"), refused(/out of order/), "nothing signed can have executed");
    }
    const signature = at.signer.sign(at.message(1));
    const wrong = refused(/not this wallet's for the reserved message/);
    assert.throws(() => wallet.signed(at.message(2), at.signer.sign(at.message(2))), wrong);
    assert.throws(() => wallet.signed(at.message(1), at.signer.sign(at.message(2))), wrong);
    assert.throws(() => wallet.signed(at.message(1), new Uint8Array(64)), wrong);
    wallet.signed(at.message(1), signature);
    await assert.rejects(wallet.reserve(at.message(2), debit()), stopped);
    wallet.settle("executed");
    // Said to be executed, but not in finalized history yet: still no second reservation.
    await assert.rejects(wallet.reserve(at.message(2), debit()), refused(/finalized history disagree/));
    chain.history.push({ signature: encodeBase58(signature), change: -SOL / 2n });
    await wallet.reserve(at.message(2), debit());
    wallet.settle("not-executed");
    assert.equal(wallet.budget().spent, SOL / 2n + 5_000n, "a transaction that never executed still counts");
    assert.throws(() => wallet.settle("not-executed"), refused(/out of order/));
    await assert.rejects(wallet.reserve(at.message(3, generateTestSigner()), debit()), refused(/another fee payer/));
  },

  async "of many concurrent reservations exactly one is stored"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain), second = await at.open(chain);
    const results = await Promise.allSettled([wallet, second, wallet, second].map((one, n) => one.reserve(at.message(n), costing(SOL / 2n))));
    assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected", "rejected", "rejected"]);
    for (const result of results) if (result.status === "rejected") assert.equal(result.reason.name, "DevnetWalletRefused");
    assert.deepEqual(wallet.budget(), { funded: true, spent: SOL / 2n, transactions: 1, pending: true });
  },

  async "separate processes cannot reserve the same budget twice"(root) {
    const at = place(root);
    await open2(at, new FakeChain());
    const racers = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>(done => {
      spawn(process.execPath, [self, "race", root, at.signer.publicKey], { stdio: "ignore",
        env: { BARK_FRONTIER_PROFILE: "test", BARK_DEVNET_KEYPAIR: at.path } }).on("close", done);
    })));
    assert.deepEqual(racers.sort(), [0, 7, 7, 7]);
    assert.equal(readdirSync(at.store).length, 3);
  },

  async "a started wallet is refused when its budget is missing, changed or exposed"(root) {
    const at = place(root), chain = new FakeChain(), wallet = await open2(at, chain);
    await at.spend(wallet, chain, 1, costing(SOL / 2n), -SOL / 2n);
    const names = readdirSync(at.store).sort();
    assert.deepEqual(names, ["000.json", "001.json", "002.json", "003.json", "004.json"]);
    const broken = refused(/budget is missing|budget could not|finalized history disagree|unrecorded spending/);
    const refuses = async (label: string) => {
      await assert.rejects(at.open(chain), broken, label);
      await assert.rejects(wallet.reserve(at.message(2), debit()), broken, label);
    };
    for (const name of names) {
      const file = join(at.store, name), kept = readFileSync(file, "utf8");
      rmSync(file);
      if (name !== "004.json") await refuses("missing " + name);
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
    // Without its last records the landed transaction is unrecorded. Without any record the wallet is not fresh.
    renameSync(at.store, at.store + ".away");
    await refuses("the whole budget");
    rmSync(at.store, { recursive: true });
    renameSync(at.store + ".away", at.store);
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
