import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { findAssociatedTokenAddress, findProgramAddress, PublicKey } from "@bark/solana";
import { decodeRaydiumCpmmPool, RAYDIUM_CPMM_PROGRAM_ID } from "../src/raydium-cpmm.js";
import { quoteRaydiumCpmmExactIn, quoteRaydiumCpmmExactOut } from "../src/raydium-cpmm-quote.js";
import type { RaydiumCpmmQuote, RaydiumCpmmQuoteResult } from "../src/raydium-cpmm-quote.js";
import { decodeCpmmAmmConfigFees } from "../src/venue-fee-configs.js";
import {
  buildRaydiumCpmmSwapBaseInput, RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES, RaydiumCpmmSwapIxError,
} from "../src/raydium-cpmm-swap-ix.js";
import type {
  RaydiumCpmmObservedPool, RaydiumCpmmSwapIxErrorCode, RaydiumCpmmSwapIxRequest,
} from "../src/raydium-cpmm-swap-ix.js";

// SYNTHETIC: every pool, wallet and balance is made up, except RECORDED_SWAPS. The pool bytes are written here at the
// PoolState offsets, and the seeds are spelled out here too, so neither comes from the module under test.

const CPMM = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const WSOL = "So11111111111111111111111111111111111111112";
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const OPEN_TIME = 1_798_000_000;

const key = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
const raw = (address: string): Uint8Array => new PublicKey(address).toBytes();
const pda = (...seeds: (string | Uint8Array)[]): string => findProgramAddress(seeds, new PublicKey(CPMM)).address.toBase58();
const associated = (wallet: string, mint: string): string =>
  findAssociatedTokenAddress(new PublicKey(wallet), new PublicKey(mint), new PublicKey(SPL_TOKEN)).address.toBase58();

const TRADER = key(1), POOL = key(21), CONFIG = key(22);
// CPMM keeps token 0 below token 1 in byte order. Wrapped SOL starts with byte 6, so these two fall on either side.
const TOKEN_ABOVE = key(9), TOKEN_BELOW = key(3);

interface PoolShape {
  address: string;
  config: string;
  mints: readonly [string, string];
  programs: readonly [string, string];
  status: number;
  openTime: bigint;
  /** Protocol, fund and creator fees, each for token 0 and then token 1. */
  accrued: readonly [bigint, bigint, bigint, bigint, bigint, bigint];
  creatorFeeOn: number;
  creatorFeeEnabled: boolean;
}

function poolBytes(shape: PoolShape): Uint8Array {
  const { address, mints } = shape;
  const data = Buffer.alloc(637);
  Buffer.from("f7ede3f5d7c3de46", "hex").copy(data, 0);
  const keys = [
    shape.config, key(23), pda("pool_vault", raw(address), raw(mints[0])), pda("pool_vault", raw(address), raw(mints[1])),
    key(24), ...mints, ...shape.programs, pda("observation", raw(address)),
  ];
  keys.forEach((value, index) => data.set(raw(value), 8 + 32 * index));
  data[329] = shape.status;
  data.writeBigUInt64LE(1_000_000n, 333);
  [341, 349, 357, 365].forEach((offset, index) => data.writeBigUInt64LE(shape.accrued[index], offset));
  data.writeBigUInt64LE(shape.openTime, 373);
  data[389] = shape.creatorFeeOn;
  data[390] = shape.creatorFeeEnabled ? 1 : 0;
  data.writeBigUInt64LE(shape.accrued[4], 397);
  data.writeBigUInt64LE(shape.accrued[5], 405);
  return new Uint8Array(data);
}

const SHAPE: PoolShape = {
  address: POOL, config: CONFIG, mints: [WSOL, TOKEN_ABOVE], programs: [SPL_TOKEN, SPL_TOKEN], status: 0,
  openTime: BigInt(OPEN_TIME), accrued: [1_000n, 200n, 500n, 100n, 0n, 0n], creatorFeeOn: 0, creatorFeeEnabled: false,
};

