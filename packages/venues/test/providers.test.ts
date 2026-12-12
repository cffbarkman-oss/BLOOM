import assert from "node:assert/strict";
import { test } from "node:test";
import { JupiterSwapV2Venue, isExpired, parseOrder } from "../src/jupiter-swap-v2.js";
import { GoPlusVenue, securityFactors } from "../src/goplus.js";
import { PythVenue, isStale } from "../src/pyth.js";
import { BirdeyeVenue } from "../src/birdeye.js";
import { HeliusVenue } from "../src/helius.js";
import { VenueAuthRequiredError, VenueUnavailableError } from "../src/types.js";
import { GOPLUS_TOKEN_SECURITY, JUPITER_V2_ORDER, PYTH_FEEDS } from "./fixtures-providers.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

// ---------------------------------------------------------------- Jupiter V2

process.env.BARK_FRONTIER_PROFILE = "test";

test("parses a live V2 order with fees and expiry", () => {
  const order = parseOrder(JUPITER_V2_ORDER);
  assert.equal(order.inAmount, 1_000_000n);
  assert.ok(order.outAmount! > 0n);
  assert.ok(order.otherAmountThreshold! < order.outAmount!, "slippage bound must be below quote");
  assert.equal(order.router, "metis");
  assert.equal(order.mode, "ultra");
  assert.equal(order.feeBps, 10);
  assert.equal(order.routePlan.length, 3);
  assert.ok(order.lastValidBlockHeight > 0n);
  assert.equal(order.totalLamportCost, order.signatureFeeLamports! + order.prioritizationFeeLamports! + order.rentFeeLamports!);
});

test("expiry is decided by block height, not wall clock", () => {
  const order = parseOrder(JUPITER_V2_ORDER);
  assert.equal(isExpired(parseOrder({}), 1n), null);
  assert.equal(isExpired(order, order.lastValidBlockHeight), false);
  assert.equal(isExpired(order, order.lastValidBlockHeight - 1n), false);
  assert.equal(isExpired(order, order.lastValidBlockHeight + 1n), true);
});

