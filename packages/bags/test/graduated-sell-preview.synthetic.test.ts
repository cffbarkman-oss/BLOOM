import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACCOUNT_DISCRIMINATORS, ACCOUNT_SIZES, DAMM_V2_POOL_OFFSETS as at, decodeDammV2QuotePool, type DammV2QuotePool,
} from "../src/index.js";
import { quoteSuccessor } from "../src/bags-graduated-market-data.js";
import { graduatedSellPreview, type GraduatedSellRequest } from "../src/graduated-sell-preview.js";

const Q = 1n << 64n;
const U64 = Q - 1n;
const NOW = 1_800_000_000_000;

// Synthetic DAMM v2 account. Token A charges 125 bps. The pool takes 1% in B.
function decodedPool(): DammV2QuotePool {
  const bytes = Buffer.alloc(ACCOUNT_SIZES.pool);
  bytes.set(Buffer.from(ACCOUNT_DISCRIMINATORS.pool, "hex"));
  for (const [index, offset] of [at.token_a_mint, at.token_b_mint, at.token_a_vault, at.token_b_vault, at.creator].entries()) {
    bytes.fill(index + 1, offset, offset + 32);
  }
  bytes[at.layout_version] = 1;
  bytes[at.token_a_flag] = 1;
  bytes[at.collect_fee_mode] = 2;
  bytes[at["pool_fees.protocol_fee_percent"]] = 20;
  bytes.writeBigUInt64LE(10_000_000n, at["pool_fees.base_fee.base_fee_info.data"]);
  bytes.writeBigUInt64LE(1_000_000n, at.token_a_amount);
  bytes.writeBigUInt64LE(4_000_000n, at.token_b_amount);
  bytes.writeBigUInt64LE(2_000_000n, at.liquidity + 8);
  bytes.writeBigUInt64LE(2n, at.sqrt_price + 8);
  bytes.writeBigUInt64LE(2n, at["pool_fees.init_sqrt_price"] + 8);
  bytes.fill(255, at.sqrt_max_price, at.sqrt_max_price + 16);
  bytes.writeBigUInt64LE(400n, at.activation_point);
  return decodeDammV2QuotePool(bytes);
}

function request() {
  return {
    network: "devnet", pool: decodedPool(), amountIn: 12_345n, slippageBps: 73,
    assetTransferFee: { basisPoints: 125, maximumFee: 200n },
    clock: { slot: 500n, unixTimestamp: 1_800_000_000n }, observedAtMs: NOW, nowMs: NOW,
  } satisfies GraduatedSellRequest;
}

test("a sell deducts the asset fee first and bounds net quote", () => {
  const input = request();
  const sell = quoteSuccessor(input.pool, 10_000_000n, input.assetTransferFee, "sell", input.amountIn);
  assert.ok(sell.ok);
  const view = graduatedSellPreview(input);
  assert.equal(view.status, "quoted");
  // 12,190 reaches the pool. The pool pays 48,172 before its fee.
  assert.deepEqual(view, {
    status: "quoted", network: "devnet", side: "sell", observedAtMs: NOW, slot: 500n,
    baseMint: input.pool.tokenAMint, quoteMint: input.pool.tokenBMint, amountIn: 12_345n,
    expectedQuoteOut: 47_690n, worstQuoteOut: 47_341n, assetTransferFee: 155n,
    venueFee: { token: "quote", total: 482n, protocol: 96n, trading: 386n },
    barkFeeBps: 0, barkFee: 0n,
  });
  assert.equal(view.expectedQuoteOut, sell.quote.amountOut);
  assert.deepEqual(view.venueFee, sell.quote.venueFee);
  assert.equal(view.assetTransferFee, sell.quote.assetTransferFee);
});

function quoted(input: GraduatedSellRequest) {
  const view = graduatedSellPreview(input);
  assert.equal(view.status, "quoted");
  return view;
}

