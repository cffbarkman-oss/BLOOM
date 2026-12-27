import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH, type RpcAccountInfo } from "@bark/solana";
import {
  AMM_V4_ACCOUNT_SIZE, RAYDIUM_AMM_V4_PROGRAM_ID,
  WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR, ORCA_WHIRLPOOL_PROGRAM_ID,
  CLMM_POOL_SIZE, CLMM_POOL_DISCRIMINATOR, RAYDIUM_CLMM_PROGRAM_ID,
  LB_PAIR_SIZE, LB_PAIR_DISCRIMINATOR, METEORA_DLMM_PROGRAM_ID,
  BONKSWAP_POOL_SIZE, BONKSWAP_POOL_DISCRIMINATOR, BONKSWAP_PROGRAM_ID,
  SOL_USDC_VENUES, readSolUsdcChainQuotes, bonkswapSpotPrice,
} from "../src/index.js";

function account(program: string, bytes: Uint8Array): RpcAccountInfo & { synthetic: true } {
  return {
    synthetic: true, owner: program, executable: false, lamports: 1, rentEpoch: 0, space: bytes.length,
    data: [encodeBase58(bytes), "base58"],
  };
}

test("AUD-069: venue account reads honor supported program-owned layouts and reported encoding", async () => {
  const amm = Buffer.alloc(AMM_V4_ACCOUNT_SIZE);
  const orca = Buffer.alloc(WHIRLPOOL_ACCOUNT_SIZE);
  orca.set(Buffer.from(WHIRLPOOL_DISCRIMINATOR, "hex"));
  orca.writeBigUInt64LE(1n, 73); // positive observed sqrt price
  const clmm = Buffer.alloc(CLMM_POOL_SIZE);
  clmm.set(Buffer.from(CLMM_POOL_DISCRIMINATOR, "hex"));
  clmm.writeBigUInt64LE(1n, 261);
  const dlmm = Buffer.alloc(LB_PAIR_SIZE);
  dlmm.set(Buffer.from(LB_PAIR_DISCRIMINATOR, "hex"));
  dlmm.writeUInt16LE(1, 80); // positive bin step
  const bonk = Buffer.alloc(BONKSWAP_POOL_SIZE);
  bonk.set(Buffer.from(BONKSWAP_POOL_DISCRIMINATOR, "hex"));
  // The Raydium AMM pool above is zero-filled, so both of its vaults must hold the all-zero mint.
  const vault = Buffer.alloc(TOKEN_ACCOUNT_MIN_LENGTH);
  vault.writeBigUInt64LE(1n, 64); // positive amount
  vault[108] = 1; // initialized
  const vaultAccount = { ...account(SPL_TOKEN_PROGRAM.toBase58(), vault), data: [vault.toString("base64"), "base64"] };
  const bonkAddress = encodeBase58(new Uint8Array(32).fill(3));
  const byVenue = {
    "raydium-amm-v4": account(RAYDIUM_AMM_V4_PROGRAM_ID, amm),
    "raydium-clmm": account(RAYDIUM_CLMM_PROGRAM_ID, clmm),
    "orca-whirlpool": account(ORCA_WHIRLPOOL_PROGRAM_ID, orca),
    "meteora-dlmm": account(METEORA_DLMM_PROGRAM_ID, dlmm),
  };
  const byAddress = new Map(SOL_USDC_VENUES.map(({ pool, venue }) => [pool, byVenue[venue]] as const));
  byAddress.set(bonkAddress, account(BONKSWAP_PROGRAM_ID, bonk));
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid", maxRetries: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      let value;
      if (request.method === "getAccountInfo") {
        value = byAddress.get(request.params[0]);
        assert.ok(value);
      } else if (request.method === "getMultipleAccounts") {
        value = request.params[0].map(() => vaultAccount);
      } else {
        assert.equal(request.method, "getTokenAccountBalance");
        value = { amount: "1", decimals: 0, uiAmount: 1, uiAmountString: "1" };
      }
      return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id: request.id, result: { context: { slot: 1 }, value } }));
    },
  });
  const quotes = await readSolUsdcChainQuotes(rpc);
  assert.deepEqual(quotes.map(({ venue, pool }) => ({ venue, pool })), SOL_USDC_VENUES);
  assert.ok(await bonkswapSpotPrice(rpc, bonkAddress));
});
