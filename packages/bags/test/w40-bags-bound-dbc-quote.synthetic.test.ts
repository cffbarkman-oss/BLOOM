import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { summarizeDbcQuoteMatrix } from "../src/dbc-quote-matrix.js";
import {
  bindDbcQuote, checkBoundDbcQuote, METEORA_DBC_PROGRAM_ID, quoteDbcBoundedExactIn,
  type DbcBindRequest, type DbcBindResult, type DbcBoundQuote, type DbcBoundQuoteCheck, type DbcCheckResult,
  type DbcQuoteRequest,
} from "../src/index.js";

// Synthetic keys, pool and costs. No chain reads.
const Q = 1n << 64n;
const MAX = Q - 1n;
const key = (byte: number) => encodeBase58(new Uint8Array(32).fill(byte));
const poolAddress = "8cnUAJej4L7VQ4YULZ2YbzGMaW24GUzReWe5EgN3n9TY";

function pricing(): DbcQuoteRequest {
  return {
    pool: {
      config: key(3), creator: key(4), baseMint: key(200),
      baseVault: "8iDf3oR8b8TRec6PkNRvzzeTceqYS57fifFMAXEUGmD1",
      quoteVault: "EhbZ93jSscbpC6hPzpjyDppJgpyuGDetDMmvZcq2WJMe",
      baseReserve: MAX, quoteReserve: MAX - 1n, sqrtPrice: Q,
      activationPoint: 10n, poolType: 0, volatilityAccumulator: 0n,
      isMigrated: false, migrationProgress: 0, creatorBaseFee: 0n, creatorQuoteFee: 0n,
    },
    config: {
      address: key(3), collectFeeMode: 0, activationType: 0, quoteTokenFlag: 0,
      migrationQuoteThreshold: MAX, migrationSqrtPrice: 2n * Q, sqrtStartPrice: Q,
      curve: [{ sqrtPrice: 2n * Q, liquidity: 10_000n * Q }],
      baseFee: { cliffFeeNumerator: 10_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 },
      dynamicFee: { initialized: 0, binStep: 0n, variableFeeControl: 0n },
    },
    side: "buy", amountIn: 10_000n, clock: { slot: 10n, unixTimestamp: 100n }, baseTransferFee: null,
  };
}

test("synthetic matrix reads each amount once before pricing", () => {
  const ladder = [100n, 200n];
  let reads = 0;
  Object.defineProperty(ladder, 0, { get: () => ++reads === 1 ? 100n : 199n });
  const result = summarizeDbcQuoteMatrix({ quote: pricing(), ladder });
  assert.equal(result.ok, true);
  assert.deepEqual(result.matrix.steps.map(step => step.amountIn), [100n, 200n]);
  assert.equal(reads, 1);
});

function request(): DbcBindRequest {
  return {
    quote: pricing(), programId: METEORA_DBC_PROGRAM_ID, poolAddress, quoteMint: NATIVE_SOL_MINT,
    network: "devnet", recipient: key(6), slippageBps: 50, blockhash: key(7), lastValidBlockHeight: 600n,
    networkCost: { networkFeeLamports: 5_000n, priorityFeeLamports: 7n, rentLamports: 123n },
  };
}

function context(bound: DbcBoundQuote): DbcBoundQuoteCheck {
  return { network: "devnet", recipient: key(6), blockHeight: 599n, consentedDigest: bound.digest, consumedDigests: [] };
}

function success(result: DbcBindResult | DbcCheckResult): DbcBoundQuote {
  if (!result.ok) assert.fail(result.error.code + " " + result.error.message);
  return result.bound;
}

function refused(result: DbcBindResult | DbcCheckResult, code: string, label = code): void {
  if (result.ok) assert.fail("unexpected acceptance of " + label);
  assert.equal(result.error.code, code, label);
  assert.deepEqual(Object.keys(result), ["ok", "error"]);
}

function frozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value));
  Object.values(value).forEach(frozen);
}

// Independent wire encoding via JSON's replacer. The digest itself stays outside the preimage.
function digestOf({ digest: _, ...fields }: DbcBoundQuote): string {
  const text = JSON.stringify(fields, (_key, value) => {
    if (typeof value === "bigint") return value.toString();
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
    return value;
  });
  return createHash("sha256").update(text).digest("hex");
}

