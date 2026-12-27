import assert from "node:assert/strict";
import { test } from "node:test";
import { concatBytes, fromHex, PublicKey } from "@bark/solana";
import {
  DEFAULT_AMM_FEES, EventDecodeError, POOL_DECODED_LENGTH, POOL_OBSERVED_LENGTH, PoolDecodeError,
  PumpswapQuoteError, decodeBuyEvent, decodeCreatePoolEvent, decodePool, decodeSellEvent, decodeSwapEvent,
  effectiveQuote, quoteBuy, quoteBuyForBase, quotePumpswapBuyExactIn, quotePumpswapBuyExactOut,
  quotePumpswapSellExactIn, quoteSell, splitAmmFees, splitFromGross,
  type AmmSwapEvent, type PoolReserves, type PumpswapQuote, type PumpswapQuoteErrorCode,
} from "../src/index.js";

const u64Max = (1n << 64n) - 1n;
const netAtMaxOffer = 18_264_103_043_276_783_776n;
const modes = [quotePumpswapBuyExactIn, quotePumpswapBuyExactOut, quotePumpswapSellExactIn];

function refused(code: PumpswapQuoteErrorCode, action: () => unknown): void {
  assert.throws(action, (error: unknown) => error instanceof PumpswapQuoteError && error.code === code);
}

// Reduced default rates repeat their rounding pattern every 2,000 units.
function defaultCharges(basis: bigint) {
  const lp = (basis + 499n) / 500n;
  const protocol = (basis + 1_999n) / 2_000n;
  const coinCreator = (3n * basis + 399n) / 400n;
  return { lp, protocol, coinCreator, total: lp + protocol + coinCreator };
}

test("every default fee step partitions gross offers without gaps", () => {
  assert.deepEqual(DEFAULT_AMM_FEES, { lpFeeBps: 20, protocolFeeBps: 5, coinCreatorFeeBps: 75 });
  // Walk the inverse intervals independently of the gross split estimate.
  for (const start of [0n, (1n << 53n) - 1_000n, netAtMaxOffer - 2_000n, u64Max - 2_000n]) {
    for (let basis = start; basis <= start + 2_000n; basis++) {
      const fees = defaultCharges(basis);
      const sell = splitAmmFees(basis, DEFAULT_AMM_FEES);
      assert.deepEqual(sell, fees, `sell basis ${basis}`);
      assert.equal(sell.lp + sell.protocol + sell.coinCreator, sell.total);
      // Matching base releases half the depth, floored to basis.
      const raw = quoteSell({ base: 1n, quote: basis + 1n, virtualQuote: basis }, 1n);
      assert.equal(raw.grossQuote, basis);
      assert.equal(raw.netQuote + sell.lp + sell.protocol + sell.coinCreator, basis);
      // The raw split also handles gross offers above the instruction limit.
      const cost = basis + fees.total;
      const next = basis + 1n + defaultCharges(basis + 1n).total;
      for (let offer = cost; offer < next; offer++) {
        const split = splitFromGross(offer, DEFAULT_AMM_FEES);
        assert.deepEqual(split, { net: basis, fees, intoPool: basis + fees.lp, unspent: offer - cost },
          `offer ${offer}`);
        assert.equal(split.intoPool + split.fees.protocol + split.fees.coinCreator + split.unspent, offer);
      }
    }
  }
});

// Synthetic records use fixed wire offsets and literal amounts throughout.
// The pool starts with 23,993 real quote and 7 virtual.
const poolHeader = fromHex("f19a6d0411b16dbc");
const createHeader = fromHex("b1310cd2a076a774");
const buyHeader = fromHex("67f4521f2cf57777");
const sellHeader = fromHex("3e2f370aa503dc2a");
const address = new PublicKey(new Uint8Array(32).fill(11));

function poolRecord(): Uint8Array {
  const bytes = new Uint8Array(301);
  const view = new DataView(bytes.buffer);
  bytes.set(poolHeader);
  bytes[8] = 241;
  view.setUint16(9, 0x1234, true);
  bytes.fill(12, 11, 43); // creator
  bytes.fill(13, 43, 75); // base mint
  bytes.fill(14, 75, 107); // quote mint
  bytes.fill(15, 107, 139); // LP mint
  view.setBigUint64(203, 48_883n, true);
  bytes.fill(16, 211, 243); // coin creator
  view.setBigUint64(245, 7n, true);
  view.setBigUint64(261, 75n, true);
  bytes[269] = 1;
  return bytes;
}

