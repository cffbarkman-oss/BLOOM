import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import fc from "fast-check";
import { findAssociatedTokenAddress, findProgramAddress, NATIVE_SOL_MINT, PublicKey } from "@bark/solana";
import { bindQuote, checkBoundQuote, LAUNCHLAB_BOUND_QUOTE_SCHEMA } from "../src/launchlab-bound-quote.js";
import type {
  LaunchLabBindErrorCode,
  LaunchLabBindRequest,
  LaunchLabBindResult,
  LaunchLabBoundMarket,
  LaunchLabBoundQuote,
  LaunchLabBoundQuoteCheck,
  LaunchLabCheckErrorCode,
  LaunchLabCheckResult,
  LaunchLabNetworkCost,
} from "../src/launchlab-bound-quote.js";
import { quoteLaunchLabBuyExactIn, quoteLaunchLabSellExactIn } from "../src/launchlab-quote.js";
import type { LaunchLabCurvePool, LaunchLabFeeRates, LaunchLabQuote, LaunchLabQuoteResult } from "../src/launchlab-quote.js";
import {
  buildLaunchLabBuyExactIn,
  buildLaunchLabSellExactIn,
  isConfirmedLaunchLabTrade,
  LAUNCHLAB_DEVNET_PROGRAM_ID,
  LAUNCHLAB_TRADE_SEEDS,
} from "../src/launchlab-trade-ix.js";
import { decodeRaydiumLaunchPool, RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input.
// - SYNTHETIC: the hand-made pool from launchlab-quote.test.ts, made-up network costs, and addresses of repeated bytes.
//   Nobody holds these addresses. Every expected number is worked out by hand in a comment.
// - RECORDED: the three finalized devnet LaunchLab trades in packages/frontier-solana, read here and never fetched.

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const address = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The LaunchLab pool address of two mints, derived from the cited seeds for the fixtures below. */
function poolOf(baseMint: string, quoteMint: string): string {
  const seeds = [LAUNCHLAB_TRADE_SEEDS.pool_state.prefix, new PublicKey(baseMint).toBytes(), new PublicKey(quoteMint).toBytes()];
  return findProgramAddress(seeds, new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID)).address.toBase58();
}

const BASE_MINT = address(11);
const RECIPIENT = address(21);
const BLOCKHASH = address(31);
const MARKET: LaunchLabBoundMarket = {
  programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
  pool: poolOf(BASE_MINT, NATIVE_SOL_MINT),
  baseMint: BASE_MINT,
  quoteMint: NATIVE_SOL_MINT,
};

// 0.25% protocol, 1% platform and 0.5% creator: 1.75% in all, the rates of the first recorded platform.
const RATES: LaunchLabFeeRates = { protocolFeeRate: 2_500n, platformFeeRate: 10_000n, creatorFeeRate: 5_000n };

// Virtual reserves of 1,000,000 base and 1,000 quote; the curve sells 800,000 base.
function curvePool(overrides: Partial<LaunchLabCurvePool> = {}): LaunchLabCurvePool {
  return {
    status: 0,
    virtualBase: 1_000_000n,
    virtualQuote: 1_000n,
    realBase: 0n,
    realQuote: 0n,
    totalBaseSell: 800_000n,
    totalQuoteFundRaising: 4_000n,
    ...overrides,
  };
}

function quoted(result: LaunchLabQuoteResult): LaunchLabQuote {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.quote;
}

// Buy 1,000 lamports on the new pool: 495,459 base out, venue fees of 18 (protocol 3, platform 10, creator 5).
const BUY = quoted(quoteLaunchLabBuyExactIn({ pool: curvePool(), curveType: 0, feeRates: RATES, amountIn: 1_000n }));
// Sell 100,000 base after that buy: 327 lamports of curve proceeds, 6 of venue fees off them, 321 out.
const SELL = quoted(quoteLaunchLabSellExactIn({
  pool: curvePool({ realBase: 495_459n, realQuote: 982n }),
  curveType: 0,
  feeRates: RATES,
  amountIn: 100_000n,
}));

// Made-up costs: one signature at 5,000 lamports, a priority fee, and rent for one token account.
const NETWORK: LaunchLabNetworkCost = { networkFeeLamports: 5_000n, priorityFeeLamports: 1_000n, rentLamports: 2_000_000n };

function request(overrides: Partial<LaunchLabBindRequest> = {}): LaunchLabBindRequest {
  return {
    quote: BUY,
    market: MARKET,
    slippageBps: 50n,
    recipient: RECIPIENT,
    blockhash: BLOCKHASH,
    lastValidBlockHeight: 1_000n,
    networkCost: NETWORK,
    ...overrides,
  };
}

/** The request with one field set to any value, as a JavaScript caller could pass it. */
function withRaw(field: keyof LaunchLabBindRequest, value: unknown): LaunchLabBindRequest {
  return { ...request(), [field]: value } as unknown as LaunchLabBindRequest;
}

/** A quote with some fields replaced: a quote edited or built by hand. */
function quoteWith(changes: Record<string, unknown>, base: LaunchLabQuote = BUY): LaunchLabQuote {
  return { ...base, ...changes } as unknown as LaunchLabQuote;
}

function bound(result: LaunchLabBindResult): LaunchLabBoundQuote {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.bound;
}

