import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH, type RpcAccountInfo,
} from "@bark/solana";
import { decodeRaydiumAmmV4, raydiumAmmSpotPrice, RAYDIUM_AMM_V4_PROGRAM_ID, SOL_USDC_VENUES } from "../src/index.js";

/**
 * Offline: the pool bytes are the recorded SOL/USDC AMM v4 pool (coin SOL, 9 decimals; pc USDC, 6
 * decimals). Every vault account, balance and node reply here is synthetic.
 */
const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-amm-v4-solusdc.json"), "utf8"));
const poolBytes = Buffer.from(fixture.dataBase64, "base64");
const pool = decodeRaydiumAmmV4(poolBytes);
const poolAddress = SOL_USDC_VENUES[0]!.pool;
const TOKEN_PROGRAM = SPL_TOKEN_PROGRAM.toBase58();

type SyntheticAccount = RpcAccountInfo & { synthetic: true };
type Vaults = readonly [SyntheticAccount | null, SyntheticAccount | null];

function account(owner: string, bytes: Uint8Array): SyntheticAccount {
  return {
    synthetic: true, owner, executable: false, lamports: 2_039_280, rentEpoch: 0, space: bytes.length,
    data: [Buffer.from(bytes).toString("base64"), "base64"],
  };
}

/** SPL Token layout: mint at 0, owner at 32, amount (u64) at 64, state at 108. */
function vault(mint: string, amount: bigint, size = TOKEN_ACCOUNT_MIN_LENGTH): SyntheticAccount {
  const bytes = Buffer.alloc(Math.max(size, TOKEN_ACCOUNT_MIN_LENGTH));
  bytes.set(new PublicKey(mint).toBytes(), 0);
  bytes.fill(7, 32, 64);
  bytes.writeBigUInt64LE(amount, 64);
  bytes[108] = 1;
  return account(TOKEN_PROGRAM, bytes.subarray(0, size));
}

interface Sent { method: string; params: unknown[] }

/**
 * A synthetic node. Each vault request sees the next bank; the last one repeats. It also answers
 * getTokenAccountBalance: a reader that asks vault by vault gets two banks.
 */
function node(...banks: readonly Vaults[]): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  let reads = 0;
  const nextBank = (): { slot: number; vaults: Vaults } => {
    const at = Math.min(reads, banks.length - 1);
    reads += 1;
    return { slot: 100 + at, vaults: banks[at]! };
  };
  const pick = (vaults: Vaults, address: unknown): SyntheticAccount | null => {
    if (address === pool.coinVault) return vaults[0];
    assert.equal(address, pool.pcVault, "only the pool's own vaults may be read");
    return vaults[1];
  };
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid", maxRetries: 0,
    fetch: async (_input, init) => {
      const { id, method, params } = JSON.parse(String(init?.body));
      sent.push({ method, params });
      let slot = 99;
      let value: unknown;
      if (method === "getAccountInfo") {
        assert.equal(params[0], poolAddress);
        value = account(RAYDIUM_AMM_V4_PROGRAM_ID, poolBytes);
      } else if (method === "getMultipleAccounts") {
        const bank = nextBank();
        slot = bank.slot;
        value = params[0].map((address: unknown) => pick(bank.vaults, address));
      } else {
        assert.equal(method, "getTokenAccountBalance");
        const bank = nextBank();
        slot = bank.slot;
        const amount = Buffer.from(pick(bank.vaults, params[0])!.data[0], "base64").readBigUInt64LE(64);
        value = { amount: String(amount), decimals: params[0] === pool.coinVault ? 9 : 6, uiAmount: null, uiAmountString: "" };
      }
      return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id, result: { context: { slot }, value } }));
    },
  });
  return { rpc, sent };
}

// 1,500 SOL against 225,000 USDC.
const COIN = vault(pool.coinMint, 1_500_000_000_000n);
const PC = vault(pool.pcMint, 225_000_000_000n);

test("both Raydium vaults are named in order in exactly one request", async () => {
  const { rpc, sent } = node([COIN, PC]);
  await raydiumAmmSpotPrice(rpc, poolAddress);
  assert.notEqual(pool.coinVault, pool.pcVault);
  assert.deepEqual(sent, [
    { method: "getAccountInfo", params: [poolAddress, { encoding: "base64", commitment: "confirmed" }] },
    { method: "getMultipleAccounts", params: [[pool.coinVault, pool.pcVault], { encoding: "base64", commitment: "confirmed" }] },
  ]);
});

test("the Raydium price and reserves match the hand-computed value", async () => {
  // 225,000 USDC / 1,500 SOL = 150 USDC per SOL.
  assert.deepEqual(await raydiumAmmSpotPrice(node([COIN, PC]).rpc, poolAddress), {
    venue: "raydium-amm-v4",
    baseMint: "So11111111111111111111111111111111111111112",
    quoteMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    price: 150,
    baseReserve: 1_500_000_000_000n,
    quoteReserve: 225_000_000_000n,
    feeNumerator: 25n,
    feeDenominator: 10_000n,
  });
});