function creationRecord(): Uint8Array {
  const bytes = new Uint8Array(344);
  const view = new DataView(bytes.buffer);
  bytes.set(createHeader);
  view.setBigInt64(8, 100n, true);
  view.setUint16(16, 0x1234, true);
  bytes.fill(12, 18, 50);
  bytes.fill(13, 50, 82);
  bytes.fill(14, 82, 114);
  bytes[114] = 6;
  bytes[115] = 9;
  view.setBigUint64(116, 100_010n, true);
  view.setBigUint64(124, 24_000n, true);
  view.setBigUint64(132, 100_003n, true);
  view.setBigUint64(140, 23_993n, true);
  view.setBigUint64(148, 100n, true);
  view.setBigUint64(156, 48_983n, true);
  view.setBigUint64(164, 48_883n, true);
  bytes[172] = 241;
  bytes.set(address.toBytes(), 173);
  bytes.fill(15, 205, 237);
  bytes.fill(16, 301, 333);
  view.setBigUint64(334, 75n, true);
  bytes[342] = 1;
  return bytes;
}

function swapRecord(side: "buy" | "sell"): Uint8Array {
  const buy = side === "buy";
  const name = "buy_exact_quote_in";
  const bytes = new Uint8Array(buy ? 494 + name.length : 449);
  const view = new DataView(bytes.buffer);
  bytes.set(buy ? buyHeader : sellHeader);
  view.setBigInt64(8, buy ? 101n : 102n, true);
  view.setBigUint64(16, 33_334n, true);
  view.setBigUint64(24, buy ? 12_123n : 11_835n, true);
  view.setBigUint64(48, buy ? 100_003n : 66_669n, true);
  view.setBigUint64(56, buy ? 23_993n : 36_017n, true);
  view.setBigUint64(64, buy ? 12_120n : 11_999n, true);
  view.setBigUint64(72, 20n, true);
  view.setBigUint64(80, 24n, true);
  view.setBigUint64(88, 5n, true);
  view.setBigUint64(96, 6n, true);
  view.setBigUint64(104, buy ? 12_024n : 11_975n, true);
  view.setBigUint64(112, buy ? 12_000n : 11_879n, true);
  bytes.set(address.toBytes(), 120);
  bytes.fill(16, 312, 344);
  view.setBigUint64(344, 75n, true);
  view.setBigUint64(352, 90n, true);
  if (buy) {
    bytes[360] = 1;
    view.setBigUint64(377, u64Max - 7n, true);
    view.setBigInt64(385, 99n, true);
    view.setBigUint64(393, 33_210n, true);
    view.setUint32(401, name.length, true);
    bytes.set(Array.from(name, c => c.charCodeAt(0)), 405);
  }
  const offset = buy ? 437 + name.length : 392;
  view.setBigInt64(offset, buy ? 7n : -17n, true);
  view.setBigInt64(offset + 8, buy ? 0n : -1n, true);
  bytes[offset + 16] = 1;
  view.setBigUint64(offset + 17, u64Max, true);
  view.setBigUint64(offset + 41, buy ? 90n : 180n, true);
  return bytes;
}