function refused(result: LaunchLabBindResult, code: LaunchLabBindErrorCode): void {
  assert.equal(result.ok, false, "expected the refusal " + code);
  if (!result.ok) {
    assert.equal(result.error.code, code, result.error.message);
    assert.ok(result.error.message.length > 0);
  }
}

function context(quote: LaunchLabBoundQuote, overrides: Partial<LaunchLabBoundQuoteCheck> = {}): LaunchLabBoundQuoteCheck {
  return { blockHeight: quote.lastValidBlockHeight - 1n, consumedDigests: [], consentedDigest: quote.digest, ...overrides };
}

function checkRefused(result: LaunchLabCheckResult, code: LaunchLabCheckErrorCode): string {
  assert.equal(result.ok, false, "expected the refusal " + code);
  if (result.ok) return "";
  assert.equal(result.error.code, code, result.error.message);
  assert.ok(result.error.message.length > 0);
  return result.error.message;
}

/** Paths to every leaf (bigint, number or string) of a plain object tree. */
function leafPaths(value: object, prefix: string[] = []): string[][] {
  return Object.entries(value).flatMap(([key, inner]) =>
    inner !== null && typeof inner === "object" ? leafPaths(inner, [...prefix, key]) : [[...prefix, key]]);
}

function leafAt(root: object, path: string[]): unknown {
  return path.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root);
}

/** A plain, unfrozen copy of `root`, with the leaf at `path` replaced by `value`. */
function replaced(root: object, path: string[], value: unknown): Record<string, unknown> {
  const [key, ...rest] = path;
  const copy: Record<string, unknown> = { ...root };
  copy[key] = rest.length === 0 ? value : replaced(copy[key] as object, rest, value);
  return copy;
}

/** A different value of the same type. An address becomes another valid address, so only the binding can catch it. */
function otherValue(value: unknown): unknown {
  if (typeof value === "bigint") return value + 1n;
  if (typeof value === "number") return value + 1;
  if (typeof value === "string") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ? address(99) : value + "-x";
  throw new Error("unexpected leaf type " + typeof value);
}

/** The repository's own canonical JSON (packages/quote), loaded from its build, as the oracle for the digest. */
async function quoteCanonicalJson(): Promise<(value: unknown) => string> {
  const hash = await import(new URL("../../../quote/dist/src/hash.js", import.meta.url).href) as {
    canonicalJson: (value: unknown) => string;
  };
  return hash.canonicalJson;
}

// The recorded devnet trades: TradeEvent, config and pool bytes, instruction data and named accounts.
interface RecordedTrade {
  action: "buy_exact_in" | "sell_exact_in";
  amountIn: string;
  minimumAmountOut: string;
  tradeEventHex: string;
  instruction: { dataBase64: string };
  accounts: { kind: string; dataHex: string }[];
  instructionAccounts: { position: number; address: string }[];
}

const recorded = JSON.parse(readFileSync(
  join(process.cwd(), "packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json"),
  "utf8",
)) as { recorded: boolean; synthetic: boolean; cluster: string; programId: string; transactions: RecordedTrade[] };

function accountBytes(trade: RecordedTrade, kind: string): Buffer {
  const found = trade.accounts.filter(account => account.kind === kind);
  assert.equal(found.length, 1, "one recorded " + kind + " account");
  return Buffer.from(found[0].dataHex, "hex");
}

function addressAt(trade: RecordedTrade, position: number): string {
  const found = trade.instructionAccounts.filter(row => row.position === position);
  assert.equal(found.length, 1, "one recorded address at position " + position);
  return found[0].address;
}

/** The recorded trade quoted again from its TradeEvent's before state, as launchlab-quote.test.ts replays it. */
function replayQuote(trade: RecordedTrade): LaunchLabQuote {
  const event = Buffer.from(trade.tradeEventHex, "hex");
  assert.equal(event.length, 147);
  const u64 = (index: number): bigint => event.readBigUInt64LE(40 + 8 * index);
  const global = accountBytes(trade, "global_config");
  const platform = accountBytes(trade, "platform_config");
  const request = {
    pool: {
      status: 0,
      virtualBase: u64(1),
      virtualQuote: u64(2),
      realBase: u64(3),
      realQuote: u64(4),
      totalBaseSell: u64(0),
      totalQuoteFundRaising: accountBytes(trade, "pool_state").readBigUInt64LE(69),
    },
    curveType: global[16] as number,
    feeRates: {
      protocolFeeRate: global.readBigUInt64LE(27),
      platformFeeRate: platform.readBigUInt64LE(104),
      creatorFeeRate: platform.readBigUInt64LE(720),
    },
    amountIn: u64(7),
  };
  assert.equal(event[144], trade.action === "buy_exact_in" ? 0 : 1, "TradeEvent direction");
  return quoted(trade.action === "buy_exact_in" ? quoteLaunchLabBuyExactIn(request) : quoteLaunchLabSellExactIn(request));
}

