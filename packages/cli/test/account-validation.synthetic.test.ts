import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { encodeBase58, PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH,
  type RpcAccountInfo } from "@bark/solana";
import { BONDING_CURVE_V1_LENGTH, DISCRIMINATORS as pumpDiscriminators, PUMP_PROGRAM_ID,
  deriveBondingCurveAddress } from "@bark/pumpfun";
import { DISCRIMINATORS as swapDiscriminators, POOL_OBSERVED_LENGTH, PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import {
  LAUNCHLAB_POOL_DISCRIMINATOR, LAUNCHLAB_POOL_SIZE, MOONSHOT_CURVE_DISCRIMINATOR,
  MOONSHOT_CURVE_SIZE, MOONSHOT_PROGRAM_ID, RAYDIUM_LAUNCHLAB_PROGRAM_ID,
} from "@bark/venues";
import { commandLaunchlab } from "../src/commands/launchlab.js";
import { commandMoonshot } from "../src/commands/moonshot.js";
import { commandCurve } from "../src/commands/curve.js";
import { commandPool } from "../src/commands/pool.js";
import type { Args } from "../src/commands/shared.js";

const target = new PublicKey(new Uint8Array(32).fill(5)).toBase58();

function syntheticAccount(owner: string, bytes: Uint8Array, encoding: "base58" | "base64" = "base64"): RpcAccountInfo & { synthetic: true } {
  return {
    synthetic: true, owner, executable: false, lamports: 1, rentEpoch: 0, space: bytes.length,
    data: [encoding === "base58" ? encodeBase58(bytes) : Buffer.from(bytes).toString("base64"), encoding],
  };
}

async function readJson(
  t: TestContext,
  command: (args: Args, rpc: SolanaRpc) => Promise<void>,
  account: RpcAccountInfo | ((address: string) => RpcAccountInfo),
): Promise<Record<string, unknown>> {
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid", maxRetries: 0,
    fetch: async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      assert.equal(request.method, "getAccountInfo");
      return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id: request.id, result: {
        context: { slot: 1 }, value: typeof account === "function" ? account(request.params[0]) : account,
      } }));
    },
  });
  let stdout = "";
  const capture = t.mock.method(process.stdout, "write", (chunk: string) => { stdout += chunk; return true; });
  try {
    await command({ command: "synthetic-account-read", target, json: true, rpcUrl: "", extra: [],
      seconds: 0, taker: "", watchSeconds: 0, outPath: "" }, rpc);
  } finally {
    capture.mock.restore();
  }
  return JSON.parse(stdout) as Record<string, unknown>;
}

test("AUD-069: LaunchLab and Moonshot CLI accept program-owned accounts with reported base58 encoding", async (t) => {
  const launch = Buffer.alloc(LAUNCHLAB_POOL_SIZE);
  launch.set(Buffer.from(LAUNCHLAB_POOL_DISCRIMINATOR, "hex"));
  launch.writeBigUInt64LE(100n, 69); // nonzero fundraising target for a normal report
  const launchResult = await readJson(t, commandLaunchlab, syntheticAccount(RAYDIUM_LAUNCHLAB_PROGRAM_ID, launch, "base58"));
  assert.equal(launchResult.pool, target);

  const moonshot = Buffer.alloc(MOONSHOT_CURVE_SIZE);
  moonshot.set(Buffer.from(MOONSHOT_CURVE_DISCRIMINATOR, "hex"));
  moonshot.writeBigUInt64LE(100n, 8); // nonzero total supply for a normal report
  const moonshotResult = await readJson(t, commandMoonshot, syntheticAccount(MOONSHOT_PROGRAM_ID, moonshot, "base58"));
  assert.equal(moonshotResult.curve, target);
});

test("AUD-069: CLI inspects direct and derived program-owned bonding curves", async (t) => {
  const bytes = Buffer.alloc(BONDING_CURVE_V1_LENGTH);
  bytes.set(Buffer.from(pumpDiscriminators.bondingCurveAccount, "hex"));
  const curve = syntheticAccount(PUMP_PROGRAM_ID.toBase58(), bytes);
  assert.equal((await readJson(t, commandCurve, curve)).address, target);
  const derived = deriveBondingCurveAddress(target).address.toBase58();
  const mint = syntheticAccount(SPL_TOKEN_PROGRAM.toBase58(), Buffer.alloc(82));
  const fromMint = await readJson(t, commandCurve, address => {
    if (address === target) return mint;
    assert.equal(address, derived);
    return curve;
  });
  assert.equal(fromMint.address, derived);
});

test("AUD-069: CLI inspects a program-owned pool with its initialized legacy and extended vaults", async (t) => {
  const bytes = Buffer.alloc(POOL_OBSERVED_LENGTH);
  bytes.set(Buffer.from(swapDiscriminators.pool, "hex"));
  const key = (seed: number) => new Uint8Array(32).fill(seed);
  const baseMint = key(6);
  const quoteMint = key(7);
  const baseAddress = key(8);
  const quoteAddress = key(9);
  bytes.set(baseMint, 43);
  bytes.set(quoteMint, 75);
  bytes.set(baseAddress, 139);
  bytes.set(quoteAddress, 171);
  const base = Buffer.alloc(TOKEN_ACCOUNT_MIN_LENGTH);
  base.set(baseMint);
  base[108] = 1;
  const quote = Buffer.alloc(TOKEN_ACCOUNT_MIN_LENGTH + 1);
  quote.set(quoteMint);
  quote[108] = 1;
  quote[TOKEN_ACCOUNT_MIN_LENGTH] = 2;
  const report = await readJson(t, commandPool, address => {
    if (address === target) return syntheticAccount(PUMPSWAP_PROGRAM_ID.toBase58(), bytes);
    if (address === encodeBase58(baseAddress)) return syntheticAccount(SPL_TOKEN_PROGRAM.toBase58(), base);
    assert.equal(address, encodeBase58(quoteAddress));
    return syntheticAccount(TOKEN_2022_PROGRAM.toBase58(), quote);
  });
  assert.equal(report.pool, target);
  assert.equal(report.baseMint, encodeBase58(baseMint));
  assert.equal(report.quoteMint, encodeBase58(quoteMint));
});