function vaultsOf({ address, mints }: PoolShape, amount0: bigint, amount1: bigint): RaydiumCpmmObservedPool["vaults"] {
  const vault = (mint: string): string => pda("pool_vault", raw(address), raw(mint));
  return { token0: { address: vault(mints[0]), amount: amount0 }, token1: { address: vault(mints[1]), amount: amount1 } };
}

/** Reserves of 1e9 and 2e9 once the accrued fees are out. 0.25% trade fee; 0.1% creator fee where it is enabled. */
function observe(change: Partial<PoolShape> = {}): RaydiumCpmmObservedPool {
  const shape = { ...SHAPE, ...change };
  return {
    address: shape.address, owner: CPMM, data: poolBytes(shape), vaults: vaultsOf(shape, 1_000_001_500n, 2_000_000_300n),
    feeConfig: {
      address: shape.config, tradeFeeRate: 2_500n, protocolFeeRate: 120_000n, fundFeeRate: 40_000n, creatorFeeRate: 1_000n,
    },
    blockTime: OPEN_TIME + 60,
  };
}

/** What a caller does before it builds: price the observation. The accrued fees are read at their offsets here. */
function quoteOf(pool: RaydiumCpmmObservedPool, inputMint: string, amount = 1_000_000n, price = quoteRaydiumCpmmExactIn): RaydiumCpmmQuoteResult {
  const at = (offset: number): bigint => Buffer.from(pool.data).readBigUInt64LE(offset);
  return price({
    pool: decodeRaydiumCpmmPool(pool.data), feeConfig: pool.feeConfig, inputMint, amount,
    vaults: { token0: pool.vaults.token0.amount, token1: pool.vaults.token1.amount },
    accruedFees: { protocolFeesToken0: at(341), protocolFeesToken1: at(349), fundFeesToken0: at(357), fundFeesToken1: at(365) },
  });
}

function requestFor(pool = observe(), inputMint = WSOL, amount = 1_000_000n): RaydiumCpmmSwapIxRequest {
  const quote = quoteOf(pool, inputMint, amount);
  assert.ok(quote.ok, "the fixture must have a quote");
  return { pool, quote, trader: TRADER, slippageBps: 50n };
}

function changedQuote(change: Record<string, unknown>, request = requestFor()): RaydiumCpmmSwapIxRequest {
  assert.ok(request.quote.ok);
  return { ...request, quote: { ok: true, quote: { ...request.quote.quote, ...change } as RaydiumCpmmQuote } };
}

/** The request with one pool field changed and the quote left as it was. */
function changedPool(change: Partial<RaydiumCpmmObservedPool>, request = requestFor()): RaydiumCpmmSwapIxRequest {
  return { ...request, pool: { ...request.pool, ...change } };
}

function refuses(request: unknown, code: RaydiumCpmmSwapIxErrorCode, note: string = code): RaydiumCpmmSwapIxError {
  let caught: unknown;
  try {
    buildRaydiumCpmmSwapBaseInput(request as RaydiumCpmmSwapIxRequest);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof RaydiumCpmmSwapIxError, note + ": expected a typed refusal, got " + String(caught));
  assert.equal(caught.name, "RaydiumCpmmSwapIxError");
  assert.equal(caught.code, code, note + ": " + caught.message);
  return caught;
}

const hex = (data: Uint8Array): string => Buffer.from(data).toString("hex");

/** cpmmAccounts of the protected partial planner, from its source text: recon packages may not import frontier. */
function plannerRoles(): { role: string; signer: boolean; writable: boolean }[] {
  const source = readFileSync(join(process.cwd(), "packages/frontier-solana/src/instruction-data.ts"), "utf8");
  const table = /const cpmmAccounts = \[([\s\S]*?)\] as const;/.exec(source);
  assert.ok(table, "cpmmAccounts not found in frontier-solana instruction-data.ts: update this reader");
  return [...table[1].matchAll(/\{ role: "(\w+)", signer: (true|false), writable: (true|false) \}/g)]
    .map(found => ({ role: found[1], signer: found[2] === "true", writable: found[3] === "true" }));
}