test("orders are requested with the taker and slippage the caller asked for", async () => {
  let url = "";
  let calls = 0;
  let body: Record<string, unknown> = { ...JUPITER_V2_ORDER, slippageBps: 120 };
  const venue = new JupiterSwapV2Venue({
    fetch: async (input) => {
      url = input;
      calls++;
      return jsonResponse(body);
    },
  });
  const request = {
    inputMint: "So11111111111111111111111111111111111111112",
    outputMint: BONK,
    amount: 1_000_000n,
    taker: "HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag",
    slippageBps: 120,
  };
  const bound = await venue.order(request);
  assert.match(url, /swap\/v2\/order/);
  assert.match(url, /slippageBps=120/);
  assert.match(url, /taker=HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag/);
  // CLAUDE-decoders-018: an injected transport that names no base never targets the mainnet host.
  assert.doesNotMatch(url, /jup\.ag/);
  assert.equal(bound.inAmount, 1_000_000n);
  assert.equal(bound.slippageBps, 120);

  // CLAUDE-decoders-012 (v2): the order must describe the trade that was asked for. The error names
  // the field and never copies a provider value.
  const refused = async (override: Record<string, unknown>, field: RegExp, ask: Partial<typeof request> & { swapMode?: "ExactIn" | "ExactOut" } = {}) => {
    body = { ...JUPITER_V2_ORDER, slippageBps: 120, ...override };
    await assert.rejects(() => venue.order({ ...request, ...ask }), (error: unknown) => {
      assert.ok(error instanceof VenueUnavailableError);
      assert.equal(error.venue, "jupiter-swap-v2");
      assert.match(error.message, field);
      assert.doesNotMatch(error.message, /EPjF|999|7777/);
      return true;
    });
  };
  await refused({ inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }, /inputMint does not match/);
  await refused({ outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }, /outputMint does not match/);
  await refused({ inAmount: "999" }, /amount does not match/);
  await refused({ inAmount: undefined }, /amount does not match/);
  await refused({ swapMode: "ExactOut" }, /swapMode does not match/);
  await refused({ slippageBps: 7777 }, /slippageBps does not match/);
  await refused({}, /slippageBps does not match/, { slippageBps: undefined });
  // ExactOut binds the requested amount to the output, not the input.
  await refused({ swapMode: "ExactOut" }, /amount does not match/, { swapMode: "ExactOut" });
  body = { ...JUPITER_V2_ORDER, slippageBps: 120, swapMode: "ExactOut", outAmount: "1000000", inAmount: "5" };
  assert.equal((await venue.order({ ...request, swapMode: "ExactOut" })).outAmount, 1_000_000n);
  // A firm order states both amounts, the threshold and every network fee part, or it is refused.
  await refused({ outAmount: undefined }, /missing outAmount/);
  await refused({ otherAmountThreshold: null }, /missing otherAmountThreshold/);
  await refused({ rentFeeLamports: undefined }, /missing network fee part/);
  await refused({ outAmount: "" }, /invalid outAmount/);
  await refused({ signatureFeeLamports: -1 }, /invalid signatureFeeLamports/);
  // A mint, mode, slippage or platform fee the response omits is unavailable, not a contradiction
  // and not a zero.
  body = { ...JUPITER_V2_ORDER, inputMint: undefined, outputMint: undefined, swapMode: undefined, slippageBps: undefined, feeBps: undefined };
  const partial = await venue.order(request);
  assert.deepEqual([partial.inputMint, partial.outputMint, partial.swapMode, partial.slippageBps, partial.feeBps], [null, null, null, null, null]);

  // N7 (T3 note, 11 Dec 2026): slippage outside 0..10,000 bps is refused before a request is built.
  body = { ...JUPITER_V2_ORDER, slippageBps: 10_000 };
  calls = 0;
  for (const slippageBps of [10_001, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 1e21]) {
    await assert.rejects(() => venue.order({ ...request, slippageBps }), VenueUnavailableError, String(slippageBps));
  }
  assert.equal(calls, 0);
  assert.equal((await venue.order({ ...request, slippageBps: 10_000 })).slippageBps, 10_000);
  body = { ...JUPITER_V2_ORDER, slippageBps: 0 };
  assert.equal((await venue.order({ ...request, slippageBps: 0 })).slippageBps, 0);
  assert.equal(calls, 2);
});

test("execute reports status without claiming settlement", async () => {
  const urls: string[] = [];
  const fetch = async (input: string) => {
    urls.push(input);
    return jsonResponse({ status: "Success", signature: "sig-1", code: 0 });
  };
  const venue = new JupiterSwapV2Venue({ fetch });
  const result = await venue.execute("signed-base64", "req-1");
  assert.equal(result.status, "Success");
  assert.equal(result.signature, "sig-1");
  assert.equal(result.error, null);

  // CLAUDE-decoders-018: the test seam opens only on a non-routable base. An injected transport
  // that names none gets a synthetic one; an explicit .invalid host also qualifies.
  assert.deepEqual(urls, ["synthetic://jupiter-swap-v2.invalid/swap/v2/execute"]);
  const reserved = new JupiterSwapV2Venue({ fetch, baseUrl: "https://jupiter.invalid/" });
  assert.equal((await reserved.execute("signed-reserved", "req-reserved")).status, "Success");
  assert.equal(urls[1], "https://jupiter.invalid/swap/v2/execute");
  // Every routable or ambiguous base meets the N1 fence before anything is sent, test profile or not.
  for (const baseUrl of [
    "https://api.jup.ag",
    "https://lite-api.jup.ag/",
    "https://jupiter.invalid@api.jup.ag",
    "https://jupiter.invalid:443.api.jup.ag",
    "https://api.jup.ag/jupiter.invalid",
    "https://api.jup.ag#.invalid",
    "https://api.jup.ag?x=.invalid",
    "https://jupiter.invalid.jup.ag",
    "https://notinvalid",
    "https://jupiter.invalid\\@api.jup.ag",
    "synthetic://api.jup.ag@api.jup.ag",
    "http://127.0.0.1:8899",
    "http://localhost",
    "//jupiter.invalid",
    "",
  ]) {
    const routable = new JupiterSwapV2Venue({ fetch, baseUrl });
    await assert.rejects(() => routable.execute("signed-routable", "req-routable"), { question: "N1" }, baseUrl);
  }
  await assert.rejects(() => new JupiterSwapV2Venue().execute("signed-default", "req-default"), { question: "N1" });
  assert.equal(urls.length, 2);
});