// Exact equality also excludes stale amounts and price fields.
function unavailable(input: unknown, reason: string, unknown?: "venueFee" | "assetTransferFee") {
  assert.deepEqual(graduatedSellPreview(input as GraduatedSellRequest), {
    status: "unavailable", reason, ...(unknown ? { [unknown]: "unknown" } : {}),
  });
}

test("freshness expires after 30 seconds and rejects clock rollback", () => {
  const input = request();
  const edge = quoted({ ...input, nowMs: NOW + 30_000 });
  assert.equal(edge.expectedQuoteOut, 47_690n);
  unavailable({ ...input, nowMs: NOW + 30_001 }, "stale");
  unavailable({ ...input, observedAtMs: NOW + 1 }, "stale");
  unavailable({ ...input, observedAtMs: NOW - 30_001, clock: { ...input.clock, slot: 499n } }, "stale");
  unavailable({ ...input, pool: null }, "missing-pool");
  assert.deepEqual(quoted(input), edge);
});

test("bank lag at observation may reach 120 seconds", () => {
  const input = request();
  const clock = { ...input.clock, unixTimestamp: input.clock.unixTimestamp - 120n };
  assert.equal(quoted({ ...input, clock, nowMs: NOW + 30_000 }).expectedQuoteOut, 47_690n);
  unavailable({ ...input, clock: { ...clock, unixTimestamp: clock.unixTimestamp - 1n } }, "stale");
  unavailable({ ...input, clock, observedAtMs: NOW + 1, nowMs: NOW + 1 }, "stale");
});

test("incomplete observations and foreign networks never quote", () => {
  const input = request();
  for (const change of [
    { network: "mainnet-beta" }, { network: "localnet" }, { network: undefined },
    { nowMs: NaN }, { nowMs: 2 ** 53 }, { observedAtMs: -1 }, { observedAtMs: NOW + 0.5 },
    { clock: null }, { clock: { slot: 500n } }, { clock: { ...input.clock, slot: U64 + 1n } },
    { clock: { ...input.clock, unixTimestamp: 1n << 63n } },
  ]) unavailable({ ...input, ...change }, "invalid-request");
  unavailable(null, "invalid-request");
});

test("partial and contradictory pool data carry no amounts", () => {
  const input = request();
  const { pool } = input;
  for (const change of [
    { layoutVersion: 0 }, { layoutVersion: 2 }, { poolStatus: null },
    { poolStatus: { status: "unsupported", raw: 2 } }, { poolStatus: { status: "observed", raw: 1, value: "enabled" } },
    { collectFeeMode: 3 }, { tokenAFlag: -1 }, { activationType: 2 }, { activationPoint: -1n },
    { sqrtPrice: 0n }, { sqrtMinPrice: 3n * Q }, { sqrtMaxPrice: Q }, { liquidity: 1n << 128n },
    { tokenAAmount: -1n }, { tokenBAmount: U64 + 1n }, { tokenAAmount: 100 },
    { tokenAMint: "" }, { tokenBMint: pool.tokenAMint }, { tokenAVault: pool.tokenBVault },
  ]) unavailable({ ...input, pool: { ...pool, ...change } }, "unreadable-pool");
  unavailable({ ...input, pool: {} }, "unreadable-pool");
  unavailable({ ...input, pool: { ...pool, tokenBFlag: 1 } }, "unsupported-quote-token");
  const disabled = { status: "observed", raw: 1, value: "disabled" };
  unavailable({ ...input, pool: { ...pool, poolStatus: disabled } }, "pool-disabled");
});