// RECORDED, not synthetic: finalized devnet swaps by a wallet unrelated to Bark, read on 2 Jan 2027 from the public
// keyless devnet RPC. Nothing was signed or sent. Each pool, its vaults and its AmmConfig were read in one call before
// the swap, and the vault balances equal the swap's own balances before it. Trailing zero bytes are cut off.
// Each signature keeps only its first and last 8 characters.
const RECORDED_SWAPS = [
  {
    read: { slot: 539888136, blockTime: 1798906689 },
    poolHex:
      "f7ede3f5d7c3de4640ccefb95c1e29767b6e03168559a0b8f829d878b619470933ee8a4a48763c8c3a1d07f8f86d21b724ae39360c7b3676" +
      "8899e28499c977f7105d959f147fa129edd1b1c1ca7c8dee39b413f25be3b42661d9404ce2ffb937dfb295acce5b45d1c8aec663aa3bf784" +
      "2a481c30d3a2cad5cf54056bd1a80d16c4f460d343e953ca2bfae4204156cce092a20f084464f6d816c12a497b3c862c03bb06a6c4484b33" +
      "76d61911ac827455c85916f0e525c5c0df66b794241eb23a6a1d2cda71678419b88f74b0e8c0ca3d9e92720036450a9d397f8d6010e314e2" +
      "0737b2b5f2471fc306ddf6e1d765a193d9cbe146ceeb79ac1cb485ed5f5b37913a8cf5857eff00a906ddf6e1d765a193d9cbe146ceeb79ac" +
      "1cb485ed5f5b37913a8cf5857eff00a9029ea34c027e16912c921cfcf05d81b6e904ea46eaedf7dfadfcf0a588c9fd69ff0009060642cd70" +
      "81e4040000d3243cd50c00000036a7214600000000f902144704000000a5846017000000004e62ed6a00000000e104",
    configHex:
      "daf42168cbcb2b6ffd000000c409000000000000c0d4010000000000409c00000000000080d1f00800000000b898969138dbf303ab03a760" +
      "04d70460aa699920e4319df67b6c58238e6027acb898969138dbf303ab03a76004d70460aa699920e4319df67b6c58238e6027acc409",
    balances: {
      EWP7Tnh13JxVDWtfRTvBDLtye46rDCfE1eHJJJXQKaLR: 723_825_506_960n,
      H1M5bBgsFCZFr33XtJBTMoh1cywPVvdeaXF8soWpG2bJ: 40_981_606_396_667n,
    },
    swap: { slot: 539888168, signature: "qtAs8WSd...HNa6oP3Y", dataHex: "8fbe5adac41e33defdc7e2ad0600000084f7dd1d00000000" },
    accounts: [
      "4urKfQEHidgVpVnMDKisQjpZrxWxk44SekUrPhUqXy8c",
      "CXniRufdq5xL8t8jZAPxsPZDpuudwuJSPWnbcD5Y5Nxq",
      "5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy",
      "64rFocoAnAL5R14Pjo4QhBtuZy395avsTnVnLiLnGmfr",
      "7fbHHm6SwjdHDMCzGtuEyF1BKbvXrukA6B11wMQxCovU",
      "4oEUuDfJWpxtpjH4jJzCWd2XEpXGMigdHGfdvSpoqjwk",
      "H1M5bBgsFCZFr33XtJBTMoh1cywPVvdeaXF8soWpG2bJ",
      "EWP7Tnh13JxVDWtfRTvBDLtye46rDCfE1eHJJJXQKaLR",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "8ztTYTVb7eDZC1T9gYcRS9WahuZgUpNNMDfvUEp3Myg4",
      "DRStb6fqmiX4zssMU1mEJEXRpoKcDDtsXuENAKeJ1wTQ",
      "BE7hg9YWHSN11ZELzx4xCNgWuSWW7w7AvDadAKHMXoe",
    ],
    /** What left the output vault, from the transaction's own balances before and after. */
    paid: 504_868_558n,
  },
] as const;

