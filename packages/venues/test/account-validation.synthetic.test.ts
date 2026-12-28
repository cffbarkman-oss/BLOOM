import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, NATIVE_SOL_MINT, PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH, type RpcAccountInfo } from "@bark/solana";
import {
  AMM_V4_ACCOUNT_SIZE, RAYDIUM_AMM_V4_PROGRAM_ID,
  WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR, ORCA_WHIRLPOOL_PROGRAM_ID,
  CLMM_POOL_SIZE, CLMM_POOL_DISCRIMINATOR, RAYDIUM_CLMM_PROGRAM_ID,
  LB_PAIR_SIZE, LB_PAIR_DISCRIMINATOR, METEORA_DLMM_PROGRAM_ID,
  BONKSWAP_POOL_SIZE, BONKSWAP_POOL_DISCRIMINATOR, BONKSWAP_PROGRAM_ID,
  SOL_USDC_VENUES, readSolUsdcChainQuotes, bonkswapSpotPrice, orcaWhirlpoolSpotPrice, raydiumAmmSpotPrice,
} from "../src/index.js";

function account(program: string, bytes: Uint8Array): RpcAccountInfo & { synthetic: true } {
  return {
    synthetic: true, owner: program, executable: false, lamports: 1, rentEpoch: 0, space: bytes.length,
    data: [encodeBase58(bytes), "base58"],
  };
}

/** The same account as a batched read returns it: getMultipleAccountsAt accepts base64 only. */
function inBase64(program: string, bytes: Uint8Array): RpcAccountInfo & { synthetic: true } {
  return { ...account(program, bytes), data: [Buffer.from(bytes).toString("base64"), "base64"] };
}

test("AUD-069: venue account reads honor supported program-owned layouts and reported encoding", async () => {
  const amm = Buffer.alloc(AMM_V4_ACCOUNT_SIZE);
  const orca = Buffer.alloc(WHIRLPOOL_ACCOUNT_SIZE);
  orca.set(Buffer.from(WHIRLPOOL_DISCRIMINATOR, "hex"));
  orca.writeBigUInt64LE(1n, 73); // positive observed sqrt price
  orca.set(new PublicKey(NATIVE_SOL_MINT).toBytes(), 101);
  orca.set(new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v").toBytes(), 181); // USDC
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
  const vaultAccount = inBase64(SPL_TOKEN_PROGRAM.toBase58(), vault);
  const bonkAddress = encodeBase58(new Uint8Array(32).fill(3));
  const byVenue = {
    "raydium-amm-v4": [RAYDIUM_AMM_V4_PROGRAM_ID, amm],
    "raydium-clmm": [RAYDIUM_CLMM_PROGRAM_ID, clmm],
    "orca-whirlpool": [ORCA_WHIRLPOOL_PROGRAM_ID, orca],
    "meteora-dlmm": [METEORA_DLMM_PROGRAM_ID, dlmm],
  } as const;
  const byAddress = new Map<string, readonly [program: string, bytes: Uint8Array]>(
    SOL_USDC_VENUES.map(({ pool, venue }) => [pool, byVenue[venue]] as const),
  );
  byAddress.set(bonkAddress, [BONKSWAP_PROGRAM_ID, bonk]);
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid", maxRetries: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      let value;
      if (request.method === "getAccountInfo") {
        const single = byAddress.get(request.params[0]);
        assert.ok(single);
        value = account(...single);
      } else if (request.method === "getMultipleAccounts") {
        value = request.params[0].map((address: string) => {
          const pool = byAddress.get(address);
          return pool === undefined ? vaultAccount : inBase64(...pool);
        });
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
  // The single-pool readers still take whichever encoding the node reports for a pool.
  const poolOf = (venue: string): string => SOL_USDC_VENUES.find((entry) => entry.venue === venue)!.pool;
  assert.equal((await raydiumAmmSpotPrice(rpc, poolOf("raydium-amm-v4"))).price, 1);
  assert.equal((await orcaWhirlpoolSpotPrice(rpc, poolOf("orca-whirlpool"))).price, 1);
});