test("reserves above the safe integer range keep their last unit", async () => {
  const max = 2n ** 64n - 1n;
  const odd = 2n ** 53n + 1n;
  const spot = await raydiumAmmSpotPrice(node([vault(pool.coinMint, max), vault(pool.pcMint, odd)]).rpc, poolAddress);
  assert.equal(spot.baseReserve, max);
  assert.equal(spot.quoteReserve, odd);
});

test("a swap that lands between requests never mixes two banks into one price", async () => {
  // The swap sells 500 SOL into 1,500 SOL / 225,000 USDC: k is kept, so 2,000 SOL / 168,750 USDC remain.
  // The pool is worth 150 before and 84.375 after; reading one vault from each bank would say 112.5.
  const swapped: Vaults = [vault(pool.coinMint, 2_000_000_000_000n), vault(pool.pcMint, 168_750_000_000n)];
  const { rpc } = node([COIN, PC], swapped);
  const before = await raydiumAmmSpotPrice(rpc, poolAddress);
  const after = await raydiumAmmSpotPrice(rpc, poolAddress);
  assert.deepEqual([before.price, before.baseReserve, before.quoteReserve], [150, 1_500_000_000_000n, 225_000_000_000n]);
  assert.deepEqual([after.price, after.baseReserve, after.quoteReserve], [84.375, 2_000_000_000_000n, 168_750_000_000n]);
});

const notAProgramAccount = "expected a program-owned non-executable account";
const wrongSize = "unsupported account size";

/** One vault carries the defect, the other stays valid. */
const vaultDefects: ReadonlyArray<{ name: string; defect: (good: SyntheticAccount, mint: string) => SyntheticAccount | null; reason: string }> = [
  { name: "a null account", defect: () => null, reason: "no account" },
  { name: "a system-owned account", defect: (good) => ({ ...good, owner: "11111111111111111111111111111111" }), reason: notAProgramAccount },
  { name: "a Token-2022 account", defect: (good) => ({ ...good, owner: TOKEN_2022_PROGRAM.toBase58() }), reason: notAProgramAccount },
  { name: "an executable account", defect: (good) => ({ ...good, executable: true }), reason: notAProgramAccount },
  { name: "an empty account", defect: (_good, mint) => vault(mint, 5n, 0), reason: wrongSize },
  { name: "one byte short", defect: (_good, mint) => vault(mint, 5n, TOKEN_ACCOUNT_MIN_LENGTH - 1), reason: wrongSize },
  { name: "one byte long", defect: (_good, mint) => vault(mint, 5n, TOKEN_ACCOUNT_MIN_LENGTH + 1), reason: wrongSize },
  { name: "a reported size that contradicts the bytes", defect: (good) => ({ ...good, space: TOKEN_ACCOUNT_MIN_LENGTH + 1 }), reason: wrongSize },
];

for (const { name, defect, reason } of vaultDefects) {
  test("a Raydium vault is refused for " + name, async () => {
    await assert.rejects(raydiumAmmSpotPrice(node([defect(COIN, pool.coinMint), PC]).rpc, poolAddress), {
      message: "Raydium AMM v4 coin vault " + pool.coinVault + ": " + reason,
    });
    await assert.rejects(raydiumAmmSpotPrice(node([COIN, defect(PC, pool.pcMint)]).rpc, poolAddress), {
      message: "Raydium AMM v4 pc vault " + pool.pcVault + ": " + reason,
    });
  });
}

test("a Raydium vault that holds another mint is refused", async () => {
  const coinHoldsPc = {
    message: "Raydium AMM v4 coin vault " + pool.coinVault + ": holds mint " + pool.pcMint + ", but the pool names " + pool.coinMint,
  };
  const pcHoldsCoin = {
    message: "Raydium AMM v4 pc vault " + pool.pcVault + ": holds mint " + pool.coinMint + ", but the pool names " + pool.pcMint,
  };
  await assert.rejects(raydiumAmmSpotPrice(node([PC, COIN]).rpc, poolAddress), coinHoldsPc); // both swapped
  await assert.rejects(raydiumAmmSpotPrice(node([PC, PC]).rpc, poolAddress), coinHoldsPc);
  await assert.rejects(raydiumAmmSpotPrice(node([COIN, COIN]).rpc, poolAddress), pcHoldsCoin);
});

test("an empty Raydium vault gives no price", async () => {
  await assert.rejects(raydiumAmmSpotPrice(node([vault(pool.coinMint, 0n), PC]).rpc, poolAddress), {
    message: "base reserve is zero: a price cannot be computed",
  });
  await assert.rejects(raydiumAmmSpotPrice(node([COIN, vault(pool.pcMint, 0n)]).rpc, poolAddress), {
    message: "reserve ratio produced no price",
  });
});