describe("Raydium CPMM swap_base_input: what is built", () => {
  test("replays recorded devnet swaps: the same accounts and amount, and a minimum equal to what was paid", () => {
    for (const recorded of RECORDED_SWAPS) {
      const data = new Uint8Array(Buffer.from(recorded.poolHex.padEnd(637 * 2, "0"), "hex"));
      const fees = decodeCpmmAmmConfigFees(new Uint8Array(Buffer.from(recorded.configHex.padEnd(236 * 2, "0"), "hex")));
      const { ammConfig, token0Vault, token1Vault } = decodeRaydiumCpmmPool(data);
      const balances: Readonly<Record<string, bigint>> = recorded.balances;
      const pool: RaydiumCpmmObservedPool = {
        address: recorded.accounts[3], owner: CPMM, data, blockTime: recorded.read.blockTime,
        vaults: {
          token0: { address: token0Vault, amount: balances[token0Vault] }, token1: { address: token1Vault, amount: balances[token1Vault] },
        },
        feeConfig: {
          address: ammConfig, tradeFeeRate: fees.tradeFeeRate, protocolFeeRate: fees.protocolFeeRate,
          fundFeeRate: fees.fundFeeRate, creatorFeeRate: fees.creatorFeeRate,
        },
      };
      const sent = Buffer.from(recorded.swap.dataHex, "hex");
      const quote = quoteOf(pool, recorded.accounts[10], sent.readBigUInt64LE(8));
      const swap = buildRaydiumCpmmSwapBaseInput({ pool, quote, trader: recorded.accounts[0], slippageBps: 0n });
      assert.deepEqual(swap.instruction.accounts.map(account => account.pubkey), recorded.accounts);
      // The discriminator and amount_in. The wallet chose its own slippage, so only its minimum differs.
      assert.equal(hex(swap.instruction.data.subarray(0, 16)), hex(sent.subarray(0, 16)));
      assert.equal(swap.minimumAmountOut, recorded.paid);
      assert.ok(sent.readBigUInt64LE(16) <= recorded.paid && recorded.read.slot < recorded.swap.slot);
    }
  });

  test("names the same 13 accounts, in order and with the same flags, as the protected planner", () => {
    const planned = plannerRoles();
    assert.equal(planned.length, 13);
    assert.deepEqual(RAYDIUM_CPMM_SWAP_ACCOUNT_ROLES.map(row => ({ ...row })), planned);
  });

  // 1,000,000 in at 0.25%: the fee is 2,500, so 997,500 reach the curve.
  //   token 0 in: floor(997,500 x 2e9 / (1e9 + 997,500)) = 1,993,011, less 50 bps = floor(1,983,045.945) = 1,983,045
  //   token 1 in: floor(997,500 x 1e9 / (2e9 + 997,500)) = 498,501, less 50 bps = floor(496,008.495) = 496,008
  const ZERO_IN = { minimum: 1_983_045n, data: "8fbe5adac41e33de40420f000000000045421e0000000000" };
  const ONE_IN = { minimum: 496_008n, data: "8fbe5adac41e33de40420f00000000008891070000000000" };
  const cases = [
    { name: "buy, wrapped SOL is token 0", mints: [WSOL, TOKEN_ABOVE], input: 0, expected: ZERO_IN },
    { name: "sell, wrapped SOL is token 0", mints: [WSOL, TOKEN_ABOVE], input: 1, expected: ONE_IN },
    { name: "buy, wrapped SOL is token 1", mints: [TOKEN_BELOW, WSOL], input: 1, expected: ONE_IN },
    { name: "sell, wrapped SOL is token 1", mints: [TOKEN_BELOW, WSOL], input: 0, expected: ZERO_IN },
  ] as const;
  for (const { name, mints, input, expected } of cases) {
    test(name + ": exact bytes, and ordered accounts with the right vaults", () => {
      const inputMint = mints[input], outputMint = mints[1 - input];
      const swap = buildRaydiumCpmmSwapBaseInput(requestFor(observe({ mints }), inputMint));
      assert.deepEqual(Object.keys(swap.instruction).sort(), ["accounts", "data", "programId"]);
      assert.equal(swap.instruction.programId, CPMM);
      assert.equal(hex(swap.instruction.data), expected.data);
      assert.equal(swap.minimumAmountOut, expected.minimum);
      const plain = (pubkey: string) => ({ pubkey, isSigner: false, isWritable: false });
      const writable = (pubkey: string) => ({ pubkey, isSigner: false, isWritable: true });
      // Every account is the trader's, the pool's or a program's: none is left over for a Bark fee.
      assert.deepEqual(swap.instruction.accounts, [
        { pubkey: TRADER, isSigner: true, isWritable: false },
        plain(pda("vault_and_lp_mint_auth_seed")),
        plain(CONFIG),
        writable(POOL),
        writable(associated(TRADER, inputMint)),
        writable(associated(TRADER, outputMint)),
        writable(pda("pool_vault", raw(POOL), raw(inputMint))),
        writable(pda("pool_vault", raw(POOL), raw(outputMint))),
        plain(SPL_TOKEN),
        plain(SPL_TOKEN),
        plain(inputMint),
        plain(outputMint),
        writable(pda("observation", raw(POOL))),
      ]);
    });
  }

  test("the minimum out is the exact floor at every slippage, and a later build leaves an earlier one alone", () => {
    for (const amount of [1_000n, 999_983n, 77_777_777n]) {
      const request = requestFor(observe(), TOKEN_ABOVE, amount);
      assert.ok(request.quote.ok);
      const out = request.quote.quote.amountOut;
      const exact = buildRaydiumCpmmSwapBaseInput({ ...request, slippageBps: 0n });
      assert.equal(exact.minimumAmountOut, out, "no slippage keeps the whole quoted output");
      const before = hex(exact.instruction.data);
      for (const slippageBps of [1n, 33n, 100n, 2_500n, 9_900n]) {
        const swap = buildRaydiumCpmmSwapBaseInput({ ...request, slippageBps });
        const left = out * (10_000n - slippageBps) - swap.minimumAmountOut * 10_000n;
        assert.ok(left >= 0n && left < 10_000n, "floor at " + slippageBps + " bps of " + out);
        const encoded = Buffer.from(swap.instruction.data);
        assert.deepEqual([encoded.length, encoded.readBigUInt64LE(8), encoded.readBigUInt64LE(16)], [24, amount, swap.minimumAmountOut]);
      }
      assert.equal(hex(exact.instruction.data), before);
    }
  });

  test("a creator fee on the input or on the output side builds too", () => {
    for (const creatorFeeOn of [0, 1, 2]) {
      const pool = observe({ creatorFeeOn, creatorFeeEnabled: true, accrued: [1_000n, 200n, 400n, 100n, 100n, 0n] });
      const request = requestFor(pool);
      assert.ok(request.quote.ok && request.quote.quote.creatorFee > 0n);
      const swap = buildRaydiumCpmmSwapBaseInput({ ...request, slippageBps: 0n });
      assert.equal(swap.minimumAmountOut, request.quote.quote.amountOut);
    }
  });
});