// ------------------------------------------------------------------- GoPlus

test("normalises GoPlus token security", async () => {
  const venue = new GoPlusVenue({
    fetch: async () => jsonResponse(GOPLUS_TOKEN_SECURITY),
  });
  const security = await venue.tokenSecurity(BONK);
  assert.ok(security !== null);
  assert.equal(security.mint, BONK);
  assert.equal(security.symbol, "Bonk");
  assert.equal(security.holderCount, 1_020_153);
  assert.equal(security.mintable.status, "0");
  assert.equal(security.freezable.status, "0");
  assert.equal(security.trusted, false);
});

test("returns null for an unknown mint instead of throwing", async () => {
  const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ code: 1, result: {} }) });
  assert.equal(await venue.tokenSecurity("unknown"), null);
});

test("GoPlus preserves exact whole supplies at and beyond the safe integer boundary", async () => {
  for (const [input, expected] of [
    ["0", 0n],
    [0, 0n],
    [Number.MAX_SAFE_INTEGER, 9007199254740991n],
    ["9007199254740991", 9007199254740991n],
    ["9007199254740992", 9007199254740992n],
    ["9007199254740993", 9007199254740993n],
    ["9007199254740993.000", 9007199254740993n],
  ] as const) {
    const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ result: { m: { total_supply: input } } }) });
    const security = await venue.tokenSecurity("m");
    assert.ok(security !== null);
    assert.equal(security.totalSupply, expected, String(input));
  }
});

test("GoPlus preserves fractional decimal supplies without truncating or scaling them", async () => {
  const venue = new GoPlusVenue({ fetch: async () => jsonResponse(GOPLUS_TOKEN_SECURITY) });
  const security = await venue.tokenSecurity(BONK);
  assert.ok(security !== null);
  assert.equal(security.totalSupply, "87994357732509.84075");
});

test("missing or invalid GoPlus supplies remain unknown without losing the security record", async () => {
  for (const input of [
    undefined, null, "", " ", "1\n", "NaN", "Infinity", "1e3", "0x10", "-1", "1.2.3",
    -1, 1.5, Number.MAX_SAFE_INTEGER + 1, true, {}, ["12"],
  ]) {
    const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ result: { m: { total_supply: input } } }) });
    const security = await venue.tokenSecurity("m");
    assert.ok(security !== null);
    assert.equal(security.totalSupply, null, JSON.stringify(input));
  }
});

test("security factors name each authority separately", async () => {
  const venue = new GoPlusVenue({ fetch: async () => jsonResponse(GOPLUS_TOKEN_SECURITY) });
  const security = await venue.tokenSecurity(BONK);
  const factors = securityFactors(security!);
  const mint = factors.find((factor) => factor.id === "mint-authority");
  assert.ok(mint !== undefined);
  assert.equal(mint.severity, 0);
  assert.match(mint.detail, /revoked/);
  assert.ok(factors.some((factor) => factor.id === "provider-trust"));
});