test("synthetic buy pins every field and the canonical digest", () => {
  const input = request();
  const original = structuredClone(input);
  const bound = success(bindDbcQuote(input));
  assert.deepEqual(input, original);
  assert.deepEqual(bound, {
    schema: "bark.dbc-bound-quote.v1", network: "devnet", recipient: key(6), blockhash: key(7), lastValidBlockHeight: 600n,
    market: {
      programId: METEORA_DBC_PROGRAM_ID, pool: poolAddress, config: key(3), baseMint: key(200), quoteMint: NATIVE_SOL_MINT,
      baseVault: input.quote.pool.baseVault, quoteVault: input.quote.pool.quoteVault,
    },
    side: "buy", amountIn: 10_000n, curveAmountIn: 9_900n, curveAmountOut: 4_974n, amountOut: 4_974n,
    nextSqrtPrice: 36_709_020_706_682_007_715n, baseTransferFee: "not-applicable", slippageBps: 50, minimumOut: 4_949n,
    charges: {
      bark: { bps: 0, amount: 0n },
      venue: { token: "quote", numerator: 10_000_000n, total: 100n, trading: 80n, protocol: 20n, referral: 0n },
      network: { networkFeeLamports: 5_000n, priorityFeeLamports: 7n, rentLamports: 123n, totalLamports: 5_130n },
    },
    totalPotentialDebit: { lamports: 15_130n, baseUnits: 0n, quoteUnits: 0n },
    digest: digestOf(bound),
  });
  const copied = Object.fromEntries(Object.entries(bound).reverse()) as unknown as DbcBoundQuote;
  const verified = success(checkBoundDbcQuote(copied, context(bound)));
  assert.deepEqual(verified, bound);
  assert.notEqual(verified, copied);
  assert.notEqual(verified.charges.venue, bound.charges.venue);
  frozen(bound);
  frozen(verified);
  input.networkCost!.rentLamports = 0n;
  input.quote.pool.baseMint = key(8);
  assert.deepEqual(success(bindDbcQuote(original)), bound);
});

test("synthetic output fees precede the minimum on both sides", () => {
  for (const side of ["buy", "sell"] as const) {
    const input = request();
    input.quote.config!.collectFeeMode = 1;
    input.quote.side = side;
    if (side === "sell") {
      input.quote.pool.sqrtPrice = 2n * Q;
      input.quote.amountIn = 5_000n;
    }
    const bound = success(bindDbcQuote(input));
    const buy = side === "buy";
    assert.equal(bound.curveAmountOut, buy ? 5_000n : 10_000n);
    assert.equal(bound.charges.venue.token, buy ? "base" : "quote");
    assert.equal(bound.charges.venue.total, buy ? 50n : 100n);
    assert.equal(bound.amountOut, buy ? 4_950n : 9_900n);
    assert.equal(bound.minimumOut, buy ? 4_925n : 9_850n);
    assert.deepEqual(bound.totalPotentialDebit, { lamports: buy ? 15_130n : 5_130n, baseUnits: buy ? 0n : 5_000n, quoteUnits: 0n });
    assert.deepEqual(success(checkBoundDbcQuote(bound, context(bound))), bound);
  }
});

test("synthetic token input keeps its denomination and transfer evidence", () => {
  // Opposite raw mint ordering to the native quote vector.
  const input = request();
  input.network = "localnet";
  input.poolAddress = "9BzR3KawvDyThNSTCdsZ49pJEwdnYxRzuaWNpCaNmgaS";
  input.quoteMint = key(9);
  Object.assign(input.quote.pool, {
    baseMint: key(1), poolType: 1,
    baseVault: "AU4v6Z3nB8QLCjhVbUq5cdmFP1cZV5rRXQZUMBusnpGz",
    quoteVault: "6J58xbpRiEnLFRzT9NxB5UqhWiwbedY1TEej2WtXuArv",
  });
  refused(bindDbcQuote(input), "unknown-transfer-fee");
  input.quote.baseTransferFee = "charged";
  refused(bindDbcQuote(input), "unsupported-transfer-fee");
  input.quote.baseTransferFee = "none";
  const bound = success(bindDbcQuote(input));
  assert.equal(bound.baseTransferFee, "none");
  assert.deepEqual(bound.totalPotentialDebit, { lamports: 5_130n, baseUnits: 0n, quoteUnits: 10_000n });
  assert.deepEqual(success(checkBoundDbcQuote(bound, { ...context(bound), network: "localnet" })), bound);
});