describe("Raydium CPMM swap_base_input: what is refused", () => {
  test("slippage above 10,000 bps, and a minimum out of 0", () => {
    const request = requestFor();
    for (const slippageBps of [10_001n, -1n, U64_MAX, 50, "50", null, undefined]) {
      refuses({ ...request, slippageBps }, "invalid-slippage", String(slippageBps));
    }
    // 10,000 bps is inside the cap, but accepts nothing back.
    refuses({ ...request, slippageBps: 10_000n }, "zero-minimum-out");
    // 4 units of token 1 buy one unit of token 0. Any slippage on a single unit rounds it down to nothing.
    const dust = requestFor(observe(), TOKEN_ABOVE, 4n);
    assert.ok(dust.quote.ok && dust.quote.quote.amountOut === 1n);
    assert.equal(buildRaydiumCpmmSwapBaseInput({ ...dust, slippageBps: 0n }).minimumAmountOut, 1n);
    refuses({ ...dust, slippageBps: 1n }, "zero-minimum-out");
  });

  test("a quote for another pool, even one with the same mints and AmmConfig", () => {
    const pool = observe();
    const shape = { ...SHAPE, address: key(31) };
    const twin = { ...observe(shape), vaults: vaultsOf(shape, 1_000_001_500n, 1_000_000_300n) };
    const otherMints = observe({ address: key(32), mints: [WSOL, key(10)] });
    const otherConfig = observe({ address: key(33), config: key(34) });
    for (const [name, other] of Object.entries({ twin, otherMints, otherConfig })) {
      const { quote } = requestFor(other);
      buildRaydiumCpmmSwapBaseInput({ ...requestFor(other), quote });
      refuses({ ...requestFor(pool), quote }, "quote-mismatch", name);
    }
  });

  test("a quote the pool has moved away from", () => {
    const request = requestFor();
    refuses(changedPool({ vaults: vaultsOf(SHAPE, 1_000_001_501n, 2_000_000_300n) }, request), "quote-mismatch");
    refuses(changedPool({ vaults: vaultsOf(SHAPE, 1_000_001_500n, 2_000_000_299n) }, request), "quote-mismatch");
    // One more unit in any of the six accrued fees changes a reserve.
    for (let index = 0; index < 6; index += 1) {
      const accrued = SHAPE.accrued.map((fee, at) => at === index ? fee + 1n : fee) as unknown as PoolShape["accrued"];
      refuses(changedPool({ data: observe({ accrued }).data }, request), "quote-mismatch", "accrued fee " + index);
    }
    refuses(changedPool({ feeConfig: { ...request.pool.feeConfig!, tradeFeeRate: 2_501n } }, request), "quote-mismatch");
  });

  test("a quote with any changed, missing or added field", () => {
    const request = requestFor();
    assert.ok(request.quote.ok);
    const { quote } = request.quote;
    for (const [field, value] of Object.entries(quote)) {
      const other = typeof value === "bigint" ? value + 1n : typeof value === "boolean" ? !value : typeof value === "number" ? 25 : "other";
      refuses(changedQuote({ [field]: other }), "quote-mismatch", field);
      const { [field as keyof RaydiumCpmmQuote]: _removed, ...rest } = quote;
      const code = field === "amountIn" || field === "amountOut" ? "invalid-amount" : "quote-mismatch";
      refuses({ ...request, quote: { ok: true, quote: rest } }, code, "without " + field);
    }
    refuses(changedQuote({ barkFeeAccount: key(40) }), "quote-mismatch", "added field");
  });

  test("an exact-out quote, and a quote that was itself refused", () => {
    const pool = observe();
    const exactOut = quoteOf(pool, WSOL, 1_000_000n, quoteRaydiumCpmmExactOut);
    assert.ok(exactOut.ok);
    refuses({ ...requestFor(pool), quote: exactOut }, "quote-mismatch");
    const failed = quoteOf(pool, WSOL, 0n);
    assert.equal(failed.ok, false);
    refuses({ ...requestFor(pool), quote: failed }, "no-quote");
    refuses({ ...requestFor(pool), quote: { ok: true, quote: null } }, "no-quote");
    refuses({ ...requestFor(pool), quote: { ...requestFor(pool).quote, ok: "true" } }, "no-quote");
  });

  test("an amount above u64, an amount of 0, and one that is no bigint", () => {
    for (const field of ["amountIn", "amountOut"]) {
      for (const value of [U64_MAX + 1n, 0n, -1n, 1_000_000, "1000000", null]) {
        refuses(changedQuote({ [field]: value }), "invalid-amount", field + " " + String(value));
      }
    }
    // The largest u64 is a valid amount, but no vault could hold it.
    refuses(changedQuote({ amountIn: U64_MAX }), "quote-mismatch");
  });

  test("a pool with swaps disabled, whatever else its status says", () => {
    for (const status of [4, 5, 6, 7]) refuses(changedPool({ data: observe({ status }).data }), "swap-disabled", "status " + status);
    for (const status of [8, 12, 128, 255]) refuses(changedPool({ data: observe({ status }).data }), "unknown-pool-status", "status " + status);
    // Bits 0 and 1 stop deposits and withdrawals only.
    for (const status of [1, 2, 3]) {
      const swap = buildRaydiumCpmmSwapBaseInput(requestFor(observe({ status })));
      assert.equal(swap.minimumAmountOut, 1_983_045n, "status " + status);
    }
  });

  test("a pool that is not open yet, and a time that cannot tell", () => {
    refuses(changedPool({ blockTime: OPEN_TIME - 1 }), "not-open");
    assert.equal(buildRaydiumCpmmSwapBaseInput(changedPool({ blockTime: OPEN_TIME })).minimumAmountOut, 1_983_045n, "open from open_time on");
    refuses(requestFor(observe({ openTime: U64_MAX })), "not-open");
    // The same instant in milliseconds would make every pool look open.
    for (const blockTime of [(OPEN_TIME - 1) * 1_000, 0, -1, OPEN_TIME + 0.5, NaN, Infinity, null, undefined, BigInt(OPEN_TIME)]) {
      refuses(changedPool({ blockTime: blockTime as number }), "invalid-block-time", String(blockTime));
    }
  });

  test("the mainnet program id, and every program but devnet CPMM", () => {
    assert.notEqual(RAYDIUM_CPMM_PROGRAM_ID, CPMM);
    const launchLab = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
    for (const owner of [RAYDIUM_CPMM_PROGRAM_ID, launchLab, SPL_TOKEN, " " + CPMM, "", null, undefined]) {
      refuses(changedPool({ owner: owner as string }), "wrong-program", String(owner));
    }
    // A mainnet pool labelled with the devnet program: its vaults are PDAs of the mainnet one.
    const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/raydium-cpmm-pool.json"), "utf8")) as
      { meta: { address: string; program: string }; dataBase64: string };
    assert.equal(fixture.meta.program, RAYDIUM_CPMM_PROGRAM_ID);
    refuses(changedPool({ address: fixture.meta.address, data: Buffer.from(fixture.dataBase64, "base64") }), "pool-mismatch");
  });

  test("pool bytes that do not belong to the pool address", () => {
    refuses(changedPool({ address: key(31) }), "pool-mismatch");
    // Each stored vault, the observation account and each mint, replaced one at a time.
    for (const offset of [72, 104, 168, 200, 296]) {
      const { data } = observe();
      data.set(raw(key(50)), offset);
      refuses(changedPool({ data }), "pool-mismatch", "offset " + offset);
    }
    for (const data of [observe().data.subarray(0, 636), new Uint8Array(637), new Uint8Array(0), "f7ede3f5", null]) {
      refuses(changedPool({ data: data as Uint8Array }), "invalid-pool");
    }
  });

  test("vault balances that were swapped, or read from another account", () => {
    // Priced on swapped vaults, the same buy looks like 498,502 out and not 1,993,011. Its minimum would protect nothing.
    const { token0, token1 } = observe().vaults;
    const swapped = { ...observe(), vaults: { token0: token1, token1: token0 } };
    const fair = quoteOf(observe(), WSOL), low = quoteOf(swapped, WSOL);
    assert.ok(fair.ok && low.ok);
    assert.deepEqual([fair.quote.amountOut, low.quote.amountOut], [1_993_011n, 498_502n]);
    refuses({ ...requestFor(), pool: swapped, quote: low }, "vault-mismatch");
    const foreign = observe({ address: key(31) }).vaults;
    for (const vaults of [{ token0: foreign.token0, token1 }, { token0, token1: foreign.token1 }]) {
      refuses(changedPool({ vaults }), "vault-mismatch");
    }
  });

  test("a Token-2022 mint on either side, because the quote leaves out its transfer fee", () => {
    for (const programs of [[TOKEN_2022, SPL_TOKEN], [SPL_TOKEN, TOKEN_2022], [key(51), SPL_TOKEN]] as const) {
      refuses(requestFor(observe({ programs })), "unqualified-token-program");
    }
  });

  test("a trader that is no address, or an account with another role, and never repeats the value", () => {
    for (const trader of ["not-an-address", "", "abc", TRADER + "0", null, undefined, { toString: () => TRADER }]) {
      const error = refuses({ ...requestFor(), trader }, typeof trader === "object" && trader !== null ? "invalid-request" : "invalid-address");
      assert.equal(error.message.includes("not-an-address"), false);
    }
    refuses(changedPool({ address: "not-an-address" }), "invalid-address");
    for (const trader of [POOL, WSOL, TOKEN_ABOVE, CONFIG, SPL_TOKEN]) refuses({ ...requestFor(), trader }, "duplicate-account", trader);
  });

  test("a missing part of the observation is refused, never filled in", () => {
    refuses(changedPool({ feeConfig: null }), "quote-mismatch");
    refuses(changedPool({ vaults: undefined }), "invalid-request");
    const { token0, token1 } = observe().vaults;
    for (const vaults of [{ token0 }, { token1 }, { token0, token1: null }, { token0: 1_000_001_500n, token1: 2_000_000_300n }]) {
      refuses(changedPool({ vaults: vaults as unknown as RaydiumCpmmObservedPool["vaults"] }), "invalid-request");
    }
    for (const amount of [undefined, null, 2_000_000_300, -1n, U64_MAX + 1n]) {
      refuses(changedPool({ vaults: { token0, token1: { ...token1, amount: amount as bigint } } }), "quote-mismatch", "balance " + String(amount));
    }
    for (const request of [undefined, null, "swap", {}, { ...requestFor(), pool: null }, { ...requestFor(), quote: undefined }]) {
      refuses(request, "invalid-request");
    }
  });
});