describe("Raydium LaunchLab quote bound for consent (devnet)", () => {
  test("binds a buy: amounts, minimum out, asset, recipient, expiry, every charge and the debit", () => {
    const { digest, ...fields } = bound(bindQuote(request()));
    assert.deepEqual(fields, {
      schema: LAUNCHLAB_BOUND_QUOTE_SCHEMA,
      kind: "buy-exact-in",
      market: MARKET,
      recipient: RECIPIENT,
      amountIn: 1_000n,
      quotedAmountOut: 495_459n,
      slippageBps: 50n,
      // floor(495,459 x 9,950 / 10,000) = floor(492,981.705).
      minimumAmountOut: 492_981n,
      blockhash: BLOCKHASH,
      lastValidBlockHeight: 1_000n,
      charges: {
        bark: { bps: 0, amount: 0n },
        venue: { total: 18n, protocol: 3n, platform: 10n, creator: 5n },
        network: { networkFeeLamports: 5_000n, priorityFeeLamports: 1_000n, rentLamports: 2_000_000n, totalLamports: 2_006_000n },
      },
      // 1,000 lamports in plus 2,006,000 of network cost. The 18 lamports of venue fees are inside the 1,000.
      totalPotentialDebit: { lamports: 2_007_000n, baseUnits: 0n },
      token2022TransferFee: "not-applied",
    });
    assert.match(digest, SHA256_HEX);
  });

  test("binds a sell: proceeds after venue fees, base debited in base units, network cost in lamports", () => {
    const lean = { networkFeeLamports: 5_000n, priorityFeeLamports: 0n, rentLamports: 0n };
    const sell = bound(bindQuote(request({ quote: SELL, slippageBps: 100n, networkCost: lean })));
    assert.equal(sell.kind, "sell-exact-in");
    assert.equal(sell.amountIn, 100_000n);
    assert.equal(sell.quotedAmountOut, 321n);
    // floor(321 x 9,900 / 10,000) = floor(317.79).
    assert.equal(sell.minimumAmountOut, 317n);
    assert.deepEqual(sell.charges.venue, { total: 6n, protocol: 2n, platform: 3n, creator: 1n });
    assert.deepEqual(sell.charges.network, { ...lean, totalLamports: 5_000n });
    // The 6 lamports of venue fees came off the 327 of proceeds, so only the network cost leaves in lamports.
    assert.deepEqual(sell.totalPotentialDebit, { lamports: 5_000n, baseUnits: 100_000n });
  });

  test("rounds the minimum out down, exactly, at the boundaries", () => {
    // [quoted amount out, slippage bps, floor(out x (10,000 - slippage) / 10,000)]
    const cases: [bigint, bigint, bigint][] = [
      [1n, 0n, 1n],
      [10_000n, 1n, 9_999n],
      [9_999n, 1n, 9_998n],
      [2n, 5_000n, 1n],
      [3n, 5_000n, 1n],
      [10_000n, 9_999n, 1n],
      [U64_MAX, 0n, U64_MAX],
      // floor((2^64 - 1) x 9,999 / 10,000), worked out as 18,446,744,073,709,551,615 - 1,844,674,407,370,956.
      [U64_MAX, 1n, 18_444_899_399_302_180_659n],
    ];
    for (const [amountOut, slippageBps, minimum] of cases) {
      assert.equal(bound(bindQuote(request({ quote: quoteWith({ amountOut }), slippageBps }))).minimumAmountOut, minimum,
        "out " + String(amountOut) + " at " + String(slippageBps) + " bps");
    }
    // Each of these rounds down to 0 and would leave the trade with no slippage bound.
    for (const [amountOut, slippageBps] of [[1n, 1n], [9_999n, 9_999n], [1n, 10_000n], [U64_MAX, 10_000n]]) {
      refused(bindQuote(request({ quote: quoteWith({ amountOut }), slippageBps })), "zero-minimum-out");
    }
  });

  test("the minimum out equals floor(out x (10,000 - slippage) / 10,000) for any u64 output", () => {
    const outputs = fc.oneof(fc.bigInt({ min: 1n, max: 30_000n }), fc.bigInt({ min: 1n, max: U64_MAX }));
    fc.assert(fc.property(outputs, fc.bigInt({ min: 0n, max: 10_000n }), (amountOut, slippageBps) => {
      const result = bindQuote(request({ quote: quoteWith({ amountOut }), slippageBps }));
      // Written another way: the output less the slippage share rounded up.
      const expected = amountOut - (amountOut * slippageBps + 9_999n) / 10_000n;
      if (expected === 0n) {
        refused(result, "zero-minimum-out");
        return;
      }
      const minimum = bound(result).minimumAmountOut;
      assert.equal(minimum, expected);
      // So it is the floor: minimum x 10,000 <= out x (10,000 - slippage) < (minimum + 1) x 10,000.
      assert.ok(minimum * 10_000n <= amountOut * (10_000n - slippageBps));
      assert.ok((minimum + 1n) * 10_000n > amountOut * (10_000n - slippageBps));
    }), { seed: 20261218, numRuns: 300, examples: [[1n, 0n], [1n, 1n], [U64_MAX, 10_000n], [10_000n, 9_999n]] });
  });

  test("refuses slippage outside 0 to 10,000, and a minimum of 0", () => {
    refused(bindQuote(request({ slippageBps: -1n })), "invalid-slippage");
    refused(bindQuote(request({ slippageBps: 10_001n })), "invalid-slippage");
    refused(bindQuote(withRaw("slippageBps", 50)), "invalid-slippage");
    refused(bindQuote(withRaw("slippageBps", undefined)), "invalid-slippage");
    // 10,000 bps is inside the range, but it leaves a minimum of 0.
    refused(bindQuote(request({ slippageBps: 10_000n })), "zero-minimum-out");
    assert.equal(bound(bindQuote(request({ slippageBps: 0n }))).minimumAmountOut, 495_459n);
    // floor(495,459 x 1 / 10,000) = 49.
    assert.equal(bound(bindQuote(request({ slippageBps: 9_999n }))).minimumAmountOut, 49n);
  });

  test("keeps the Bark charge at 0 bps and 0 lamports, and refuses a quote that says otherwise", () => {
    assert.deepEqual(bound(bindQuote(request())).charges.bark, { bps: 0, amount: 0n });
    assert.deepEqual(bound(bindQuote(request({ quote: SELL }))).charges.bark, { bps: 0, amount: 0n });
    for (const barkFeeBps of [25, 1, 0n, "0", undefined, null, Number.NaN]) {
      refused(bindQuote(request({ quote: quoteWith({ barkFeeBps }) })), "bark-fee-not-zero");
    }
  });

  test("copies the venue split from the quote, and refuses a split that is missing or does not add up", () => {
    const venue = bound(bindQuote(request())).charges.venue;
    assert.deepEqual(venue, BUY.fees);
    assert.notEqual(venue, BUY.fees, "a copy, so the caller's quote stays its own");
    refused(bindQuote(request({ quote: quoteWith({ fees: undefined }) })), "missing-charge");
    refused(bindQuote(request({ quote: quoteWith({ fees: null }) })), "missing-charge");
    for (const name of ["total", "protocol", "platform", "creator"]) {
      const fees: Record<string, unknown> = { ...BUY.fees };
      delete fees[name];
      refused(bindQuote(request({ quote: quoteWith({ fees }) })), "missing-charge");
      refused(bindQuote(request({ quote: quoteWith({ fees: { ...BUY.fees, [name]: null } }) })), "missing-charge");
      refused(bindQuote(request({ quote: quoteWith({ fees: { ...BUY.fees, [name]: -1n } }) })), "invalid-charge");
      refused(bindQuote(request({ quote: quoteWith({ fees: { ...BUY.fees, [name]: 3 } }) })), "invalid-charge");
    }
    // Parts that no longer add up to the total of 18.
    refused(bindQuote(request({ quote: quoteWith({ fees: { ...BUY.fees, protocol: 4n } }) })), "invalid-charge");
  });

  test("refuses a missing network cost and never prices it at 0", () => {
    refused(bindQuote(request({ networkCost: null })), "missing-charge");
    refused(bindQuote(withRaw("networkCost", undefined)), "missing-charge");
    const withoutCost: Partial<LaunchLabBindRequest> = { ...request() };
    delete withoutCost.networkCost;
    refused(bindQuote(withoutCost as LaunchLabBindRequest), "missing-charge");
    refused(bindQuote(withRaw("networkCost", 5_000n)), "invalid-charge");
    for (const name of ["networkFeeLamports", "priorityFeeLamports", "rentLamports"]) {
      const cost: Record<string, unknown> = { ...NETWORK };
      delete cost[name];
      refused(bindQuote(withRaw("networkCost", cost)), "missing-charge");
      refused(bindQuote(withRaw("networkCost", { ...NETWORK, [name]: null })), "missing-charge");
      refused(bindQuote(withRaw("networkCost", { ...NETWORK, [name]: -1n })), "invalid-charge");
      refused(bindQuote(withRaw("networkCost", { ...NETWORK, [name]: 5_000 })), "invalid-charge");
      refused(bindQuote(withRaw("networkCost", { ...NETWORK, [name]: U64_MAX + 1n })), "invalid-charge");
    }
    // Every transaction pays a signature fee, so a 0 there is a value nobody read, not a free trade.
    refused(bindQuote(request({ networkCost: { ...NETWORK, networkFeeLamports: 0n } })), "missing-charge");
    // No priority fee and no new account are real zeros, and they bind.
    const leanCost = { networkFeeLamports: 5_000n, priorityFeeLamports: 0n, rentLamports: 0n };
    const lean = bound(bindQuote(request({ networkCost: leanCost })));
    assert.equal(lean.charges.network.totalLamports, 5_000n);
    assert.equal(lean.totalPotentialDebit.lamports, 6_000n);
  });

  test("refuses a lamport debit that no u64 balance could pay", () => {
    refused(bindQuote(request({ networkCost: { networkFeeLamports: U64_MAX, priorityFeeLamports: 1n, rentLamports: 0n } })),
      "invalid-charge");
    // The buy's 1,000 lamports in push this network cost over u64. The sell debits its amount in base units instead.
    const high = { networkFeeLamports: U64_MAX - 999n, priorityFeeLamports: 0n, rentLamports: 0n };
    refused(bindQuote(request({ networkCost: high })), "invalid-charge");
    const atLimit = bound(bindQuote(request({ networkCost: { ...high, networkFeeLamports: U64_MAX - 1_000n } })));
    assert.equal(atLimit.totalPotentialDebit.lamports, U64_MAX);
    assert.deepEqual(bound(bindQuote(request({ quote: SELL, networkCost: high }))).totalPotentialDebit,
      { lamports: U64_MAX - 999n, baseUnits: 100_000n });
  });

  test("binds the asset: devnet program only, a pool that is the PDA of its mints, wrapped SOL as quote", () => {
    // The module derives the pool from these seeds in this order.
    assert.equal(LAUNCHLAB_TRADE_SEEDS.pool_state.prefix, "pool");
    assert.deepEqual(LAUNCHLAB_TRADE_SEEDS.pool_state.addresses, ["base_mint", "quote_mint"]);

    refused(bindQuote(request({ market: { ...MARKET, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID } })), "wrong-program");
    refused(bindQuote(withRaw("market", { ...MARKET, programId: undefined })), "wrong-program");
    refused(bindQuote(withRaw("market", { ...MARKET, programId: new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID) })), "wrong-program");
    refused(bindQuote(request({ market: { ...MARKET, pool: address(12) } })), "pool-mismatch");
    refused(bindQuote(request({ market: { ...MARKET, baseMint: address(13) } })), "pool-mismatch");
    // Swapped mints: the quote side is no longer wrapped SOL.
    const swapped = { ...MARKET, baseMint: NATIVE_SOL_MINT, quoteMint: BASE_MINT };
    refused(bindQuote(request({ market: swapped })), "unqualified-quote-mint");
    // A pool priced in another mint is refused even when its PDA is right.
    const otherQuote = address(14);
    refused(bindQuote(request({ market: { ...MARKET, pool: poolOf(BASE_MINT, otherQuote), quoteMint: otherQuote } })),
      "unqualified-quote-mint");
    refused(bindQuote(request({
      market: { ...MARKET, baseMint: NATIVE_SOL_MINT, pool: poolOf(NATIVE_SOL_MINT, NATIVE_SOL_MINT) },
    })), "invalid-market");
    for (const value of [undefined, "", "1", "not-an-address", "1".repeat(33), 42, new PublicKey(BASE_MINT)]) {
      refused(bindQuote(withRaw("market", { ...MARKET, baseMint: value })), "invalid-market");
      refused(bindQuote(withRaw("market", { ...MARKET, pool: value })), "invalid-market");
    }
    refused(bindQuote(withRaw("market", null)), "invalid-market");
    refused(bindQuote(withRaw("market", "devnet")), "invalid-market");
  });

  test("refuses a recipient, a blockhash or a last valid block height it cannot bind", () => {
    for (const value of [undefined, "", "1", "not-an-address", "1".repeat(33), 42, new PublicKey(RECIPIENT)]) {
      refused(bindQuote(withRaw("recipient", value)), "invalid-recipient");
      refused(bindQuote(withRaw("blockhash", value)), "invalid-expiry");
    }
    for (const value of [0n, -1n, U64_MAX + 1n, 1_000, undefined, null]) {
      refused(bindQuote(withRaw("lastValidBlockHeight", value)), "invalid-expiry");
    }
    assert.equal(bound(bindQuote(request({ lastValidBlockHeight: U64_MAX }))).lastValidBlockHeight, U64_MAX);
  });

  test("refuses a capped buy and any quote whose numbers do not add up", () => {
    // Near the end of the curve, a buy of 1,000 takes the 10,000 base left and costs less than 1,000.
    const capped = quoted(quoteLaunchLabBuyExactIn({
      pool: curvePool({ realBase: 790_000n, realQuote: 3_762n }),
      curveType: 0,
      feeRates: RATES,
      amountIn: 1_000n,
    }));
    assert.equal(capped.capped, true);
    assert.ok(capped.amountIn < capped.requestedAmountIn);
    refused(bindQuote(request({ quote: capped })), "capped-buy-unqualified");

    refused(bindQuote(request({ quote: quoteWith({ capped: "no" }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ requestedAmountIn: 1_001n }) })), "invalid-quote");
    // A buy's amount in must be its curve amount plus its venue fees, here 982 + 18.
    refused(bindQuote(request({ quote: quoteWith({ amountIn: 1_001n, requestedAmountIn: 1_001n }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ curveQuote: 983n }) })), "invalid-quote");
    // A sell's curve proceeds must be its amount out plus its venue fees, here 321 + 6.
    refused(bindQuote(request({ quote: quoteWith({ amountOut: 322n }, SELL) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ amountOut: 0n }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ amountOut: 495_459 }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ amountOut: U64_MAX + 1n }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ kind: "buy" }) })), "invalid-quote");
    refused(bindQuote(request({ quote: quoteWith({ token2022TransferFee: "applied" }) })), "invalid-quote");
    refused(bindQuote(withRaw("quote", null)), "invalid-quote");
    refused(bindQuote(null as unknown as LaunchLabBindRequest), "invalid-request");
  });

  test("the digest is the SHA-256 of the canonical JSON of the bound fields", async () => {
    const quote = bound(bindQuote(request()));
    const { digest, ...fields } = quote;
    // Keys sorted at every level, no whitespace, bigints as decimal strings, and the Bark bps as a JSON number.
    const text = '{"amountIn":"1000","blockhash":"' + BLOCKHASH + '",'
      + '"charges":{"bark":{"amount":"0","bps":0},'
      + '"network":{"networkFeeLamports":"5000","priorityFeeLamports":"1000","rentLamports":"2000000","totalLamports":"2006000"},'
      + '"venue":{"creator":"5","platform":"10","protocol":"3","total":"18"}},'
      + '"kind":"buy-exact-in","lastValidBlockHeight":"1000",'
      + '"market":{"baseMint":"' + BASE_MINT + '","pool":"' + MARKET.pool + '","programId":"' + LAUNCHLAB_DEVNET_PROGRAM_ID
      + '","quoteMint":"' + NATIVE_SOL_MINT + '"},'
      + '"minimumAmountOut":"492981","quotedAmountOut":"495459","recipient":"' + RECIPIENT + '",'
      + '"schema":"bark.launchlab-bound-quote.v1","slippageBps":"50","token2022TransferFee":"not-applied",'
      + '"totalPotentialDebit":{"baseUnits":"0","lamports":"2007000"}}';
    assert.equal(digest, sha256(text));
    // The same text as canonicalJson in packages/quote, for a buy and for a sell.
    const canonicalJson = await quoteCanonicalJson();
    assert.equal(canonicalJson(fields), text);
    const { digest: sellDigest, ...sellFields } = bound(bindQuote(request({ quote: SELL })));
    assert.equal(sellDigest, sha256(canonicalJson(sellFields)));
    // The same inputs give the same digest, in a separate object.
    const again = bound(bindQuote(request()));
    assert.equal(again.digest, digest);
    assert.notEqual(again, quote);
  });

  test("every bound input moves the digest", () => {
    const secondBuy = quoted(quoteLaunchLabBuyExactIn({ pool: curvePool(), curveType: 0, feeRates: RATES, amountIn: 2_000n }));
    const otherBase = address(13);
    const variants: [string, LaunchLabBindRequest][] = [
      ["kind", request({ quote: SELL })],
      ["amount in", request({ quote: secondBuy })],
      ["quoted amount out", request({ quote: quoteWith({ amountOut: 495_458n }) })],
      ["venue split", request({ quote: quoteWith({ fees: { total: 18n, protocol: 2n, platform: 11n, creator: 5n } }) })],
      ["slippage", request({ slippageBps: 51n })],
      ["asset", request({ market: { ...MARKET, baseMint: otherBase, pool: poolOf(otherBase, NATIVE_SOL_MINT) } })],
      ["recipient", request({ recipient: address(22) })],
      ["blockhash", request({ blockhash: address(32) })],
      ["last valid block height", request({ lastValidBlockHeight: 1_001n })],
      ["signature fee", request({ networkCost: { ...NETWORK, networkFeeLamports: 10_000n } })],
      ["priority fee", request({ networkCost: { ...NETWORK, priorityFeeLamports: 1_001n } })],
      ["rent", request({ networkCost: { ...NETWORK, rentLamports: 2_000_001n } })],
    ];
    const seen = [bound(bindQuote(request())).digest];
    for (const [name, variant] of variants) {
      const digest = bound(bindQuote(variant)).digest;
      assert.ok(!seen.includes(digest), name + " did not move the digest");
      seen.push(digest);
    }
  });

  test("check passes the confirmed quote below its last valid block height and returns a frozen copy", () => {
    const quote = bound(bindQuote(request()));
    const result = checkBoundQuote(quote, context(quote));
    assert.ok(result.ok, result.ok ? "" : result.error.message);
    assert.deepEqual(result.bound, quote);
    assert.notEqual(result.bound, quote);
    const copy = result.bound;
    const { market, charges, totalPotentialDebit } = copy;
    for (const part of [copy, market, charges, charges.bark, charges.venue, charges.network, totalPotentialDebit]) {
      assert.ok(Object.isFrozen(part));
    }
    // A plain copy with the same values passes too: the check reads values, not the object's identity.
    assert.ok(checkBoundQuote({ ...quote }, context(quote)).ok);
    const sell = bound(bindQuote(request({ quote: SELL })));
    assert.ok(checkBoundQuote(sell, context(sell)).ok);
  });

  test("expiry: refused once the block height reaches lastValidBlockHeight", () => {
    const quote = bound(bindQuote(request({ lastValidBlockHeight: 1_000n })));
    assert.ok(checkBoundQuote(quote, context(quote, { blockHeight: 0n })).ok);
    assert.ok(checkBoundQuote(quote, context(quote, { blockHeight: 999n })).ok);
    checkRefused(checkBoundQuote(quote, context(quote, { blockHeight: 1_000n })), "expired");
    checkRefused(checkBoundQuote(quote, context(quote, { blockHeight: 1_001n })), "expired");
    checkRefused(checkBoundQuote(quote, context(quote, { blockHeight: U64_MAX })), "expired");
  });

  test("reuse: a consumed digest is refused, held in a Set or in an array", () => {
    const quote = bound(bindQuote(request()));
    const other = bound(bindQuote(request({ slippageBps: 51n }))).digest;
    assert.ok(checkBoundQuote(quote, context(quote, { consumedDigests: new Set([other]) })).ok);
    assert.ok(checkBoundQuote(quote, context(quote, { consumedDigests: [other] })).ok);
    checkRefused(checkBoundQuote(quote, context(quote, { consumedDigests: new Set([other, quote.digest]) })), "reused");
    checkRefused(checkBoundQuote(quote, context(quote, { consumedDigests: [quote.digest] })), "reused");
    // Binding the same inputs again gives the same digest, so it cannot buy a second use of one consent.
    const again = bound(bindQuote(request()));
    checkRefused(checkBoundQuote(again, context(again, { consumedDigests: [quote.digest] })), "reused");
    // Reuse is reported before expiry.
    checkRefused(checkBoundQuote(quote, context(quote, { blockHeight: 5_000n, consumedDigests: [quote.digest] })), "reused");
  });

  test("altered: a changed field is refused, whichever field it is", () => {
    const quote = bound(bindQuote(request()));
    const { digest, ...fields } = quote;
    const paths = leafPaths(fields);
    assert.equal(paths.length, 26);
    for (const path of paths) {
      const changed = replaced(quote, path, otherValue(leafAt(quote, path)));
      checkRefused(checkBoundQuote(changed as unknown as LaunchLabBoundQuote, context(quote)), "altered");
    }
    // A changed digest, with every field kept.
    const message = checkRefused(checkBoundQuote({ ...quote, digest: sha256("other") }, context(quote)), "altered");
    assert.match(message, /digest/);
    // A consistent edit, which moves the network total and the debit with the fee: the old digest no longer fits.
    const network = { ...quote.charges.network, networkFeeLamports: 6_000n, totalLamports: 2_007_000n };
    const debit = { lamports: 2_008_000n, baseUnits: 0n };
    const consistent = { ...quote, charges: { ...quote.charges, network }, totalPotentialDebit: debit };
    assert.match(checkRefused(checkBoundQuote(consistent, context(quote)), "altered"), /digest/);
    // The same change, bound properly, is a new quote with a new digest.
    assert.notEqual(bound(bindQuote(request({ networkCost: { ...NETWORK, networkFeeLamports: 6_000n } }))).digest, digest);
  });

  test("altered: an extra, a missing or an accessor field is refused, and so is a non-plain object", () => {
    const quote = bound(bindQuote(request()));
    const check = context(quote);
    const asQuote = (value: unknown): LaunchLabBoundQuote => value as LaunchLabBoundQuote;
    checkRefused(checkBoundQuote(asQuote({ ...quote, minimumAmountOutOverride: 1n }), check), "altered");
    const { recipient: _recipient, ...withoutRecipient } = quote;
    checkRefused(checkBoundQuote(asQuote(withoutRecipient), check), "altered");
    checkRefused(checkBoundQuote(asQuote({ ...quote, market: { ...quote.market, note: "x" } }), check), "altered");
    const withGetter = { ...quote };
    Object.defineProperty(withGetter, "minimumAmountOut", { get: () => quote.minimumAmountOut, enumerable: true });
    checkRefused(checkBoundQuote(withGetter, check), "altered");
    const inherited = Object.assign(Object.create({ inherited: true }), quote) as LaunchLabBoundQuote;
    checkRefused(checkBoundQuote(inherited, check), "altered");
    checkRefused(checkBoundQuote(asQuote({ ...quote, market: Object.values(quote.market) }), check), "altered");
    const symbol = Symbol("note");
    checkRefused(checkBoundQuote(asQuote({ ...quote, [symbol]: 1 }), check), "altered");
    for (const value of [null, undefined, "bound", 7n, []]) checkRefused(checkBoundQuote(asQuote(value), check), "altered");
  });

  test("not consented: a valid bound quote other than the confirmed one is refused", () => {
    const confirmed = bound(bindQuote(request()));
    // A fresh quote at a wider slippage the operator never saw, for example after a silent re-quote.
    const requoted = bound(bindQuote(request({ slippageBps: 300n })));
    assert.ok(checkBoundQuote(requoted, context(requoted)).ok);
    checkRefused(checkBoundQuote(requoted, context(requoted, { consentedDigest: confirmed.digest })), "not-consented");
  });

  test("a forged object whose digest was recomputed is still refused when a field does not follow", async () => {
    const canonicalJson = await quoteCanonicalJson();
    const { digest: _digest, ...fields } = bound(bindQuote(request()));
    // A minimum out of 1 with 50 bps of slippage, re-hashed so the digest fits the fields as written.
    const forged = { ...fields, minimumAmountOut: 1n };
    const forgedDigest = sha256(canonicalJson(forged));
    const message = checkRefused(checkBoundQuote({ ...forged, digest: forgedDigest }, {
      blockHeight: 0n,
      consumedDigests: [],
      consentedDigest: forgedDigest,
    }), "altered");
    assert.match(message, /minimumAmountOut/);
  });

  test("check inputs fail closed", () => {
    const quote = bound(bindQuote(request()));
    const asCheck = (value: Record<string, unknown>): LaunchLabBoundQuoteCheck =>
      ({ ...context(quote), ...value }) as LaunchLabBoundQuoteCheck;
    for (const blockHeight of [999, -1n, U64_MAX + 1n, undefined, "999"]) {
      checkRefused(checkBoundQuote(quote, asCheck({ blockHeight })), "invalid-check-input");
    }
    // An upper-case or prefixed copy of a digest would never match, so the reuse check would let it through.
    const consumedValues: unknown[] = [undefined, null, quote.digest, new Map([[quote.digest, true]]),
      [quote.digest.toUpperCase()], new Set(["sha256:" + quote.digest]), [42], [quote.digest.slice(1)]];
    for (const consumedDigests of consumedValues) {
      checkRefused(checkBoundQuote(quote, asCheck({ consumedDigests })), "invalid-check-input");
    }
    for (const consentedDigest of [undefined, quote.digest.toUpperCase(), quote.digest + "0", "", 7]) {
      checkRefused(checkBoundQuote(quote, asCheck({ consentedDigest })), "invalid-check-input");
    }
    checkRefused(checkBoundQuote(quote, null as unknown as LaunchLabBoundQuoteCheck), "invalid-check-input");
  });

  test("binding and checking change none of their inputs, and a bound quote cannot be edited in place", () => {
    const quote = bound(bindQuote(request()));
    assert.ok(!Object.isFrozen(BUY) && !Object.isFrozen(BUY.fees) && !Object.isFrozen(NETWORK) && !Object.isFrozen(MARKET));
    const consumed = new Set([bound(bindQuote(request({ slippageBps: 51n }))).digest]);
    const before = [...consumed];
    assert.ok(checkBoundQuote(quote, context(quote, { consumedDigests: consumed })).ok);
    assert.deepEqual([...consumed], before);
    assert.throws(() => { (quote as { minimumAmountOut: bigint }).minimumAmountOut = 1n; }, TypeError);
    assert.throws(() => { (quote.market as { pool: string }).pool = address(12); }, TypeError);
    assert.throws(() => { (quote.charges.network as { networkFeeLamports: bigint }).networkFeeLamports = 0n; }, TypeError);
    assert.throws(() => { (quote.charges.bark as { amount: bigint }).amount = 1n; }, TypeError);
    assert.ok(checkBoundQuote(quote, context(quote)).ok);
  });

  test("recorded devnet trades: real pools bind, and bound amounts rebuild the recorded instruction data", () => {
    assert.equal(recorded.recorded, true);
    assert.equal(recorded.synthetic, false);
    assert.equal(recorded.cluster, "devnet");
    assert.equal(recorded.programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
    assert.deepEqual(recorded.transactions.map(trade => trade.action), ["buy_exact_in", "sell_exact_in", "buy_exact_in"]);
    // A synthetic payer. The recordings leave it out, with both of its token accounts (positions 0, 5 and 6).
    const payer = address(1);
    const ownAccount = (mint: string): string => findAssociatedTokenAddress(new PublicKey(payer), new PublicKey(mint)).address.toBase58();

    for (const [index, trade] of recorded.transactions.entries()) {
      const poolBytes = accountBytes(trade, "pool_state");
      const pool = decodeRaydiumLaunchPool(poolBytes);
      const market: LaunchLabBoundMarket = {
        programId: recorded.programId,
        pool: addressAt(trade, 4),
        baseMint: addressAt(trade, 9),
        quoteMint: addressAt(trade, 10),
      };
      // The instruction's pool is the TradeEvent's pool, and its mints are the ones the pool account holds.
      assert.equal(new PublicKey(Buffer.from(trade.tradeEventHex, "hex").subarray(8, 40)).toBase58(), market.pool);
      assert.equal(market.baseMint, pool.baseMint);
      assert.equal(market.quoteMint, pool.quoteMint);
      assert.equal(market.quoteMint, NATIVE_SOL_MINT);

      const quote = replayQuote(trade);
      assert.equal(quote.amountIn, BigInt(trade.amountIn));
      const boundQuote = bound(bindQuote({
        quote,
        market,
        slippageBps: 500n,
        recipient: payer,
        blockhash: BLOCKHASH,
        lastValidBlockHeight: 1_000n,
        networkCost: NETWORK,
      }));
      assert.deepEqual(boundQuote.market, market);
      // The third trade, a buy inside the launch transaction, carried a minimum that its client worked out another way.
      if (index === 2) continue;

      // The two trades sent at 5% slippage: floor(95% of the quoted output) is the recorded minimum.
      assert.equal(boundQuote.minimumAmountOut, BigInt(trade.minimumAmountOut));
      const ixRequest = {
        programId: boundQuote.market.programId,
        payer: boundQuote.recipient,
        pool: boundQuote.market.pool,
        poolData: poolBytes,
        userBaseToken: ownAccount(boundQuote.market.baseMint),
        userQuoteToken: ownAccount(boundQuote.market.quoteMint),
        amountIn: boundQuote.amountIn,
        minimumAmountOut: boundQuote.minimumAmountOut,
        shareFeeRate: 0n,
      };
      const build = trade.action === "buy_exact_in" ? buildLaunchLabBuyExactIn : buildLaunchLabSellExactIn;
      const instruction = build(ixRequest);
      assert.equal(Buffer.from(instruction.data).toString("base64"), trade.instruction.dataBase64);
      assert.equal(instruction.accounts[4].pubkey, boundQuote.market.pool);
      assert.equal(instruction.accounts[9].pubkey, boundQuote.market.baseMint);
      assert.equal(instruction.accounts[10].pubkey, boundQuote.market.quoteMint);

      // Consent, end to end: the quote from checkBoundQuote confirms this instruction, and not another trade's.
      const consented = checkBoundQuote(boundQuote, context(boundQuote));
      assert.ok(consented.ok);
      assert.equal(isConfirmedLaunchLabTrade(instruction, consented.bound, poolBytes), true);
      const rebound = (overrides: Partial<LaunchLabBindRequest>): LaunchLabBoundQuote => bound(bindQuote({
        quote, market, slippageBps: 500n, recipient: payer, blockhash: BLOCKHASH, lastValidBlockHeight: 1_000n, networkCost: NETWORK,
        ...overrides,
      }));
      assert.equal(isConfirmedLaunchLabTrade(instruction, rebound({}), poolBytes), true);
      assert.equal(isConfirmedLaunchLabTrade(instruction, rebound({ slippageBps: 501n }), poolBytes), false);
      assert.equal(isConfirmedLaunchLabTrade(instruction, rebound({ recipient: address(2) }), poolBytes), false);
    }
  });
});