test("null, absent and malformed transfer fees stay unknown", () => {
  const { assetTransferFee, ...rest } = request();
  unavailable(rest, "unknown-transfer-fee", "assetTransferFee");
  for (const fee of [
    null, undefined, {}, { basisPoints: 0 }, { maximumFee: 0n }, { basisPoints: 0, maximumFee: -1n },
    { basisPoints: 0, maximumFee: Q }, { basisPoints: -1, maximumFee: 0n },
    { basisPoints: 1.5, maximumFee: U64 }, { basisPoints: 10_001, maximumFee: U64 },
  ]) unavailable({ ...rest, assetTransferFee: fee }, "unknown-transfer-fee", "assetTransferFee");
  const spl = { ...rest, pool: { ...rest.pool, tokenAFlag: 0 } };
  unavailable({ ...spl, assetTransferFee }, "unknown-transfer-fee", "assetTransferFee");
  assert.equal(quoted({ ...spl, assetTransferFee: { basisPoints: 0, maximumFee: 0n } }).assetTransferFee, 0n);
});

test("venue fees distinguish missing evidence from measured zero", () => {
  const input = request();
  const { feeVersion, ...rest } = input.pool;
  unavailable({ ...input, pool: rest }, "unknown-venue-fee", "venueFee");
  for (const patch of [
    { feeVersion: feeVersion + 2 }, { protocolFeePercent: 101n }, { volatilityAccumulator: -1n },
    { baseFee: null }, { baseFee: { ...rest.baseFee, cliffFeeNumerator: -1n } },
    { baseFee: { ...rest.baseFee, numberOfPeriod: 65_536n } }, { baseFee: { ...rest.baseFee, baseFeeMode: -1 } },
    { dynamicFee: {} }, { dynamicFee: { ...rest.dynamicFee, initialized: 2 } },
    { dynamicFee: { ...rest.dynamicFee, variableFeeControl: 1n << 32n } },
  ]) unavailable({ ...input, pool: { ...input.pool, ...patch } }, "unknown-venue-fee", "venueFee");
  input.pool.baseFee = { ...rest.baseFee, baseFeeMode: 2 };
  unavailable(input, "unsupported-base-fee-mode", "venueFee");
  input.pool.baseFee = { ...rest.baseFee, baseFeeMode: 0, cliffFeeNumerator: 0n };
  assert.equal(quoted(input).venueFee.total, 0n);
  input.pool.baseFee = { ...input.pool.baseFee, numberOfPeriod: 1n, secondFactor: 1n, reductionFactor: 1n };
  unavailable(input, "fee-math-error", "venueFee");
});

test("bank slots and timestamps select activation and fee periods", () => {
  for (const type of [0, 1]) {
    const input = request();
    const point = type === 0 ? input.clock.slot : input.clock.unixTimestamp;
    input.pool.activationType = type;
    input.pool.activationPoint = point + 1n;
    unavailable(input, "not-activated");
    input.pool.activationPoint = point;
    input.pool.baseFee = { ...input.pool.baseFee, numberOfPeriod: 5n, secondFactor: 10n, reductionFactor: 1_000_000n };
    assert.equal(quoted({ ...input, nowMs: NOW + 29_000 }).venueFee.total, 482n);
    input.pool.activationPoint = point - 20n;
    assert.equal(quoted(input).venueFee.total, 386n);
    input.pool.dynamicFee = { initialized: 1, binStep: 1n, variableFeeControl: 100_000n };
    input.pool.volatilityAccumulator = 1_000_000n;
    assert.equal(quoted(input).venueFee.total, 434n);
  }
});

test("large trades preserve each unit and apply the transfer cap", () => {
  const input = request();
  input.pool.tokenAAmount = 1n << 58n;
  input.pool.tokenBAmount = 1n << 60n;
  input.assetTransferFee.maximumFee = 2n;
  const view = quoted({ ...input, amountIn: (1n << 56n) + 111n, slippageBps: 37 });
  assert.equal(view.assetTransferFee, 2n);
  assert.equal(view.venueFee.total, 2_305_843_009_213_697n);
  assert.equal(view.expectedQuoteOut, 228_278_457_912_155_977n);
  assert.equal(view.worstQuoteOut, 227_433_827_617_880_999n);
});