test("a live mint authority is a maximal-severity factor with its address", () => {
  const factors = securityFactors({
    mint: "m",
    name: null,
    symbol: null,
    totalSupply: null,
    holderCount: null,
    mintable: { status: "1", authority: ["AuthorityAddr111"] },
    freezable: { status: "0", authority: [] },
    closable: { status: "0", authority: [] },
    balanceMutable: { status: "0", authority: [] },
    metadataMutable: { status: "0", authority: [] },
    transferFee: {},
    transferHook: [],
    trusted: true,
    raw: {},
  });
  const mint = factors.find((factor) => factor.id === "mint-authority");
  assert.equal(mint?.severity, 1);
  assert.match(mint?.detail ?? "", /AuthorityAddr111/);
});

test("missing or invalid GoPlus authority evidence remains unknown", async () => {
  for (const entry of [undefined, null, {}, { status: null }, { status: "" }, { status: "2" }, { status: ["0"] }, { status: false }]) {
    const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ result: { m: {
      mintable: entry,
      freezable: entry,
      closable: entry,
      balance_mutable_authority: entry,
      metadata_mutable: entry,
      trusted_token: 1,
    } } }) });
    const security = await venue.tokenSecurity("m");
    assert.ok(security !== null);
    for (const authority of [security.mintable, security.freezable, security.closable, security.balanceMutable, security.metadataMutable]) {
      assert.equal(authority.status, "unknown");
    }
    const factors = securityFactors(security);
    assert.equal(factors.length, 4);
    for (const factor of factors) {
      assert.equal(factor.severity, null);
      assert.match(factor.detail, /unknown/i);
      assert.doesNotMatch(factor.detail, /revoked/i);
    }
  }
});

test("GoPlus active authorities remain risk factors even without an address", async () => {
  const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ result: { m: {
    mintable: { status: "1" },
    freezable: { status: 1, authority: [] },
    closable: { status: "1", authority: null },
    balance_mutable_authority: { status: "1", authority: [null, "", " "] },
    trusted_token: 1,
  } } }) });
  const security = await venue.tokenSecurity("m");
  assert.ok(security !== null);
  for (const authority of [security.mintable, security.freezable, security.closable, security.balanceMutable]) {
    assert.deepEqual(authority, { status: "1", authority: [] });
  }
  const factors = securityFactors(security);
  assert.deepEqual(factors.map(({ severity }) => severity), [1, 0.9, 0.8, 0.95]);
  for (const factor of factors) {
    assert.match(factor.detail, /active.*address unknown/i);
  }
});

test("explicit GoPlus revoked status remains benign", async () => {
  const venue = new GoPlusVenue({ fetch: async () => jsonResponse({ result: { m: {
    mintable: { status: "0" },
    freezable: { status: 0 },
    closable: { status: "0", authority: [] },
    balance_mutable_authority: { status: "0", authority: [] },
    trusted_token: 1,
  } } }) });
  const security = await venue.tokenSecurity("m");
  assert.ok(security !== null);
  for (const authority of [security.mintable, security.freezable, security.closable, security.balanceMutable]) {
    assert.equal(authority.status, "0");
  }
  const factors = securityFactors(security);
  assert.equal(factors.length, 4);
  for (const factor of factors) {
    assert.equal(factor.severity, 0);
    assert.match(factor.detail, /revoked/i);
  }
});

// --------------------------------------------------------------------- Pyth

test("parses feed metadata", async () => {
  const venue = new PythVenue({ fetch: async () => jsonResponse(PYTH_FEEDS) });
  const feeds = await venue.feeds("SOL");
  assert.ok(feeds.length > 0);
  assert.equal(feeds[0]?.assetType, "Crypto");
  assert.ok((feeds[0]?.id ?? "").length > 0);
});