test("synthetic expiry is exclusive and consent is single use", () => {
  const bound = success(bindDbcQuote(request()));
  const check = context(bound);
  for (const blockHeight of [600n, 601n, MAX]) {
    refused(checkBoundDbcQuote(bound, { ...check, blockHeight }), "expired");
  }
  refused(checkBoundDbcQuote(bound, { ...check, recipient: key(8) }), "recipient-mismatch");
  refused(checkBoundDbcQuote(bound, { ...check, network: "localnet" }), "network-mismatch");
  const next = success(bindDbcQuote({ ...request(), blockhash: key(8) }));
  refused(checkBoundDbcQuote(next, check), "not-consented");
  refused(checkBoundDbcQuote(bound, { ...check, consumedDigests: [next.digest, bound.digest] }), "reused");
  assert.deepEqual(success(checkBoundDbcQuote(bound, { ...check, consumedDigests: [next.digest] })), bound);
  for (const [field, values] of Object.entries({
    blockHeight: [null, 599, "599", -1n, MAX + 1n],
    network: [undefined, "mainnet", "testnet"],
    recipient: [null, key(0), key(6) + " "],
    consentedDigest: [undefined, bound.digest.toUpperCase(), "0".repeat(63)],
    consumedDigests: [undefined, [bound.digest, "bad"], [null], Array(1)],
  })) {
    for (const value of values) refused(checkBoundDbcQuote(bound, { ...check, [field]: value }), "invalid-check-input", field);
  }
});

test("valid synthetic alternatives each require fresh consent", () => {
  const first = success(bindDbcQuote(request()));
  const cost = request().networkCost!;
  const alternatives: Partial<DbcBindRequest>[] = [
    { network: "localnet" }, { recipient: key(10) }, { blockhash: key(11) }, { lastValidBlockHeight: 601n },
    { slippageBps: 51 }, { quote: { ...pricing(), amountIn: 9_999n } },
    { networkCost: { ...cost, priorityFeeLamports: 8n, rentLamports: 122n } },
  ];
  for (const change of alternatives) {
    const next = success(bindDbcQuote({ ...request(), ...change }));
    assert.notEqual(next.digest, first.digest);
    assert.equal(next.digest, digestOf(next));
    const check = { ...context(first), network: next.network, recipient: next.recipient };
    refused(checkBoundDbcQuote(next, check), "not-consented");
  }
});

test("every synthetic bound field rejects changes and omissions", () => {
  const bound = success(bindDbcQuote(request()));
  const check = context(bound);
  function exercise(value: object, path: string[]): void {
    for (const [field, leaf] of Object.entries(value)) {
      if (typeof leaf === "object") {
        exercise(leaf, [...path, field]);
        continue;
      }
      const copy = structuredClone(bound);
      let object = copy as unknown as Record<string, unknown>;
      for (const key of path) object = object[key] as Record<string, unknown>;
      const label = [...path, field].join(".");
      object[field] = typeof leaf === "bigint" ? leaf + 1n : typeof leaf === "number" ? leaf + 1 : leaf + "1";
      refused(checkBoundDbcQuote(copy, check), "altered", label);
      if (typeof leaf === "bigint") {
        object[field] = String(leaf);
        assert.equal(digestOf(copy), bound.digest, label);
        refused(checkBoundDbcQuote(copy, check), "altered", label);
      }
      delete object[field];
      refused(checkBoundDbcQuote(copy, check), "altered", label);
    }
  }
  exercise(bound, []);
  const copy = structuredClone(bound);
  Object.defineProperty(copy.charges.venue, "other", { value: 1n });
  refused(checkBoundDbcQuote(copy, check), "altered");
  refused(checkBoundDbcQuote({ ...bound, [Symbol()]: 0 }, check), "altered");
  refused(checkBoundDbcQuote(Object.assign(Object.create({ extra: 0 }), bound), check), "altered");
  refused(checkBoundDbcQuote(null as unknown as DbcBoundQuote, check), "altered");
});