test("creation and both pool layouts agree on identity and liquidity", () => {
  const bytes = creationRecord();
  const created = decodeCreatePoolEvent(bytes);
  assert.deepEqual(decodeCreatePoolEvent(bytes.slice()), created);
  assert.equal(created.layout, "create-pool");
  assert.deepEqual([created.timestamp, created.index, created.poolBump], [100, 0x1234, 241]);
  assert.deepEqual([created.baseMintDecimals, created.quoteMintDecimals], [6, 9]);
  assert.deepEqual([created.baseAmountIn, created.quoteAmountIn], [100_010n, 24_000n]);
  assert.deepEqual([created.poolBaseAmount, created.poolQuoteAmount], [100_003n, 23_993n]);
  assert.equal(created.initialLiquidity - created.minimumLiquidity, created.lpTokenAmountOut);
  assert.equal(created.pool.toBase58(), address.toBase58());
  const record = poolRecord();
  assert.equal(POOL_DECODED_LENGTH, 287);
  assert.equal(POOL_OBSERVED_LENGTH, 301);
  for (const [length, layout] of [[287, "pool"], [301, "observed-unmapped"]] as const) {
    const pool = decodePool(address, record.subarray(0, length));
    assert.equal(pool.layout, layout);
    assert.equal(pool.trailing.length, length - 287);
    assert.equal(pool.lpSupply, created.lpTokenAmountOut);
    for (const field of ["creator", "coinCreator", "baseMint", "quoteMint", "lpMint", "poolBump",
      "index", "creatorFeeBps", "canEditCreatorFee"] as const) {
      assert.deepEqual(pool[field], created[field], field);
    }
  }
});

test("adjacent records cannot complete a short pool or hide drift", () => {
  const records = concatBytes(creationRecord(), poolRecord(), swapRecord("buy"));
  const pool = records.subarray(344);
  assert.throws(() => decodePool(address, pool.subarray(0, 286)), PoolDecodeError);
  assert.throws(() => decodePool(address, records.subarray(0, 301)), PoolDecodeError);
  // Observed length describes the known zero tail.
  for (const length of [288, 300, 302]) {
    const value = decodePool(address, pool.subarray(0, length));
    assert.equal(value.layout, "extended-unknown");
    assert.deepEqual(value.trailing, pool.slice(287, length));
  }
  pool[300] = 1;
  assert.equal(decodePool(address, pool.subarray(0, 301)).layout, "extended-unknown");
});

function market(event: AmmSwapEvent) {
  return {
    reserves: {
      base: event.poolBaseTokenReserves,
      quote: event.poolQuoteTokenReserves,
      virtualQuote: event.virtualQuoteReserves,
    },
    fees: {
      lpFeeBps: event.lpFeeBasisPoints,
      protocolFeeBps: event.protocolFeeBasisPoints,
      coinCreatorFeeBps: event.coinCreatorFeeBasisPoints,
    },
    slippageBps: 37,
  };
}

function checkSwap(event: AmmSwapEvent, fill: PumpswapQuote, kind: PumpswapQuote["kind"]): void {
  assert.equal(event.layout, event.side);
  assert.deepEqual(event.pool, address);
  assert.deepEqual(event.coinCreator, decodePool(address, poolRecord()).coinCreator);
  assert.deepEqual(market(event).fees, DEFAULT_AMM_FEES);
  assert.equal(event.canBoost, true);
  assert.equal(event.baseSupply, u64Max);
  assert.equal(event.quoteTransferFee, 0n);
  assert.equal(fill.side, event.side);
  assert.equal(fill.kind, kind);
  assert.equal(fill.slippageBps, 37);
  assert.equal(fill.token2022TransferFee, "not-applied");
  assert.deepEqual(fill.fees, {
    lp: { bps: 20, amount: event.lpFee },
    protocol: { bps: 5, amount: event.protocolFee },
    coinCreator: { bps: 75, amount: event.coinCreatorFee },
    bark: { bps: 0, amount: 0n },
    total: event.lpFee + event.protocolFee + event.coinCreatorFee,
    chargedOn: event.side === "buy" ? "net-quote" : "gross-quote",
  });
  assert.equal(fill.grossQuote, fill.netQuote + fill.fees.total);
}

function checkProduct(before: PoolReserves, after: PoolReserves, step: bigint): void {
  assert.ok(after.base > 0n && after.quote >= 0n);
  const depth = after.quote + after.virtualQuote;
  assert.equal(effectiveQuote(after), depth);
  assert.ok(depth > 0n);
  // Improving the rounded leg by one unit would shrink k.
  const change = after.base * depth - before.base * (before.quote + before.virtualQuote);
  assert.ok(change >= 0n && change < step, `product change ${change}, unit step ${step}`);
}