test("scales parsed prices by the exponent and flags staleness", async () => {
  const venue = new PythVenue({
    fetch: async () =>
      jsonResponse({
        parsed: [
          { id: "abc", price: { price: "12345", conf: "10", expo: -2, publish_time: 1_000 } },
        ],
      }),
  });
  const prices = await venue.latestPrices(["abc"]);
  assert.equal(prices.length, 1);
  assert.equal(prices[0]?.price, 123.45);
  assert.equal(prices[0]?.confidence, 0.1);
  assert.equal(isStale(prices[0]!, 60, 1_030), false);
  assert.equal(isStale(prices[0]!, 60, 1_120), true);
});

// -------------------------------------------------- key-gated providers

test("Birdeye refuses to fabricate data without a key", async () => {
  const venue = new BirdeyeVenue();
  await assert.rejects(() => venue.price(BONK), VenueAuthRequiredError);
  await assert.rejects(() => venue.getToken(BONK), VenueAuthRequiredError);
});

test("Birdeye sends its key and chain headers", async () => {
  let headers: Headers | null = null;
  const venue = new BirdeyeVenue({
    apiKey: "test-key",
    fetch: async (_input, init) => {
      headers = new Headers(init?.headers);
      return jsonResponse({ data: { value: 0.0000027 } });
    },
  });
  assert.equal(await venue.price(BONK), 0.0000027);
  assert.equal(headers!.get("x-api-key"), "test-key");
  assert.equal(headers!.get("x-chain"), "solana");
});

test("Helius requires a key and exposes an RPC client when given one", () => {
  assert.throws(() => new HeliusVenue(), VenueAuthRequiredError);
  const venue = new HeliusVenue({ apiKey: "test-key", fetch: async () => jsonResponse({ result: [] }) });
  assert.equal(venue.id, "helius");
  // CLAUDE-decoders-016: only the host is visible; the keyed endpoint stays private.
  assert.equal(venue.rpc.host, "devnet.helius-rpc.com");
  assert.equal(JSON.stringify(venue).includes("test-key"), false);
});