test("synthetic rehashing cannot bless inconsistent charges or a weaker minimum", () => {
  const bound = success(bindDbcQuote(request()));
  const { charges } = bound;
  for (const change of [
    { minimumOut: bound.minimumOut - 1n },
    { curveAmountIn: bound.amountIn },
    { amountOut: bound.amountOut + 1n },
    { charges: { ...charges, bark: { bps: 1, amount: 1n } } },
    { charges: { ...charges, venue: { ...charges.venue, trading: 79n, protocol: 21n } } },
    { charges: { ...charges, network: { ...charges.network, totalLamports: 0n } } },
    { totalPotentialDebit: { ...bound.totalPotentialDebit, lamports: bound.amountIn } },
    { market: { ...bound.market, pool: key(12) } },
  ]) {
    const changed = { ...bound, ...change } as DbcBoundQuote;
    const forged = { ...changed, digest: digestOf(changed) };
    refused(checkBoundDbcQuote(forged, context(forged)), "altered");
  }
});

test("synthetic market, expiry and pricing errors fail closed", () => {
  for (const value of ["", " " + key(5), "0".repeat(32), key(0), key(5).slice(3), 5, null, Object(key(5))]) {
    const address = value as string;
    refused(bindDbcQuote({ ...request(), recipient: address }), "invalid-recipient");
    refused(bindDbcQuote({ ...request(), blockhash: address }), "invalid-expiry");
    refused(bindDbcQuote({ ...request(), poolAddress: address }), "invalid-market");
  }
  for (const height of [0n, -1n, MAX + 1n, 123, "123", null]) {
    refused(bindDbcQuote({ ...request(), lastValidBlockHeight: height as bigint }), "invalid-expiry");
  }
  for (const network of [undefined, "mainnet", "mainnet-beta", "DEVNET", Object("devnet")]) {
    refused(bindDbcQuote({ ...request(), network }), "invalid-network");
  }
  refused(bindDbcQuote({ ...request(), programId: key(8) }), "invalid-market");
  refused(bindDbcQuote({ ...request(), quoteMint: key(200) }), "invalid-market");
  refused(bindDbcQuote({ ...request(), quoteMint: key(8) }), "pool-mismatch");
  refused(bindDbcQuote({ ...request(), poolAddress: key(8) }), "pool-mismatch");
  for (const field of ["baseMint", "baseVault", "quoteVault", "config"] as const) {
    const input = request();
    input.quote.pool[field] = key(8);
    if (field === "config") input.quote.config!.address = key(8);
    refused(bindDbcQuote(input), "pool-mismatch", field);
  }
  for (const bps of [-0, -1, 0.1, 10_000, NaN, 1n, "1"]) {
    refused(bindDbcQuote({ ...request(), slippageBps: bps as number }), "invalid-slippage");
  }
  refused(bindDbcQuote({ ...request(), slippageBps: 9_999 }), "zero-minimum-out");
  const input = request();
  input.quote.pool.isMigrated = true;
  refused(bindDbcQuote(input), "migrated");
  input.quote.config = null;
  refused(bindDbcQuote(input), "unknown-config");
  refused(bindDbcQuote({ ...request(), quote: { ...pricing(), amountIn: MAX + 1n } }), "invalid-amount");
});

test("synthetic u64 boundaries preserve low bits and reject debit overflow", () => {
  const input = request();
  input.quote.config!.baseFee.cliffFeeNumerator = 0n;
  input.quote.config!.curve = [{ sqrtPrice: 2n * Q, liquidity: (MAX - 1n) * Q }];
  input.quote.amountIn = MAX - 1n;
  input.networkCost = { networkFeeLamports: 1n, priorityFeeLamports: 0n, rentLamports: 0n };
  input.lastValidBlockHeight = MAX;
  input.slippageBps = 0;
  const buy = success(bindDbcQuote(input));
  assert.equal(buy.minimumOut, (MAX - 1n) / 2n);
  assert.equal(buy.totalPotentialDebit.lamports, MAX);
  assert.deepEqual(success(checkBoundDbcQuote(buy, { ...context(buy), blockHeight: MAX - 1n })), buy);
  input.networkCost.priorityFeeLamports++;
  refused(bindDbcQuote(input), "invalid-charge");
  input.quote.pool.sqrtPrice = 2n * Q;
  input.quote.side = "sell";
  input.quote.amountIn = (MAX - 1n) / 2n;
  input.slippageBps = 1;
  input.networkCost.networkFeeLamports = MAX - 1n;
  const sell = success(bindDbcQuote(input));
  assert.equal(sell.minimumOut, 18_444_899_399_302_180_658n);
  assert.equal(sell.charges.network.totalLamports, MAX);
  assert.deepEqual(success(checkBoundDbcQuote(sell, context(sell))), sell);
  input.networkCost.rentLamports++;
  refused(bindDbcQuote(input), "invalid-charge");
});

