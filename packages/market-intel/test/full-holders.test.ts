import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import type { SolanaRpc } from "@bark/solana";
import { fetchFullHolders, aggregateTokenAccounts, TOKEN_2022_PROGRAM_ID } from "../src/full-holders.js";

const MINT = "MintA";

test("several accounts for one owner are summed into one holder", () => {
  const { holders, skipped } = aggregateTokenAccounts([
    { owner: "alice", mint: MINT, amount: 10n },
    { owner: "alice", mint: MINT, amount: 5n },
    { owner: "bob", mint: MINT, amount: 40n },
  ], MINT);
  assert.equal(skipped, 0);
  assert.deepEqual(holders, [{ owner: "bob", amount: 40n }, { owner: "alice", amount: 15n }]);
});

test("other mints and zero balances are skipped, not counted as holders", () => {
  const { holders, skipped } = aggregateTokenAccounts([
    { owner: "alice", mint: MINT, amount: 10n },
    { owner: "carol", mint: "OtherMint", amount: 99n },
    { owner: "dave", mint: MINT, amount: 0n },
  ], MINT);
  assert.equal(skipped, 2);
  assert.deepEqual(holders, [{ owner: "alice", amount: 10n }]);
});

test("an empty scan is an empty set, not an error", () => {
  assert.deepEqual(aggregateTokenAccounts([], MINT), { holders: [], skipped: 0 });
});
test("a Token-2022 account with extension bytes is scanned, not filtered out", async () => {
  const mintBytes = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
  const ownerBytes = Uint8Array.from({ length: 32 }, (_, index) => 200 - index);
  const base = Buffer.alloc(165);
  Buffer.from(mintBytes).copy(base, 0);
  Buffer.from(ownerBytes).copy(base, 32);
  base.writeBigUInt64LE(123n, 64);
  const extended = Buffer.concat([base, Buffer.alloc(35, 1)]);
  const rpc = {
    getProgramAccounts: async (programId: string) =>
      programId === TOKEN_2022_PROGRAM_ID
        ? [{ pubkey: "11111111111111111111111111111111", account: { data: [extended.toString("base64"), "base64"] } }]
        : [],
  } as unknown as SolanaRpc;
  const result = await fetchFullHolders(rpc, encodeBase58(mintBytes));
  assert.equal(result.accountsScanned, 1);
  assert.equal(result.holders.length, 1);
  assert.equal(result.holders[0]?.amount, 123n);
  assert.equal(result.holders[0]?.owner, encodeBase58(ownerBytes));
  assert.equal(result.identity, "owner");
  assert.equal(result.observedSupply, 123n);
  assert.equal(result.totalSupply, null);
  await assert.rejects(fetchFullHolders(rpc, encodeBase58(mintBytes), 122n), /holder balances exceed total supply/);
  const conserved = await fetchFullHolders(rpc, encodeBase58(mintBytes), 123n);
  assert.equal(conserved.totalSupply, conserved.observedSupply);
});

test("AUD-141: scan counts distinguish rows seen, decoded, skipped and owners", async () => {
  const mint = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
  const owner = Uint8Array.from({ length: 32 }, (_, index) => 200 - index);
  const account = Buffer.alloc(165);
  account.set(mint);
  account.set(owner, 32);
  account.writeBigUInt64LE(10n, 64);
  const row = { pubkey: "11111111111111111111111111111111", account: { data: [account.toString("base64"), "base64"] } };
  const rpc = {
    getProgramAccounts: async (programId: string) => programId === TOKEN_2022_PROGRAM_ID
      ? [{ ...row, account: { data: ["", "base64"] } }]
      : [row, { ...row, pubkey: encodeBase58(owner) }],
  } as unknown as SolanaRpc;
  const result = await fetchFullHolders(rpc, encodeBase58(mint));
  assert.deepEqual(result, {
    accountsScanned: 3,
    accountsDecoded: 2,
    skipped: 1,
    identity: "owner",
    observedSupply: 20n,
    totalSupply: null,
    holders: [{ owner: encodeBase58(owner), amount: 20n }],
  });
});