test("AUD-048 separates fees from the native-funded balance including the input limit", () => {
  const inputMint = "So11111111111111111111111111111111111111112";
  const raw = { taker: "synthetic", signatureFeePayer: "synthetic", inputMint, inAmount: "50", otherAmountThreshold: "63", signatureFeeLamports: 2,
    prioritizationFeeLamports: 0, rentFeeLamports: 0, swapMode: "ExactIn" };
  assert.equal(parseOrder(raw).nativeFundedLamports, 52n);
  assert.equal(parseOrder({ ...raw, signatureFeePayer: "sponsor" }).nativeFundedLamports, 50n);
  assert.equal(parseOrder({ ...raw, taker: undefined }).nativeFundedLamports, null);
  assert.equal(parseOrder({ ...raw, swapMode: "ExactOut" }).nativeFundedLamports, 65n);
  assert.equal(parseOrder({ ...raw, inputMint: BONK }).nativeFundedLamports, 2n);
  assert.equal(parseOrder({ ...raw, swapMode: "ExactOut", otherAmountThreshold: undefined }).nativeFundedLamports, null);

  // CLAUDE-web-embed-cli-004, CLAUDE-decoders-012 (v2): a missing swap mode is not ExactIn, a
  // missing fee is not a fee of zero, and a subtotal with an unknown part is not a sum.
  assert.equal(parseOrder({ ...raw, swapMode: undefined }).nativeFundedLamports, null);
  assert.equal(parseOrder({ ...raw, swapMode: "Other" }).nativeFundedLamports, null);
  assert.equal(parseOrder({ ...raw, rentFeeLamports: undefined }).nativeFundedLamports, null);
  const partial = parseOrder({ ...raw, rentFeeLamports: undefined });
  assert.deepEqual([partial.signatureFeeLamports, partial.prioritizationFeeLamports, partial.rentFeeLamports, partial.totalLamportCost], [2n, 0n, null, null]);
  // An observed zero stays zero.
  const zero = parseOrder({ ...raw, signatureFeeLamports: 0, feeBps: 0, priceImpact: 0, slippageBps: 0, outAmount: "0", transactionVersion: 0 });
  assert.deepEqual([zero.signatureFeeLamports, zero.totalLamportCost, zero.feeBps, zero.priceImpact, zero.slippageBps, zero.outAmount, zero.transactionVersion],
    [0n, 0n, 0, 0, 0, 0n, 0]);
  const empty = parseOrder({});
  for (const field of ["inputMint", "outputMint", "inAmount", "outAmount", "otherAmountThreshold", "swapMode", "slippageBps", "priceImpact",
    "inUsdValue", "outUsdValue", "feeBps", "feeMint", "signatureFeeLamports", "prioritizationFeeLamports", "rentFeeLamports",
    "totalLamportCost", "nativeFundedLamports", "transaction", "transactionVersion", "requestId"] as const) {
    assert.equal(empty[field], null, field);
  }
  assert.deepEqual([empty.swapType, empty.mode, empty.router, empty.lastValidBlockHeight, empty.routePlan], ["unknown", "unknown", "unknown", 0n, []]);
  // Text that binds nothing is unavailable when unusable; it never fails the order and never prints as a value.
  const loose = parseOrder({ transaction: "", requestId: " ", router: "", mode: 5, transactionVersion: "legacy" } as never);
  assert.deepEqual([loose.transaction, loose.requestId, loose.router, loose.mode, loose.transactionVersion], [null, null, "unknown", "unknown", null]);
  assert.deepEqual(parseOrder({ routePlan: [{}, { percent: 100, swapInfo: { label: "D", inputMint, inAmount: "7" } }] }).routePlan, [
    { percent: null, bps: null, usdValue: null, ammKey: null, label: "unknown", inputMint: null, outputMint: null, inAmount: null, outAmount: null },
    { percent: 100, bps: null, usdValue: null, ammKey: null, label: "D", inputMint, outputMint: null, inAmount: 7n, outAmount: null },
  ]);
  // A present but malformed value is refused with the adapter's typed error, never coerced.
  for (const malformed of [
    null, "order", { inAmount: "1.5" }, { inAmount: "-1" }, { inAmount: " 1" }, { inAmount: "" }, { inAmount: 1.5 }, { inAmount: true },
    { outAmount: "0x10" }, { otherAmountThreshold: "1e3" }, { inputMint: "" }, { outputMint: 7 }, { swapMode: " " },
    { slippageBps: 0.5 }, { slippageBps: -1 }, { slippageBps: "x" }, { feeBps: -1 }, { feeBps: "" }, { priceImpact: Number.NaN },
    { priceImpactPct: "abc" }, { signatureFeeLamports: -1 }, { prioritizationFeeLamports: 0.5 }, { rentFeeLamports: Number.MAX_SAFE_INTEGER + 1 },
    { lastValidBlockHeight: "-1" }, { lastValidBlockHeight: 1.5 }, { feeMint: "" }, { routePlan: "none" }, { routePlan: [null] },
    { routePlan: [{ swapInfo: { inAmount: "abc" } }] }, { routePlan: [{ percent: "all" }] },
  ]) {
    assert.throws(() => parseOrder(malformed as never), VenueUnavailableError, JSON.stringify(malformed));
  }
});

test("AUD-049 ambiguous execution remains unknown and cannot retry", async () => {
  let attempts = 0;
  const venue = new JupiterSwapV2Venue({ fetch: async () => { attempts++; throw new Error("timeout"); } });
  const result = await venue.execute("synthetic", "synthetic");
  assert.equal(result.status, "unknown");
  assert.equal(result.replaceable, false);
  assert.equal((await venue.execute("synthetic", "other-request")).status, "unknown");
  assert.equal((await venue.execute("other-message", "synthetic")).status, "unknown");
  assert.equal(attempts, 1);
});