test("buy dust stays outside the pool as virtual depth crosses zero", () => {
  const created = decodeCreatePoolEvent(creationRecord());
  const pool = decodePool(address, poolRecord());
  const bytes = swapRecord("buy");
  const event = decodeBuyEvent(bytes);
  assert.deepEqual(decodeSwapEvent(bytes), event);
  assert.deepEqual([event.timestamp, event.trackVolume, event.currentSolVolume, event.lastUpdateTimestamp],
    [101, true, u64Max - 7n, 99]);
  assert.deepEqual([event.ixName, event.unverified, event.creatorFeeUnclaimed], ["buy_exact_quote_in", true, 90n]);
  const request = { ...market(event), amount: 12_123n };
  assert.deepEqual(request.reserves, {
    base: created.poolBaseAmount, quote: created.poolQuoteAmount, virtualQuote: pool.virtualQuoteReserves,
  });
  const raw = quoteBuy(request.reserves, request.amount);
  const fill = quotePumpswapBuyExactIn(request);
  checkSwap(event, fill, "exact-in");
  assert.deepEqual([fill.amountIn, fill.unspentQuote, fill.amountOut], [12_120n, 3n, 33_334n]);
  assert.deepEqual([fill.minimumOut, fill.maximumIn], [event.minBaseAmountOut, event.maxQuoteAmountIn]);
  assert.equal(fill.amountIn, event.quoteAmountIn);
  assert.equal(fill.netQuote, event.userQuoteAmountIn);
  assert.equal(fill.amountOut, event.baseAmountOut);
  assert.equal(raw.baseOut, fill.amountOut);
  assert.equal(raw.userQuoteIn, fill.amountIn);
  assert.equal(raw.unspentQuote, fill.unspentQuote);
  assert.equal(raw.quoteIntoPool, event.quoteAmountInWithLpFee);
  assert.equal(raw.netQuote, fill.netQuote);
  assert.deepEqual(raw.fees, defaultCharges(fill.netQuote));
  assert.deepEqual(raw.reservesAfter, market(decodeSellEvent(swapRecord("sell"))).reserves);
  checkProduct(request.reserves, raw.reservesAfter, effectiveQuote(raw.reservesAfter));
});

test("exact-out preserves the target when one price buys two quantities", () => {
  const event = decodeBuyEvent(swapRecord("buy"));
  const { reserves, fees, slippageBps } = market(event);
  for (const amount of [33_333n, 33_334n]) {
    const cost = quoteBuyForBase(reserves, amount);
    const fill = quotePumpswapBuyExactOut({ reserves, fees, slippageBps, amount });
    checkSwap(event, fill, "exact-out");
    assert.equal(cost, 12_120n);
    assert.equal(fill.amountIn, cost);
    assert.equal(fill.amountOut, amount);
    assert.deepEqual([fill.minimumOut, fill.maximumIn, fill.unspentQuote], [amount, 12_164n, 0n]);
    assert.equal(quoteBuy(reserves, cost - 1n).baseOut, 33_332n);
    const replay = quoteBuy(reserves, cost);
    assert.equal(replay.baseOut, 33_334n);
    const after = {
      base: reserves.base - fill.amountOut,
      quote: reserves.quote + fill.netQuote + fill.fees.lp.amount,
      virtualQuote: reserves.virtualQuote - fill.fees.lp.amount,
    };
    assert.deepEqual(after, { ...replay.reservesAfter, base: reserves.base - amount });
    checkProduct(reserves, after, after.base);
  }
});

