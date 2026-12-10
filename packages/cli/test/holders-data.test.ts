import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyAlertState, evaluateAlert, proposeRules } from "@bark/alerts";
import { PublicKey, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM, type RpcAccountInfo } from "@bark/solana";
import { holderShareReport, holderShares, type HolderSource } from "../src/holders-data.js";

const address = (byte: number): string => new PublicKey(Buffer.alloc(32, byte)).toBase58();
const MINT = address(1);
const A = address(2);
const B = address(3);
const OWNER = address(4);

function tokenAccount(owner: string, amount: string, mint = MINT, extended = false): RpcAccountInfo {
  const data = Buffer.alloc(extended ? 170 : 165);
  data.set(new PublicKey(mint).toBytes(), 0);
  data.set(new PublicKey(owner).toBytes(), 32);
  data.writeBigUInt64LE(BigInt(amount), 64);
  data[108] = 1; // initialized
  if (extended) data[165] = 2; // Token-2022 Account type
  return {
    data: [data.toString("base64"), "base64"],
    owner: (extended ? TOKEN_2022_PROGRAM : SPL_TOKEN_PROGRAM).toBase58(),
    executable: false,
    lamports: 1,
    rentEpoch: 0,
  };
}

const source = (
  supply: string | null,
  accounts: Array<{ address: string; amount: string; info?: RpcAccountInfo | null }>,
): HolderSource => ({
  getTokenSupply: async () => supply === null ? null : { amount: supply, decimals: 6 },
  getTokenLargestAccounts: async () => accounts,
  getMultipleAccounts: async (addresses) => addresses.map((key) => {
    const row = accounts.find((account) => account.address === key);
    assert.ok(row);
    return row.info === undefined ? tokenAccount(key, row.amount) : row.info;
  }),
});

test("shares are basis points of supply, rounded down", async () => {
  const facts = await holderShares(source("1000000", [{ address: A, amount: "250000" }, { address: B, amount: "9999" }]), MINT);
  assert.equal(facts[0]?.shareBps, 2500);
  assert.equal(facts[1]?.shareBps, 99, "9999/1000000 is 0.9999%, floored to 99 bps");
});

test("zero-balance accounts are not holders", async () => {
  const facts = await holderShares(source("1000", [{ address: A, amount: "0" }, { address: B, amount: "1000" }]), MINT);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]?.shareBps, 10000);
});

test("a missing supply throws rather than returning an empty list", async () => {
  await assert.rejects(holderShares(source(null, []), MINT), /no token supply/);
});

test("a zero supply is refused instead of dividing by it", async () => {
  await assert.rejects(holderShares(source("0", []), MINT), /supply is zero/);
});

test("holders are sorted by share", async () => {
  const facts = await holderShares(source("100", [{ address: A, amount: "10" }, { address: B, amount: "50" }]), MINT);
  assert.equal(facts[0]?.address, B);
});

test("largest token accounts produce one alert for their owner, not the accounts", async () => {
  const facts = await holderShares(source("1000000", [
    { address: A, amount: "7501", info: tokenAccount(OWNER, "7501", MINT, true) },
    { address: B, amount: "12599", info: tokenAccount(OWNER, "12599", MINT, true) },
  ]), MINT);
  // Neither account alone meets the proposal threshold. Round only after adding the balances.
  assert.deepEqual(facts, [{ address: OWNER, shareBps: 201 }]);
  const wallets = proposeRules({ mint: MINT, holders: facts }).proposals
    .map(({ rule }) => rule).filter((rule) => rule.source.kind === "wallet");
  assert.equal(wallets.length, 1);
  assert.deepEqual(wallets[0].source, { kind: "wallet", address: OWNER });
  const event = { mint: MINT, wallet: OWNER, quoteSize: 1n, at: 1 };
  assert.equal(evaluateAlert(wallets[0], event, emptyAlertState()).fire, true);
  assert.equal(evaluateAlert(wallets[0], { ...event, wallet: A }, emptyAlertState()).fire, false);
});

test("owner resolution rejects missing or mismatched token account metadata", async () => {
  const mintData = tokenAccount(OWNER, "50", MINT, true);
  const bytes = Buffer.from(mintData.data[0], "base64");
  bytes[165] = 1; // Token-2022 Mint type, not Account
  mintData.data[0] = bytes.toString("base64");
  const invalid: Array<[RpcAccountInfo | null, RegExp]> = [
    [null, /could not resolve token account owner/],
    [{ ...tokenAccount(OWNER, "50"), owner: MINT }, /could not resolve token account owner/],
    [tokenAccount(OWNER, "50", address(5)), /mint mismatch/],
    [{ ...tokenAccount(OWNER, "50"), data: ["", "base64"] }, /invalid token account data/],
    [mintData, /invalid token account data/],
  ];
  for (const [info, error] of invalid) {
    await assert.rejects(holderShares(source("100", [{ address: A, amount: "50", info }]), MINT), error);
  }
  const incomplete = source("100", [{ address: A, amount: "50" }]);
  incomplete.getMultipleAccounts = async () => [];
  await assert.rejects(holderShares(incomplete, MINT), /incomplete token account metadata/);
});

test("holder shares use balances read with the resolved owner", async () => {
  const reader = source("100", [
    { address: A, amount: "50", info: tokenAccount(OWNER, "10") },
    { address: B, amount: "20", info: tokenAccount(OWNER, "0") },
  ]);
  const facts = await holderShares(reader, MINT);
  assert.deepEqual(facts, [{ address: OWNER, shareBps: 1000 }]);
  const report = await holderShareReport(reader, MINT);
  assert.deepEqual(report.facts, facts);
  assert.equal(report.identity, "owner");
  assert.equal(report.coverage, "largest-accounts-only");
  assert.equal(report.observationContext, "unknown");
  assert.equal(report.listedSupply, 70n);
  assert.equal(report.observedSupply, 10n);
  assert.equal(report.resolvedAccounts, 2);
});

test("resolved holder balances must not exceed the observed supply", async () => {
  await assert.rejects(holderShares(source("100", [
    { address: A, amount: "90", info: tokenAccount(OWNER, "120") },
  ]), MINT), /holder balances exceed total supply/);
  await assert.rejects(holderShares(source("100", [
    { address: A, amount: "40", info: tokenAccount(OWNER, "60") },
    { address: B, amount: "40", info: tokenAccount(B, "60") },
  ]), MINT), /holder balances exceed total supply/);
});