describe("Raydium CPMM swap_base_input: hostile callers", () => {
  const expected = buildRaydiumCpmmSwapBaseInput(requestFor());

  test("each field is read once, so no getter can change its answer after the checks ran", () => {
    let reads = 0;
    const turning = (object: object, field: string, later: unknown): void => {
      const first = Reflect.get(object, field) as unknown;
      let count = 0;
      Object.defineProperty(object, field, { enumerable: true, get: () => { reads += 1; count += 1; return count === 1 ? first : later; } });
    };
    const request = requestFor();
    assert.ok(request.quote.ok);
    turning(request.quote.quote, "amountIn", U64_MAX);
    turning(request.quote.quote, "amountOut", 1n);
    turning(request.pool, "owner", RAYDIUM_CPMM_PROGRAM_ID);
    turning(request.pool, "data", new Uint8Array(637));
    turning(request.pool.vaults.token0, "amount", 1n);
    turning(request, "slippageBps", 10_001n);
    turning(request, "trader", key(60));
    assert.deepEqual(buildRaydiumCpmmSwapBaseInput(request), expected);
    assert.equal(reads, 7);
  });

  test("a throwing getter, a proxy, a function or detached bytes give a typed refusal", () => {
    const throwing = Object.defineProperty(requestFor(), "trader", { enumerable: true, get: () => { throw new Error("no"); } });
    refuses(throwing, "invalid-request");
    refuses(new Proxy(requestFor(), {}), "invalid-request");
    refuses({ ...requestFor(), trader: () => TRADER }, "invalid-request");
    const { data } = observe();
    structuredClone(data.buffer, { transfer: [data.buffer] });
    refuses(changedPool({ data }), "invalid-request");
  });

  test("bytes inside a larger buffer, or of a subclass with its own length, read as the account", () => {
    const { data } = observe();
    const larger = Buffer.alloc(1_000, 0xff);
    larger.set(data, 200);
    assert.deepEqual(buildRaydiumCpmmSwapBaseInput(changedPool({ data: larger.subarray(200, 837) })), expected);
    class Lying extends Uint8Array {
      override get length(): number { return 1; }
    }
    assert.deepEqual(buildRaydiumCpmmSwapBaseInput(changedPool({ data: new Lying(data) })), expected);
  });
});