test("reversing the buy accounts for both fees and curve rounding", () => {
  const buy = decodeBuyEvent(swapRecord("buy"));
  const bytes = swapRecord("sell");
  const sell = decodeSellEvent(bytes);
  assert.deepEqual(decodeSwapEvent(bytes), sell);
  assert.deepEqual([sell.timestamp, sell.virtualQuoteReserves, sell.creatorFeeUnclaimed], [102, -17n, 180n]);
  const request = { ...market(sell), amount: buy.baseAmountOut };
  const raw = quoteSell(request.reserves, request.amount);
  const fill = quotePumpswapSellExactIn(request);
  checkSwap(sell, fill, "exact-in");
  assert.equal(fill.maximumIn, request.amount);
  assert.equal(fill.unspentQuote, 0n);
  assert.equal(fill.amountIn, sell.baseAmountIn);
  assert.equal(fill.grossQuote, sell.quoteAmountOut);
  assert.equal(fill.grossQuote - fill.fees.lp.amount, sell.quoteAmountOutWithoutLpFee);
  assert.equal(fill.amountOut, sell.userQuoteAmountOut);
  assert.equal(fill.minimumOut, sell.minQuoteAmountOut);
  assert.deepEqual([raw.baseIn, raw.grossQuote, raw.netQuote], [fill.amountIn, fill.grossQuote, fill.amountOut]);
  assert.deepEqual(raw.fees, defaultCharges(fill.grossQuote));
  assert.deepEqual(raw.reservesAfter, { base: 100_003n, quote: 24_018n, virtualQuote: -17n });
  checkProduct(request.reserves, raw.reservesAfter, raw.reservesAfter.base);
  const buyFees = buy.lpFee + buy.protocolFee + buy.coinCreatorFee;
  assert.equal(buy.quoteAmountIn - fill.amountOut, buyFees + fill.fees.total + 1n);
});

test("amount errors precede pool depth checks across all modes", () => {
  const { reserves, fees, slippageBps } = market(decodeSellEvent(swapRecord("sell")));
  const empty = { ...reserves, virtualQuote: -reserves.quote };
  for (const quote of modes) {
    for (const pool of [reserves, empty]) {
      const request = { reserves: pool, fees, slippageBps };
      refused("zero-amount", () => quote({ ...request, amount: 0n }));
      refused("invalid-amount", () => quote({ ...request, amount: -1n }));
      refused("overflow", () => quote({ ...request, amount: u64Max + 1n }));
    }
    refused("no-depth", () => quote({ reserves: empty, fees, slippageBps, amount: 1n }));
    refused("unknown-fee-config", () => quote({ reserves, fees: null, slippageBps, amount: 1n }));
  }
  // Raw math permits zero. Only the request layer limits instruction amounts.
  assert.deepEqual(quoteBuy(reserves, 0n).reservesAfter, reserves);
  assert.deepEqual(quoteSell(reserves, 0n).reservesAfter, reserves);
  assert.equal(quoteBuyForBase(reserves, 0n), 0n);
  for (const quote of [quoteBuy, quoteSell, quoteBuyForBase]) {
    assert.throws(() => quote(reserves, -1n), RangeError);
  }
});

test("default fee ceilings put the exact-out cost precisely at u64", () => {
  // Buying half the base costs exactly the effective depth before fees.
  const net = netAtMaxOffer;
  const reserves = { base: 2n, quote: 1n, virtualQuote: net - 1n };
  const request = { reserves, amount: 1n, fees: DEFAULT_AMM_FEES, slippageBps: 0 };
  const fill = quotePumpswapBuyExactOut(request);
  assert.equal(quoteBuyForBase(reserves, 1n), u64Max);
  assert.equal(fill.maximumIn, u64Max);
  assert.equal(fill.netQuote, net);
  assert.equal(fill.amountIn, net + defaultCharges(net).total);
  assert.deepEqual(splitFromGross(u64Max, DEFAULT_AMM_FEES).fees, defaultCharges(net));
  assert.equal(quotePumpswapBuyExactIn({ ...request, amount: u64Max }).amountOut, 1n);
  assert.equal(quoteBuy(reserves, u64Max - 1n).baseOut, 0n);
  refused("overflow", () => quotePumpswapBuyExactOut({ ...request, slippageBps: 1 }));
  const deeper = { ...reserves, virtualQuote: net };
  assert.equal(quoteBuyForBase(deeper, 1n), u64Max + 1n);
  refused("overflow", () => quotePumpswapBuyExactOut({ ...request, reserves: deeper }));
});