test("slippage refuses negative, oversized, fractional and empty bounds", () => {
  const input = request();
  for (const slippageBps of [-1, 10_000, 10_001, 1.5, Infinity, NaN, "1", null, undefined, 1n]) {
    unavailable({ ...input, slippageBps }, "invalid-slippage");
  }
  assert.equal(quoted({ ...input, slippageBps: 0 }).worstQuoteOut, 47_690n);
  assert.equal(quoted({ ...input, slippageBps: 9_999 }).worstQuoteOut, 4n);
  unavailable({ ...input, slippageBps: 9_999, amountIn: 100n }, "zero-minimum-out");
});

test("bad amounts and unfillable sells expose no estimate", () => {
  const input = request();
  for (const amountIn of [0n, -1n, Q, 100, "100", undefined]) unavailable({ ...input, amountIn }, "invalid-amount");
  unavailable({ ...input, amountIn: U64 }, "overflow");
  unavailable({ ...input, amountIn: 1n }, "zero-output");
  unavailable({ ...input, assetTransferFee: { basisPoints: 10_000, maximumFee: U64 } }, "zero-output");
  unavailable({ ...input, pool: { ...input.pool, tokenAAmount: 0n } }, "no-liquidity");
  const range = { ...input.pool, collectFeeMode: 1 };
  unavailable({ ...input, pool: { ...range, liquidity: 0n } }, "no-liquidity");
  unavailable({ ...input, pool: { ...range, sqrtMinPrice: range.sqrtPrice } }, "exceeds-range");
  unavailable({ ...input, pool: { ...range, tokenBAmount: 1n } }, "exceeds-reserve");
});

test("side and Bark fees stay fixed across all collection modes", () => {
  for (const collectFeeMode of [0, 1, 2]) {
    const input = request();
    input.pool.collectFeeMode = collectFeeMode;
    const sell = quoteSuccessor(input.pool, 10_000_000n, input.assetTransferFee, "sell", input.amountIn);
    const buy = quoteSuccessor(input.pool, 10_000_000n, input.assetTransferFee, "buy", input.amountIn);
    assert.ok(sell.ok && buy.ok);
    const injected = { ...input, side: "buy", quote: buy.quote, barkFee: 99n, barkFeeBps: 100 };
    const view = quoted(injected);
    assert.equal(view.side, "sell");
    assert.equal(view.expectedQuoteOut, sell.quote.amountOut);
    assert.notEqual(view.expectedQuoteOut, buy.quote.amountOut);
    assert.equal(view.venueFee.token, "quote");
    assert.equal(view.barkFee, 0n);
    assert.equal(view.barkFeeBps, 0);
  }
});

test("inherited data, accessors and proxies cannot supply pricing fields", () => {
  const input = request();
  let reads = 0;
  function hostile(): never {
    reads++;
    throw new Error("unexpected caller code");
  }
  unavailable(Object.create(input), "invalid-request");
  unavailable({ ...input, pool: Object.create(input.pool) }, "unreadable-pool");
  unavailable({ ...input, pool: new Proxy(input.pool, { get: hostile, getOwnPropertyDescriptor: hostile }) }, "unreadable-pool");
  unavailable({ ...input, get nowMs() { return hostile(); } }, "invalid-request");
  unavailable({ ...input, pool: { ...input.pool, get sqrtPrice() { return hostile(); } } }, "unreadable-pool");
  Object.defineProperty(input.pool.dynamicFee, "initialized", { get: hostile });
  unavailable(input, "unknown-venue-fee", "venueFee");
  const fee = { get maximumFee() { return hostile(); }, basisPoints: 125 };
  unavailable({ ...request(), assetTransferFee: fee }, "unknown-transfer-fee", "assetTransferFee");
  const extra = { ...request(), get length() { return hostile(); }, [Symbol.iterator]: hostile };
  assert.equal(quoted(extra).expectedQuoteOut, 47_690n);
  assert.equal(reads, 0);
});