test("synthetic charges require explicit u64 amounts", () => {
  refused(bindDbcQuote({ ...request(), networkCost: null }), "missing-charge");
  const cost = request().networkCost!;
  const extra = { ...cost, tipLamports: 1n };
  refused(bindDbcQuote({ ...request(), networkCost: extra }), "invalid-request");
  const priced = { ...pricing(), barkFeeBps: 1 };
  refused(bindDbcQuote({ ...request(), quote: priced }), "invalid-request");
  refused(bindDbcQuote({ ...request(), networkCost: { ...cost, networkFeeLamports: 0n } }), "missing-charge");
  for (const key of Object.keys(cost)) {
    for (const bad of [null, undefined, -1n, MAX + 1n, 0, "0", Object(1n)]) {
      refused(bindDbcQuote({ ...request(), networkCost: { ...cost, [key]: bad } }),
        bad == null ? "missing-charge" : "invalid-charge", key);
    }
  }
});

test("synthetic binding rejects accessors and proxies without invoking them", () => {
  let reads = 0;
  const trap = (): never => { reads++; throw new Error("untrusted read"); };
  for (const field of ["recipient", "quote", "networkCost"]) {
    refused(bindDbcQuote(Object.defineProperty(request(), field, { get: trap })), "invalid-request");
  }
  const input = request();
  Object.defineProperty(input.quote.config!.curve[0], "liquidity", { get: trap });
  refused(bindDbcQuote(input), "invalid-request");
  const proxied = request();
  proxied.quote.pool = new Proxy(proxied.quote.pool, { get: trap, getOwnPropertyDescriptor: trap });
  refused(bindDbcQuote(proxied), "invalid-request");
  const malformed = request();
  malformed.quote.config!.collectFeeMode = { toString: trap } as unknown as number;
  refused(bindDbcQuote(malformed), "unknown-collect-fee-mode");
  const bound = success(bindDbcQuote(request()));
  const copy = structuredClone(bound);
  Object.defineProperty(copy.charges.network, "rentLamports", { get: trap });
  refused(checkBoundDbcQuote(copy, context(bound)), "altered");
  refused(checkBoundDbcQuote(new Proxy(bound, { ownKeys: trap }), context(bound)), "altered");
  refused(checkBoundDbcQuote(bound, Object.defineProperty(context(bound), "blockHeight", { get: trap })), "invalid-check-input");
  assert.equal(reads, 0);
});

test("synthetic pricing snapshots nested fields once across matrix steps", () => {
  const ladder = [10n, 500n, 1_000n];
  const baseline = summarizeDbcQuoteMatrix({ quote: pricing(), ladder });
  assert.equal(baseline.ok, true);
  assert.equal(baseline.matrix.quoted, 3);
  function changing(): DbcQuoteRequest {
    const quote = pricing();
    function once<T, K extends keyof T>(source: T, key: K): void {
      const first = source[key];
      let read = false;
      Object.defineProperty(source, key, { get() {
        assert.equal(read, false, String(key));
        read = true;
        return first;
      } });
    }
    const config = quote.config!;
    once(config.curve[0], "liquidity");
    once(config.curve, 0);
    once(config.baseFee, "cliffFeeNumerator");
    once(config, "curve");
    once(quote.pool, "sqrtPrice");
    once(quote, "pool");
    once(quote, "side");
    return quote;
  }
  assert.deepEqual(summarizeDbcQuoteMatrix({ quote: changing(), ladder }), baseline);
  assert.deepEqual(quoteDbcBoundedExactIn(changing(), 50), quoteDbcBoundedExactIn(pricing(), 50));
});