test("tiny sells conserve gross even when fees exhaust proceeds", () => {
  for (const gross of [1n, 2n, 3n, 4n]) {
    const reserves = { base: 1n, quote: gross, virtualQuote: gross };
    const raw = quoteSell(reserves, 1n);
    assert.deepEqual(raw.reservesAfter, { base: 2n, quote: 0n, virtualQuote: gross });
    checkProduct(reserves, raw.reservesAfter, 2n);
    const { lp, protocol, coinCreator } = splitAmmFees(gross, DEFAULT_AMM_FEES);
    // Raw net can be negative. Consent quotes refuse nonpositive proceeds.
    assert.equal(raw.netQuote, gross - 3n);
    assert.equal(raw.netQuote + lp + protocol + coinCreator, gross);
    const sell = () => quotePumpswapSellExactIn({ reserves, amount: 1n, fees: DEFAULT_AMM_FEES, slippageBps: 0 });
    if (gross <= 3n) refused("zero-output", sell);
    else assert.equal(sell().amountOut, 1n);
  }
});

test("combined fee overflow currently surfaces differently by side", () => {
  const request = {
    ...market(decodeBuyEvent(swapRecord("buy"))), amount: 1_000n,
    fees: { lpFeeBps: 9_921, protocolFeeBps: 5, coinCreatorFeeBps: 75 },
  };
  // Only math checks the sum. Sell remaps every RangeError to exceeds-reserve.
  for (const quote of [quotePumpswapBuyExactIn, quotePumpswapBuyExactOut]) {
    assert.throws(() => quote(request), { name: "RangeError", message: /fees must sum/ });
  }
  refused("exceeds-reserve", () => quotePumpswapSellExactIn(request));
});

test("every incomplete event prefix respects the supplied byte view", () => {
  for (const [bytes, direct, swap] of [
    [swapRecord("buy"), decodeBuyEvent, true],
    [swapRecord("sell"), decodeSellEvent, true],
    [creationRecord(), decodeCreatePoolEvent, false],
  ] as const) {
    const padded = concatBytes(poolHeader, bytes, sellHeader);
    for (let length = 0; length < bytes.length; length++) {
      const short = padded.subarray(8, 8 + length);
      const label = `${direct.name} at ${length} bytes`;
      assert.throws(() => direct(short), EventDecodeError, label);
      // Dispatch returns null until a complete swap header matches.
      if (swap && length >= 8) assert.throws(() => decodeSwapEvent(short), EventDecodeError, label);
      else assert.equal(decodeSwapEvent(short), null, label);
    }
    assert.deepEqual(direct(padded.subarray(8, -8)), direct(bytes));
  }
});

test("wrong discriminators fail before event bodies are interpreted", () => {
  for (const [bytes, direct, others] of [
    [swapRecord("buy"), decodeBuyEvent, [sellHeader, createHeader, poolHeader]],
    [swapRecord("sell"), decodeSellEvent, [buyHeader, createHeader, poolHeader]],
    [creationRecord(), decodeCreatePoolEvent, [buyHeader, sellHeader, poolHeader]],
  ] as const) {
    for (const header of others) {
      const wrong = bytes.slice();
      wrong.set(header);
      assert.throws(() => direct(wrong),
        (error: unknown) => error instanceof EventDecodeError && error.cause === undefined);
    }
    for (let index = 0; index < 8; index++) {
      const wrong = bytes.slice();
      wrong[index] ^= 1;
      assert.throws(() => direct(wrong), EventDecodeError);
      assert.equal(decodeSwapEvent(wrong), null);
    }
  }
  assert.equal(decodeSwapEvent(creationRecord()), null);
  assert.equal(decodeSwapEvent(poolRecord()), null);
});

test("a forged instruction length cannot borrow the next record", () => {
  const buy = swapRecord("buy");
  const records = concatBytes(buy, swapRecord("sell"));
  const view = new DataView(records.buffer);
  const length = view.getUint32(401, true);
  for (const claimed of [length + 1, length + 256, 0xffff_ffff]) {
    view.setUint32(401, claimed, true);
    const first = records.subarray(0, buy.length);
    for (const direct of [decodeBuyEvent, decodeSwapEvent]) {
      assert.throws(() => direct(first),
        (error: unknown) => error instanceof EventDecodeError && error.cause instanceof RangeError);
    }
  }
  assert.deepEqual(decodeSwapEvent(records.subarray(buy.length)), decodeSellEvent(swapRecord("sell")));
});
